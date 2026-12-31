import { createContext, type ReactNode } from "react";

// 只为群聊打开的受管会话补充展示信息。原始消息、工具调用和时间线仍取自原生会话。
export const WorkThreadContext = createContext<{
  threadId: string;
  agent: ReactNode;
  published: ReadonlyMap<string, string>;
  instructions: ReadonlyMap<string, WorkInstruction>;
} | null>(null);

export type WorkInstruction = {
  instruction: string;
  first?: boolean;
  name?: string;
  sender?: ReactNode;
};

export { workReports } from "@t3tools/client-runtime/collaboration-chat";
