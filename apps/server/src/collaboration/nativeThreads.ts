import { briefAttachmentPrompt } from "./briefAttachments.ts";
import { openReply } from "./liveReplies.ts";
import { nativeFinalReply } from "./controls.ts";
import { ManagedThread, clearPrompt, rememberPrompt } from "./managed.ts";
import { json } from "./journal.ts";
import type * as SqlError from "effect/sql/SqlError";
import { CommandId, MessageId, ThreadId, type ProjectId } from "@t3tools/contracts/baseSchemas";
import {
  CollaborationError,
  CollaborationReply,
  collaborationAccess,
  collaborationTextOnly,
  workThreadPrefix,
  type Profile,
  type MessageAttachment,
} from "@t3tools/contracts/collaboration";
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
  attachments: readonly MessageAttachment[],
  context: {
    room: string;
    worktreePath: string | null;
    branch: string | null;
    workspaceVersion: number;
    person: Profile;
    title: string;
    notify: Effect.Effect<unknown>;
    execution: string;
    key: string;
    fresh: boolean;
    resumePrompt?: (previous: string) => string;
    limited: boolean;
    manager: boolean;
    edit?: boolean;
    published?: Effect.Effect<boolean>;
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
    message: "助理返回的派工或方案字段不完整，未执行本次决定。请打开助理工作会话核对。",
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
    const snapshot = yield* Effect.gen(function* () {
      const current = registry.getInstance(model.instanceId, { waitForReconcile: true });
      let instance = yield* current;
      // 补齐登录路径时注册表会替换实例。旧探测被取消后只等新实例，不能再刷新旧进程。
      while (instance?.enabled) {
        const source = instance.snapshot;
        if (!source.isAwaitingFirstCheck || !(yield* source.isAwaitingFirstCheck))
          return yield* source.getSnapshot;
        if (source.awaitFirstCheck) yield* source.awaitFirstCheck;
        instance = yield* current;
        if (!instance?.enabled || instance.snapshot !== source) continue;
        return yield* (yield* source.isAwaitingFirstCheck) ? source.refresh : source.getSnapshot;
      }
      return yield* fail("指定 Agent 不可用或不支持只读协作。");
    }).pipe(
      Effect.timeoutOrElse({
        duration: "12 seconds",
        orElse: () => Effect.fail(fail("Agent 启动检测超时，请稍后重试。")),
      }),
    );
    const access = collaborationAccess(snapshot);
    if (!access) return yield* fail("指定 Agent 不可用或不支持只读协作。");
    if (!snapshot.models.some((m) => m.slug === model.model))
      return yield* fail("该 Agent 未提供模型 " + model.model + "，请在设置中重新选择。");
    return { access, textOnly: collaborationTextOnly(snapshot) };
  });
});
// 复用的是原生会话中已经送达的上一条输入。无法确认连续性时照常发送全文。
export const prepareNativePrompt = Effect.fn("Collaboration.prepareNativePrompt")(function* (
  sql: SqlClient.SqlClient,
  thread: string,
  execution: string,
  full: string,
  resumePrompt: (previous: string) => string,
) {
  const [row] = yield* sql<{
    text: string;
    attemptId: string;
    nativeId: string;
    providerThread: string;
    ordinal: number;
  }>`SELECT json_extract(m.payload_json,'$.text') AS text,a.attempt_id AS "attemptId",
    json_extract(p.payload_json,'$.nativeThreadRef.nativeId') AS "nativeId",p.provider_thread_id AS "providerThread",r.ordinal
    FROM orchestration_v2_projection_threads t
    JOIN orchestration_v2_projection_provider_threads p ON p.provider_thread_id=t.active_provider_thread_id AND p.thread_id=t.thread_id
    JOIN orchestration_v2_projection_runs r ON r.thread_id=t.thread_id AND r.provider_thread_id=p.provider_thread_id
    JOIN orchestration_v2_projection_run_attempts a
      ON a.attempt_id=json_extract(r.payload_json,'$.activeAttemptId') AND a.run_id=r.run_id
      AND a.thread_id=t.thread_id AND a.provider_thread_id=p.provider_thread_id
    JOIN collaboration_executions x ON x.run_id=r.run_id AND x.thread_id=t.thread_id
    JOIN collaboration_executions q ON q.id=${execution} AND q.person=x.person AND q.room=x.room
    JOIN orchestration_v2_projection_messages m ON m.message_id=x.id AND m.run_id=r.run_id AND m.thread_id=t.thread_id
    WHERE t.thread_id=${thread} AND p.provider_session_id IS NOT NULL AND p.status='idle' AND p.owner_node_id IS NULL
    AND (p.provider='codex' OR (
      ((p.provider='grok-local' AND p.driver='cursor') OR (p.provider='omp-local' AND p.driver='acpRegistry'))
      AND json_extract(p.payload_json,'$.nativeThreadRef.strength')='strong'
      AND json_extract(p.payload_json,'$.nativeThreadRef.driver')=p.driver
    ))
    AND a.status='completed' AND json_extract(a.payload_json,'$.nativeThreadId')=json_extract(p.payload_json,'$.nativeThreadRef.nativeId')
    AND length(json_extract(p.payload_json,'$.nativeThreadRef.nativeId'))>0
    AND coalesce(json_array_length(p.payload_json,'$.handoffIds'),0)=0
    AND r.ordinal=(SELECT max(ordinal) FROM orchestration_v2_projection_runs WHERE thread_id=t.thread_id)
    AND r.status='completed' AND json_extract(r.payload_json,'$.contextHandoffId') IS NULL
    AND x.state='ended' AND x.mode=q.mode AND x.access=q.access AND x.grant_version=q.grant_version
    AND x.scope_version IS q.scope_version AND x.context_key=q.context_key AND x.workspace_version=q.workspace_version
    AND json_extract(x.profile,'$.ruleVersion')=json_extract(q.profile,'$.ruleVersion')
    AND NOT EXISTS (SELECT 1 FROM orchestration_v2_projection_turn_items i
      WHERE i.thread_id=t.thread_id AND i.type='compaction')
    LIMIT 1`;
  if (row) rememberPrompt(execution, row, full, resumePrompt(row.text));
});
export const makeNativeAsk = Effect.fn("Collaboration.makeNativeAsk")(function* (
  attachmentsDir: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const random = yield* SecureRandom.SecureRandom;
  const launches = yield* ThreadLaunchService;
  const threads = yield* ThreadManagementService;
  const finalReply = nativeFinalReply(threads);
  const validate = yield* makeValidator;
  const ask: Ask = Effect.fn("Company.nativeTurn")(function* (...args: Parameters<Ask>) {
    const [
      prompt,
      modelSelection,
      projectId,
      attachments,
      {
        room,
        worktreePath,
        branch,
        workspaceVersion,
        person,
        title,
        notify,
        execution,
        key,
        fresh,
        limited,
        manager,
        edit,
        published,
        started,
        resumePrompt,
      },
    ] = args;
    return yield* Effect.gen(function* () {
      const { access, textOnly } = yield* validate(modelSelection);
      if (access === "brief") {
        if (!limited && !manager)
          return yield* fail("该 Agent 不能浏览整个项目。请明确指定所需文件，或仅提供文字说明。");
      }
      const useSnapshot = textOnly && attachments.length > 0;
      const turnPrompt = useSnapshot
        ? yield* briefAttachmentPrompt(attachmentsDir, room, attachments, prompt, sql)
        : prompt;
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
          }>`SELECT b.thread_id FROM collaboration_threads b
          JOIN orchestration_v2_projection_threads t ON t.thread_id=b.thread_id AND t.project_id=${projectId}
          WHERE b.room=${room} AND b.person=${person.id} AND b.context=${key} AND b.model=${encodedModel}
            AND b.workspace_version=${workspaceVersion} AND t.deleted_at IS NULL AND t.archived_at IS NULL
            AND json_extract(t.payload_json,'$.worktreePath') IS ${worktreePath}
            AND json_extract(t.payload_json,'$.branch') IS ${branch}
          ORDER BY b.rowid DESC LIMIT 1`;
      const threadId = ThreadId.make(
        binding?.thread_id ??
          workThreadPrefix + room + (limited ? "-limited-" : "-") + (yield* random.uuidV4()),
      );
      const [queued] = yield* sql`UPDATE collaboration_executions
        SET intended_thread=${threadId},context_key=${key},workspace_version=${workspaceVersion}
        WHERE id=${execution} AND room=${room} AND state='queued'
        AND EXISTS (SELECT 1 FROM collaboration_rooms WHERE id=${room} AND workspace_version=${workspaceVersion}
          AND worktree_path IS ${worktreePath}) RETURNING id`;
      if (!queued) return yield* fail("群聊工作树已变更，本次派工未发送。");
      const target = { threadId, projectId };
      const base = {
        ...target,
        commandId,
        createdBy: "agent" as const,
        creationSource: "server" as const,
        modelSelection,
      };
      if (binding && resumePrompt && !attachments.length) {
        yield* prepareNativePrompt(sql, threadId, execution, turnPrompt, resumePrompt);
      }
      const message = { messageId, text: turnPrompt, attachments: useSnapshot ? [] : attachments };
      const start = Effect.gen(function* () {
        const result = yield* launches
          .launch({
            ...base,
            title: person.name + " · " + title,
            titleRenamed: true,
            workspaceStrategy:
              worktreePath === null
                ? { type: "root", branch: branch ?? undefined }
                : { type: "existing_worktree", worktreePath, branch: branch ?? undefined },
            interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
            runtimeMode: "approval-required",
            initialMessage: message,
          })
          .pipe(Effect.provideService(ManagedThread, threadId));
        yield* sql`INSERT INTO collaboration_threads(room,person,thread_id,context,model,title,workspace_version)
          VALUES(${room},${person.id},${threadId},${key},${encodedModel},${title},${workspaceVersion})`;
        yield* notify;
        return result.projection.messages.find((m) => m.id === messageId)?.runId;
      });
      const reply = yield* openReply(execution, {
        room,
        threadId,
        format: manager ? "reply" : edit ? "summary" : "text",
        ...(published ? { published } : {}),
      });
      const runId = binding
        ? (yield* threads
            .sendToThread({ ...base, ...message, mode: "queue" })
            .pipe(Effect.provideService(ManagedThread, threadId))).run.id
        : yield* start;
      if (!runId) return yield* fail("工作会话未返回运行编号，请查看原会话。");
      reply.runId = runId;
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
      const text = yield* finalReply(target, runId);
      if (!text) return yield* fail(person.name + " 没有返回总结，请查看工作会话。");
      return manager ? yield* parseDecision(text) : { reply: text, invitations: [] };
    }).pipe(
      Effect.scoped,
      Effect.ensuring(Effect.sync(() => clearPrompt(execution))),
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
