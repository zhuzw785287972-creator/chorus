import { CommandId, MessageId, ProjectId, ThreadId, RunId } from "@t3tools/contracts/baseSchemas";
import {
  CollaborationError,
  type Execution,
  type WorkUpdate,
} from "@t3tools/contracts/collaboration";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import {
  ThreadManagementService,
  type ThreadManagementServiceShape,
  isActiveRun,
  latestSteerableRun,
} from "../orchestration-v2/ThreadManagementService.ts";
import { ManagedThread, SteerRecipient } from "./managed.ts";

type Delivery = Pick<WorkUpdate, "state" | "reason">;
export type ControlInput = {
  target: Execution;
  project: string;
  seq: number;
  requestId: string;
  action: WorkUpdate["kind"];
  text: string;
};
export interface Controls {
  finalReply: (
    target: { projectId: ProjectId; threadId: ThreadId },
    runId: RunId,
  ) => Effect.Effect<string | undefined, CollaborationError>;
  deliver: (input: ControlInput) => Effect.Effect<Delivery>;
  read: (input: ControlInput) => Effect.Effect<boolean>;
}
const receipt = (state: Delivery["state"], reason: string | null = null): Delivery => ({
  state,
  reason,
});
export const queuedControls: Controls = {
  deliver: ({ action }) =>
    Effect.succeed(
      action === "stop" ? receipt("failed", "当前实例不能停止运行。") : receipt("queued"),
    ),
  read: () => Effect.succeed(false),
  finalReply: () => Effect.undefined,
};
export const selectFinalReply = (
  messages: readonly { runId: string | null; streaming: boolean; text: string }[],
  runId: string,
) => messages.findLast((m) => m.runId === runId && !m.streaming && m.text.trim())?.text.trim();

export const nativeFinalReply =
  (threads: ThreadManagementServiceShape): Controls["finalReply"] =>
  (target, runId) =>
    threads
      .getProjectThreadRecords(target, ["messages"], {
        messageRoles: ["assistant"],
        messageRunIds: [runId],
      })
      .pipe(
        Effect.map(({ messages }) => selectFinalReply(messages, runId)),
        Effect.tapError((cause) => Effect.logWarning("读取原生会话回复失败", target, runId, cause)),
        Effect.mapError(
          () =>
            new CollaborationError({
              uncertain: true,
              message: "无法核实原生会话的回复，请查看原会话，未自动重发。",
            }),
        ),
      );

