import { ManagedThread } from "./managed.ts";
import { json } from "./journal.ts";
import type * as SqlError from "effect/sql/SqlError";
import { CommandId, MessageId, ThreadId, type ProjectId } from "@t3tools/contracts/baseSchemas";
import {
  CollaborationError,
  CollaborationReply,
  localGrokId,
  supportsCollaboration,
  workThreadPrefix,
  type Profile,
} from "@t3tools/contracts/collaboration";
import type { ChatImageAttachment } from "@t3tools/contracts/chatAttachment";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { DEFAULT_PROVIDER_INTERACTION_MODE } from "@t3tools/contracts/providerPolicy";
import * as Effect from "effect/Effect";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { ThreadLaunchService } from "../orchestration-v2/ThreadLaunchService.ts";
import { ThreadManagementService } from "../orchestration-v2/ThreadManagementService.ts";
import { ProviderInstanceRegistry } from "../provider/ProviderInstanceRegistry.ts";

export type Ask = (
  prompt: string,
  modelSelection: ModelSelection,
  projectId: ProjectId,
  attachments: readonly ChatImageAttachment[],
  context: {
    room: string;
    person: Profile;
    title: string;
    notify: Effect.Effect<unknown>;
    execution: string;
    key: string;
    fresh: boolean;
    limited: boolean;
    manager: boolean;
    started: (
      threadId: string,
      runId: string,
      sent: ModelSelection,
    ) => Effect.Effect<void, SqlError.SqlError | Schema.SchemaError>;
  },
) => Effect.Effect<typeof CollaborationReply.Type, CollaborationError>;

const fail = (message: string) => new CollaborationError({ message });
const isFailure = Schema.is(CollaborationError);
const invalidDecision = () =>
  new CollaborationError({
    message: "主管返回的派工或方案字段不完整，未执行本次决定。请打开主管工作会话核对。",
    invalidDecision: true,
  });
const decode = Schema.decodeEffect(Schema.fromJsonString(CollaborationReply));
export const parseDecision = (text: string) => {
  const json = text
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "");
  if (!json.startsWith("{")) return Effect.succeed({ reply: text, invitations: [] });
  return decode(json).pipe(Effect.mapError(invalidDecision));
};

