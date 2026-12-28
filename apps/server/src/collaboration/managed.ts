import { workThreadPrefix } from "@t3tools/contracts/collaboration";
import type { ThreadTokenUsageSnapshot } from "@t3tools/contracts/providerRuntime";
import * as Context from "effect/Context";

// 受管会话只接受服务端按本次派工绑定的命令，客户端字段不能充当身份凭据。
export const ManagedThread = Context.Reference<string | null>("t3/collaboration/ManagedThread", {
  defaultValue: () => null,
});

export function mayDispatch(
  type: string,
  target: string,
  authorized: string | null,
  source?: string,
) {
  if (source?.startsWith(workThreadPrefix)) return false;
  if (!target.startsWith(workThreadPrefix)) return true;
  switch (type) {
    case "thread.visit":
    case "thread.mark-unread":
    case "thread.title.regeneration.complete":
    case "thread.auto-settle":
    case "thread.background-work.settle":
    case "runtime-request.delivery.fail":
    case "prepared-run.release":
    case "prepared-run.progress":
    case "prepared-run.fail":
    case "provider-session.detach":
      return true;
    case "thread.create":
    case "thread.metadata.update":
    case "message.dispatch":
    case "run.interrupt":
    case "thread.stop":
      return authorized === target;
    default:
      return false;
  }
}

export const SteerRecipient = Context.Reference<string | null>("t3/collaboration/SteerRecipient", {
  defaultValue: () => null,
});

// 原生记录保留全文。只在当前请求存活且实际投递到同一原生上下文时使用精简版。
type PreviousPrompt = {
  attemptId: string;
  nativeId: string;
  providerThread: string;
  ordinal: number;
};
const pendingPrompts = new Map<string, PreviousPrompt & { full: string; short: string }>();
export function rememberPrompt(id: string, input: PreviousPrompt, full: string, short: string) {
  if (short.length < full.length)
    pendingPrompts.set(id, {
      attemptId: input.attemptId,
      nativeId: input.nativeId,
      providerThread: input.providerThread,
      ordinal: input.ordinal,
      full,
      short,
    });
}
export function hasPendingPrompt(id: string) {
  return pendingPrompts.has(id);
}
export function clearPrompt(id: string) {
  pendingPrompts.delete(id);
}
export function deliveryText(
  id: string,
  full: string,
  providerThread: string,
  nativeId: string | null | undefined,
  ordinal: number,
  measured: { attemptId: string; usage: ThreadTokenUsageSnapshot } | undefined,
) {
  const candidate = pendingPrompts.get(id);
  return candidate &&
    candidate.full === full &&
    candidate.nativeId === nativeId &&
    candidate.providerThread === providerThread &&
    candidate.ordinal + 1 === ordinal &&
    // 会话汇总可能滞后一轮，只采信紧邻的成功尝试实际报告的用量。
    measured?.attemptId === candidate.attemptId &&
    measured.usage.maxTokens !== undefined &&
    measured.usage.usedTokens > 0 &&
    measured.usage.usedTokens < measured.usage.maxTokens / 2
    ? candidate.short
    : full;
}