export const makeNativeControls = Effect.gen(function* () {
  const threads = yield* ThreadManagementService;
  const destination = ({ target, project, requestId }: ControlInput) => ({
    projectId: ProjectId.make(project),
    threadId: ThreadId.make(target.threadId!),
    runId: RunId.make(target.runId!),
    commandId: CommandId.make(requestId),
  });
  const deliver: Controls["deliver"] = Effect.fn("Collaboration.deliver")(function* (
    input: ControlInput,
  ) {
    const to = destination(input);
    return yield* Effect.gen(function* () {
      if (input.action === "stop") {
        const r = yield* threads.interruptThread({
          ...to,
          followRestart: false,
          reason: "用户在群聊中停止指定运行",
        });
        return r.type === "interrupt_requested"
          ? receipt("sent")
          : receipt("late", "指定运行已结束。");
      }
      if (input.action === "queue") return receipt("queued");
      // 派工回执先于模型启动。只等指定运行具备接收条件，不重发、不回退到新一轮。
      for (let attempt = 0; ; attempt++) {
        const state = yield* threads.getProjectThreadRecords(to, ["runs", "providerTurns"], {
          runIds: [to.runId],
          runningProviderTurnsOnly: true,
        });
        const current = state.runs.find((x) => x.id === to.runId);
        if (!current || !isActiveRun(current))
          return receipt("late", "指定运行已结束，未另开运行。");
        if (latestSteerableRun(state)?.id === to.runId) break;
        if (attempt >= 60)
          return receipt("failed", "模型还不能接收即时追加，未发送。可选择排到原会话下一轮。");
        yield* Effect.sleep("200 millis");
      }
      const result = yield* threads
        .sendToThread({
          threadId: to.threadId,
          projectId: to.projectId,
          commandId: to.commandId,
          messageId: MessageId.make(input.requestId),
          mode: "steer",
          createdBy: "agent",
          creationSource: "server",
          attachments: [],
          text:
            "原派工补充 #" +
            input.seq +
            "。不改变授权、文件和交付格式。请在最终回复或 JSON summary 中写「收到补充 #" +
            input.seq +
            "」并说明落实情况。用户补充：" +
            input.text,
        })
        .pipe(Effect.provideService(SteerRecipient, to.runId));
      if (result.run.id !== to.runId || result.delivery !== "steered")
        return receipt("uncertain", "没有收到原运行的追加回执。");
      return receipt(result.read ? "read" : "sent");
    }).pipe(
      Effect.provideService(ManagedThread, to.threadId),
      Effect.catch((e) =>
        Effect.succeed(
          e._tag === "ThreadManagementNoSteerableRunError" || e._tag === "OrchestratorDispatchError"
            ? receipt("late", "该运行已结束或无法即时引导，未另开运行。")
            : receipt("uncertain", "送达待核实，请查看原工作会话。"),
        ),
      ),
    );
  });
  const read: Controls["read"] = Effect.fn("Collaboration.readReceipt")(function* (
    input: ControlInput,
  ) {
    const to = destination(input);
    const m = MessageId.make(input.requestId);
    const record = yield* threads
      .getProjectThreadRecords(to, ["turnItems"], { firstUserMessageItemForMessageId: m })
      .pipe(Effect.orElseSucceed(() => null));
    return !!record?.turnItems.some(
      (u) =>
        u.type === "user_message" &&
        u.runId === to.runId &&
        u.messageId === m &&
        u.status === "completed" &&
        u.startedAt !== null &&
        u.completedAt !== null &&
        DateTime.toEpochMillis(u.completedAt) > DateTime.toEpochMillis(u.startedAt),
    );
  });
  return { deliver, read, finalReply: nativeFinalReply(threads) };
});