export const makeValidator = Effect.gen(function* () {
  const registry = yield* ProviderInstanceRegistry;
  return Effect.fn("Collaboration.validateModel")(function* (model: ModelSelection) {
    const instance = yield* registry.getInstance(model.instanceId);
    if (!instance?.enabled || !supportsCollaboration(instance.driverKind, model.instanceId))
      return yield* fail("指定 Agent 不可用或不支持只读协作。");
    // 启动时原生目录先返回占位值，不能据此把排队消息判成“模型已下线”。
    const awaiting = instance.snapshot.isAwaitingFirstCheck;
    if (awaiting) {
      for (let attempt = 0; attempt < 120 && (yield* awaiting); attempt++)
        yield* Effect.sleep("100 millis");
    }
    const snapshot = yield* awaiting && (yield* awaiting)
      ? instance.snapshot.refresh
      : instance.snapshot.getSnapshot;
    if (!snapshot.models.some((m) => m.slug === model.model))
      return yield* fail("该 Agent 未提供模型 " + model.model + "，请在设置中重新选择。");
  });
});
export const makeNativeAsk = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const random = yield* SecureRandom.SecureRandom;
  const launches = yield* ThreadLaunchService;
  const threads = yield* ThreadManagementService;
  const validate = yield* makeValidator;
  const ask: Ask = Effect.fn("Company.nativeTurn")(function* (...args: Parameters<Ask>) {
    const [
      prompt,
      modelSelection,
      projectId,
      attachments,
      { room, person, title, notify, execution, key, fresh, limited, manager, started },
    ] = args;
    return yield* Effect.gen(function* () {
      yield* validate(modelSelection);
      if (modelSelection.instanceId === localGrokId) {
        if (attachments.length)
          return yield* fail("本机 Grok Build 只接收文本和指定文件快照，不支持附件。");
        if (!limited && !manager)
          return yield* fail(
            "本机 Grok Build 不能浏览整个项目。请明确指定所需文件，或仅提供文字说明。",
          );
      }
      const commandId = CommandId.make(execution);
      const messageId = MessageId.make(execution);
      yield* threads.assertProviderInstanceEnabled({
        projectId,
        commandId,
        instanceId: modelSelection.instanceId,
      });
      const encodedModel = yield* json(modelSelection);
      const [binding] = fresh
        ? []
        : yield* sql<{
            thread_id: string;
          }>`SELECT thread_id FROM collaboration_threads WHERE room=${room} AND person=${person.id} AND context=${key} AND model=${encodedModel} ORDER BY rowid DESC LIMIT 1`;
      const threadId = ThreadId.make(
        binding?.thread_id ??
          workThreadPrefix + room + (limited ? "-limited-" : "-") + (yield* random.uuidV4()),
      );
      yield* sql`UPDATE collaboration_executions SET intended_thread=${threadId},context_key=${key}
        WHERE id=${execution} AND room=${room} AND state='queued'`;
      const target = { threadId, projectId };
      const base = {
        ...target,
        commandId,
        createdBy: "agent" as const,
        creationSource: "server" as const,
        modelSelection,
      };
      const message = { messageId, text: prompt, attachments };
      const start = Effect.gen(function* () {
        const result = yield* launches
          .launch({
            ...base,
            title: person.name + " · " + title,
            titleRenamed: true,
            workspaceStrategy: { type: "root" },
            interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
            runtimeMode: "approval-required",
            initialMessage: message,
          })
          .pipe(Effect.provideService(ManagedThread, threadId));
        yield* sql`INSERT INTO collaboration_threads(room,person,thread_id,context,model,title) VALUES(${room},${person.id},${threadId},${key},${encodedModel},${title})`;
        yield* notify;
        return result.projection.messages.find((m) => m.id === messageId)?.runId;
      });
      const runId = binding
        ? (yield* threads
            .sendToThread({ ...base, ...message, mode: "queue" })
            .pipe(Effect.provideService(ManagedThread, threadId))).run.id
        : yield* start;
      if (!runId) return yield* fail("工作会话未返回运行编号，请查看原会话。");
      yield* started(threadId, runId, modelSelection);
      yield* notify;
      const result = yield* threads.waitForThread({ ...target, runId, timeoutMs: 600000 });
      if (
        result.run?.id === runId &&
        (result.run.status === "interrupted" || result.run.status === "cancelled")
      )
        return yield* new CollaborationError({
          message: "指定运行已停止，其他运行不受影响。",
          interrupted: true,
        });
      if (result.timedOut || result.run?.id !== runId)
        return yield* new CollaborationError({
          uncertain: true,
          message: person.name + " 的运行尚未取得最终回执，未自动重试。请核对原会话。",
        });
      if (result.run.status !== "completed")
        return yield* fail(person.name + " 的工作会话未正常完成，请打开原会话查看。");
      const { messages } = yield* threads.getProjectThreadRecords(target, ["messages"], {
        messageRoles: ["assistant"],
        messageRunIds: [runId],
      });
      const text = messages
        .findLast((m) => m.runId === runId && !m.streaming && m.text.trim())
        ?.text.trim();
      if (!text) return yield* fail(person.name + " 没有返回总结，请查看工作会话。");
      return manager ? yield* parseDecision(text) : { reply: text, invitations: [] };
    }).pipe(
      Effect.mapError((error) =>
        isFailure(error)
          ? error
          : fail(
              person.name +
                " 无法使用工作会话（" +
                error._tag +
                "），请检查原会话、模型和项目权限。",
            ),
      ),
    );
  });
  return ask;
});
