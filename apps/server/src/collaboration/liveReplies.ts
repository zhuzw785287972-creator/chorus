import type { LiveReplyRequest } from "@t3tools/contracts/collaboration";
import { isTopLevelJsonOffset } from "@t3tools/provider-core/server/mcpToolPresentation";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts/orchestrationV2";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

type Format = "reply" | "summary" | "text";

// 只预览顶层公开字段。半个转义符、派工参数、文件修改和工具内容都留在工作会话。
export function publicReply(text: string, format: Format): string {
  const body = text.trimStart();
  const json = body.replace(/^```(?:json)?\s*/iu, "");
  if (!json.startsWith("{")) {
    if (format === "summary" || /^[`~[]/u.test(body)) return "";
    return body.split(/\n[^\S\n]*(?:```(?:json)?\s*)?\{/iu, 1)[0] ?? "";
  }
  if (format === "text") return "";
  for (const field of json.matchAll(
    /[{,]\s*"(reply|summary)"\s*:\s*"((?:[^"\\]|\\(?:u[\da-fA-F]{4}|[^u]))*)/gu,
  )) {
    if (field[1] !== format || !isTopLevelJsonOffset(json, field.index)) continue;
    try {
      const value: unknown = JSON.parse('"' + field[2] + '"');
      return typeof value === "string" ? value.replace(/[\uD800-\uDBFF]$/u, "").trimStart() : "";
    } catch {
      return "";
    }
  }
  return "";
}

type Target = {
  readonly threadId: string;
  readonly room: string;
  readonly format: Format;
  readonly published?: Effect.Effect<boolean>;
  readonly text: SubscriptionRef.SubscriptionRef<string | null>;
  runId?: string;
};

// 与原生请求共生，只保留该次执行的最新公开文本，不写消息表、未读数或模型上下文。
const targets = new Map<string, Target>();
export const openReply = Effect.fn("Collaboration.openReply")(function* (
  execution: string,
  input: Omit<Target, "text" | "runId">,
) {
  const text = yield* SubscriptionRef.make<string | null>("");
  const target: Target = { ...input, text };
  yield* Effect.acquireRelease(
    Effect.sync(() => targets.set(execution, target)),
    () =>
      Effect.gen(function* () {
        targets.delete(execution);
        yield* SubscriptionRef.set(text, null);
      }),
  );
  return target;
});

export function replyStream(input: LiveReplyRequest) {
  const target = targets.get(input.execution);
  return target?.room === input.room && target.runId === input.runId
    ? SubscriptionRef.changes(target.text).pipe(
        Stream.takeWhile((value) => value !== null),
        Stream.changes,
      )
    : Stream.succeed("");
}

export function publishedReply(execution: string, threadId: string) {
  const target = targets.get(execution);
  return target?.threadId === threadId ? target.published : undefined;
}

export function previewReply(execution: string, item: OrchestrationV2TurnItem) {
  if (
    item.type !== "assistant_message" ||
    !item.streaming ||
    item.parentItemId !== null ||
    item.delivery === "async" ||
    (item.phase != null && item.phase !== "final_answer")
  )
    return;
  const target = targets.get(execution);
  if (!target || target.threadId !== item.threadId || target.runId !== item.runId) return;
  const value = publicReply(item.text, target.format);
  return SubscriptionRef.set(target.text, value);
}