export const makeUpdates = Effect.fn("Collaboration.updates")(function* (
  controls: Controls,
  notify: Effect.Effect<void>,
) {
  const sql = yield* SqlClient.SqlClient;
  const list = (
    room: string,
  ) => sql<WorkUpdate>`SELECT CASE WHEN x.room=${room} THEN u.seq ELSE l.seq END AS seq,
      CASE WHEN x.room=${room} AND u.kind='steer' THEN u.request_id END AS "messageId",
      u.execution,u.kind,u.state,u.reason,u.acknowledged,u.next_execution AS "nextExecution"
    FROM collaboration_updates u JOIN collaboration_executions x ON x.id=u.execution
    JOIN collaboration_rooms r ON r.id=x.room
    LEFT JOIN collaboration_project_relays l ON l.target=u.seq AND l.kind='adjust'
    WHERE x.room=${room} OR (r.origin=${room} AND r.deleted=0 AND l.seq>r.linked_after)
    ORDER BY seq`;
  const inbox = Effect.fn("Collaboration.inbox")(function* (room: string) {
    return (yield* sql<{
      source: number;
    }>`SELECT source FROM collaboration_wakes WHERE room=${room} AND consumed IS NULL AND failure IS NULL ORDER BY priority DESC,source`).map(
      (w) => w.source,
    );
  });
  const register = (
    i: ControlInput,
  ) => sql`INSERT INTO collaboration_updates(seq,execution,request_id,kind,state,body)
 VALUES(${i.seq},${i.target.id},${i.requestId},${i.action},'pending',${i.text})`;
  const deliver = Effect.fn("Collaboration.dispatchUpdate")(function* (i: ControlInput) {
    const { state, reason } = yield* controls.deliver(i);
    yield* sql`UPDATE collaboration_updates SET state=${state},reason=${reason} WHERE seq=${i.seq} AND state='pending'`;
    yield* notify;
    if (state === "sent" && i.action === "steer") {
      for (let tick = 0; tick < 60; tick++) {
        if (yield* controls.read(i)) {
          yield* sql`UPDATE collaboration_updates SET state='read' WHERE seq=${i.seq} AND state='sent'`;
          yield* notify;
          return;
        }
        if (
          !(yield* sql`SELECT 1 FROM collaboration_executions WHERE id=${i.target.id} AND state='running'`)
            .length
        )
          return;
        yield* Effect.sleep("500 millis");
      }
    }
  });
  const pending = (id: string) =>
    sql`SELECT seq FROM collaboration_updates WHERE execution=${id} AND state='pending'`;
  const wait = Effect.fn("Collaboration.waitUpdates")(function* (id: string) {
    for (let n = 0; n < 160 && (yield* pending(id)).length; n++) yield* Effect.sleep("100 millis");
  });
  const verify = Effect.fn("Collaboration.verifyUpdates")(function* (
    id: string,
    edit: boolean,
    body: string,
  ) {
    const updates = yield* sql<{
      seq: number;
      body: string;
      kind: string;
      state: string;
    }>`SELECT seq,body,kind,state FROM collaboration_updates WHERE execution=${id} ORDER BY seq`;
    if (updates.some((u) => u.kind === "stop" && !["failed", "late"].includes(u.state)))
      return yield* new CollaborationError({ message: "用户已请求停止本轮，未写入改动。" });
    if (updates.some((u) => u.state === "pending"))
      return yield* new CollaborationError({ message: "追加回执尚未核实，保留原工作会话。" });
    if (
      edit &&
      updates.some(
        (u) => u.kind === "steer" && u.state !== "read" && !body.includes("收到补充 #" + u.seq),
      )
    )
      return yield* new CollaborationError({
        message: "未核实本次补充是否送达，已暂停写入，请助理核对。",
      });
    return updates.filter((u) => u.state === "queued");
  });
  const acknowledge = Effect.fn("Collaboration.acknowledge")(function* (
    id: string,
    body: string,
    seq: number,
  ) {
    const markers = Array.from(body.matchAll(/收到补充\s*#(\d+)\b/g), (match) => Number(match[1]));
    for (const marker of markers) {
      yield* sql`UPDATE collaboration_updates SET state='confirmed',acknowledged=${seq} WHERE seq=${marker} AND (execution=${id} OR next_execution=${id}) AND kind<>'stop' AND state IN ('sent','read','uncertain')`;
    }
  });
  // 原执行出错或停止后，没有下一轮可接收排队补充，保留原文并说明未送达。
  const finishFailed = (id: string, interrupted: boolean) =>
    sql`UPDATE collaboration_updates
      SET state=CASE WHEN kind='queue' THEN 'failed'
        WHEN kind='stop' AND ${Number(interrupted)} THEN 'stopped' ELSE 'uncertain' END,
        reason=CASE WHEN kind='queue' THEN '原运行已停止或出错，排队补充未发送。' ELSE reason END
      WHERE execution=${id} AND (state='pending' OR (kind='stop' AND state='sent') OR (kind='queue' AND state='queued'))`;
  const stopping = (id: string) =>
    sql`SELECT 1 FROM collaboration_updates WHERE execution=${id} AND kind='stop' AND state IN ('pending','sent') LIMIT 1`;
  const link = (previous: string, id: string) =>
    sql`UPDATE collaboration_updates SET next_execution=${id},state='sent' WHERE execution=${previous} AND state='queued' AND next_execution IS NULL`;
  return {
    list,
    inbox,
    register,
    deliver,
    wait,
    verify,
    acknowledge,
    finishFailed,
    stopping,
    link,
  };
});
