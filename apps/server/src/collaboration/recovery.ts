import { ProjectId, ThreadId, RunId } from "@t3tools/contracts/baseSchemas";
import type { Controls } from "./controls.ts";
import {
  CollaborationError,
  CollaborationReply,
  workThreadPrefix,
  type Execution,
  type Invitation,
  type Profile,
} from "@t3tools/contracts/collaboration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { json } from "./journal.ts";
import { parseDecision } from "./nativeThreads.ts";

export interface Slot {
  parent: string;
  slot: number;
}
export interface Dispatch extends Slot {
  person: string;
  ruleVersion: number | null;
  scopeVersion: number;
  request: Invitation;
  signature: string;
  attempt: string | null;
  result: number | null;
}
export function assignment(
  person: Profile,
  request: Invitation,
  scopeVersion: number,
  signature: string,
  parent: string,
  slot: number,
): Dispatch {
  return {
    person: person.id,
    request,
    scopeVersion,
    signature,
    parent,
    slot,
    ruleVersion: person.ruleVersion ?? null,
    attempt: null,
    result: null,
  };
}
const decode = Schema.decodeEffect(Schema.fromJsonString(CollaborationReply));
export const uncertain = (message: string) => new CollaborationError({ message, uncertain: true });
const fail = (message: string) => new CollaborationError({ message });
export const makeRecovery = Effect.fn("Recovery.make")(function* (
  finalReply: Controls["finalReply"],
) {
  const sql = yield* SqlClient.SqlClient;
  const save = Effect.fn("Recovery.save")(function* (d: Dispatch) {
    const request = yield* json({ reply: "", invitations: [d.request] });
    yield* sql`INSERT INTO collaboration_dispatches(parent,slot,person,rule_version,scope_version,request,signature)
      VALUES(${d.parent},${d.slot},${d.person},${d.ruleVersion},${d.scopeVersion},${request},${d.signature})`;
  });
  const batch = Effect.fn("Recovery.batch")(function* (parent: string) {
    const rows = yield* sql<
      Omit<Dispatch, "request"> & { request: string }
    >`SELECT parent,slot,person,rule_version AS "ruleVersion",
      scope_version AS "scopeVersion",signature,attempt,result,request FROM collaboration_dispatches WHERE parent=${parent} ORDER BY slot`;
    return yield* Effect.forEach(rows, (row) =>
      decode(row.request).pipe(Effect.map((r) => ({ ...row, request: r.invitations[0]! }))),
    );
  });
  const finish = (
    { parent, slot }: Slot,
    result: number,
  ) => sql`UPDATE collaboration_dispatches SET result=${result}
    WHERE parent=${parent} AND slot=${slot} AND result IS NULL`;
  const previous = (room: string, source: number) => sql<{
    signature: string;
    person: string;
    failed: number;
  }>`SELECT d.signature,d.person,
    CASE WHEN m.author='system' THEN 1 ELSE 0 END AS failed FROM collaboration_dispatches d
    JOIN collaboration_executions p ON p.id=d.parent LEFT JOIN collaboration_messages m ON m.seq=d.result
    WHERE p.room=${room} AND p.source=${source}`;
  // consumed 指向同一条原始消息的最近一次主管执行。已提交的派工批次可继续收集回执。
  const pending = (room: string | null) => sql<{
    source: number;
    room: string;
    manager: string;
    plan: number | null;
    prompt: string | null;
    version: number;
    consumed: string | null;
    reply_model: string | null;
    reply_to: string | null;
  }>`SELECT w.source,w.room,w.manager,w.plan,w.prompt,w.grant_version AS version,w.consumed,w.reply_model,w.reply_to
    FROM collaboration_wakes w LEFT JOIN collaboration_executions x ON x.id=w.consumed
    WHERE (${room} IS NULL OR w.room=${room}) AND w.failure IS NULL AND
      (w.consumed IS NULL OR x.state IN ('queued','running') OR
       (x.state='ended' AND EXISTS(SELECT 1 FROM collaboration_dispatches d WHERE d.parent=x.id)))
    ORDER BY (w.consumed IS NULL),w.priority DESC,w.source`;

  // 原生命令编号、来源消息和工作会话必须同时吻合。绝不根据标题、员工名称或时间猜测。
  const reconcile = Effect.fn("Recovery.reconcile")(function* () {
    const missing = yield* sql<{
      id: string;
      thread: string;
      run: string;
      person: string;
      room: string;
      key: string;
      model: string;
      title: string;
      version: number;
    }>`
      SELECT x.id,x.room,x.person,m.thread_id AS thread,m.run_id AS run,x.context_key AS key,x.requested AS model,c.title,x.workspace_version AS version
      FROM collaboration_executions x JOIN collaboration_rooms c ON c.id=x.room AND c.workspace_version=x.workspace_version
      JOIN orchestration_v2_projection_messages m ON m.message_id=x.id AND m.thread_id=x.intended_thread AND m.role='user'
      JOIN orchestration_v2_projection_threads t ON t.thread_id=m.thread_id AND t.project_id=c.project_id
        AND json_extract(t.payload_json,'$.worktreePath') IS c.worktree_path
      JOIN orchestration_v2_projection_runs r ON r.thread_id=m.thread_id AND r.run_id=m.run_id
        AND json_extract(r.payload_json,'$.userMessageId')=x.id
        AND r.provider_instance_id=json_extract(x.requested,'$.instanceId')
        AND json_extract(r.payload_json,'$.modelSelection.model')=json_extract(x.requested,'$.model')
      WHERE x.state='queued' AND x.run_id IS NULL AND x.context_key IS NOT NULL`;
    for (const row of missing) {
      if (!row.thread.startsWith(workThreadPrefix + row.room + "-")) continue;
      yield* sql`INSERT OR IGNORE INTO collaboration_threads(room,person,thread_id,context,model,title,workspace_version)
        VALUES(${row.room},${row.person},${row.thread},${row.key},${row.model},${row.title},${row.version})`;
      yield* sql`UPDATE collaboration_executions SET state='running',thread_id=${row.thread},run_id=${row.run},sent=requested
        WHERE id=${row.id} AND state='queued' AND EXISTS (SELECT 1 FROM collaboration_threads b
        WHERE b.thread_id=${row.thread} AND b.room=${row.room} AND b.person=${row.person} AND b.workspace_version=${row.version})`;
    }
    yield* sql`UPDATE collaboration_updates AS u SET state=CASE
      WHEN kind='queue' THEN 'queued'
      WHEN kind='stop' AND r.status IN ('cancelled','interrupted') THEN 'stopped'
      WHEN kind='steer' AND EXISTS(SELECT 1 FROM orchestration_v2_projection_messages m
        WHERE m.thread_id=x.thread_id AND m.run_id=x.run_id AND m.message_id=u.request_id) THEN 'read'
      ELSE 'uncertain' END
      FROM collaboration_executions x LEFT JOIN orchestration_v2_projection_runs r ON r.run_id=x.run_id AND r.thread_id=x.thread_id
      WHERE x.id=u.execution AND (u.state='pending' OR (u.state='sent' AND u.kind<>'queue'))`;
    yield* sql`UPDATE collaboration_executions AS x SET state='unknown',reason='没有找到可核实的原始派工记录，未重新执行。'
      WHERE x.state IN ('running','queued') AND NOT EXISTS (
        SELECT 1 FROM collaboration_wakes w WHERE w.consumed=x.id AND w.failure IS NULL
        UNION ALL SELECT 1 FROM collaboration_dispatches d JOIN collaboration_wakes w ON w.consumed=d.parent
          WHERE d.attempt=x.id AND w.failure IS NULL AND d.result IS NULL)`;
  });
  const reply = Effect.fn("Recovery.reply")(function* (
    x: Execution,
    room: string,
    person: Profile,
    branch: string | null,
    scopeVersion?: number,
  ) {
    if (!x.runId || !x.threadId || !x.threadId.startsWith(workThreadPrefix + room + "-"))
      return yield* uncertain("派工已记录，未查到匹配的原生运行回执。请核实原会话，未自动重发。");
    const [r] = yield* sql<{
      status: string;
      scope: number | null;
      project: string;
    }>`SELECT r.status,b.scope_version AS scope,c.project_id AS project
      FROM collaboration_executions b JOIN collaboration_rooms c ON c.id=b.room AND c.workspace_version=b.workspace_version
      JOIN orchestration_v2_projection_threads t ON t.thread_id=b.thread_id AND t.project_id=c.project_id
        AND json_extract(t.payload_json,'$.worktreePath') IS c.worktree_path
        AND json_extract(t.payload_json,'$.branch') IS ${branch}
      JOIN orchestration_v2_projection_runs r ON r.thread_id=b.thread_id AND r.run_id=b.run_id
      JOIN orchestration_v2_projection_messages m ON m.message_id=b.id AND m.thread_id=r.thread_id AND m.run_id=r.run_id AND m.role='user'
      WHERE b.id=${x.id} AND b.room=${room} AND b.person=${person.id} AND t.deleted_at IS NULL
        AND b.thread_id=${x.threadId} AND b.run_id=${x.runId}
        AND r.provider_instance_id=json_extract(b.requested,'$.instanceId')
        AND json_extract(r.payload_json,'$.modelSelection.model')=json_extract(b.requested,'$.model')
        AND json_extract(r.payload_json,'$.userMessageId')=b.id`;
    if (!r)
      return yield* uncertain("未找到与本人、项目、工作树、模型和派工编号一致的回执，未重新发送。");
    if (r.status === "interrupted" || r.status === "cancelled")
      return yield* new CollaborationError({
        interrupted: true,
        message: "原生运行已中断，未自动重发。",
      });
    if (r.status === "failed") return yield* fail("原生工作会话未正常完成，未自动重发。");
    if (r.status !== "completed")
      return yield* uncertain("原生运行缺少最终回执。请打开原会话核实，未自动重发。");
    if (
      (scopeVersion !== undefined && r.scope !== scopeVersion) ||
      x.ruleVersion !== (person.ruleVersion ?? null)
    )
      return yield* fail("人员规则或资料权限已变更，未采用旧会话结果。");
    if (x.mode === "edit")
      return yield* uncertain("服务在写入回执确认前退出。请在独立工作区核对差异，未重复写入。");
    const text = yield* finalReply(
      { projectId: ProjectId.make(r.project), threadId: ThreadId.make(x.threadId) },
      RunId.make(x.runId),
    );
    if (!text) return yield* uncertain("原生运行缺少最终回执。请打开原会话核实，未自动重发。");
    return x.mode === "supervisor" ? yield* parseDecision(text) : { reply: text, invitations: [] };
  });
  return { save, batch, finish, previous, pending, reconcile, reply };
});
