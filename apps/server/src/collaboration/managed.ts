import { workThreadPrefix } from "@t3tools/contracts/collaboration";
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
