import { resetRootStack, type RootStackNavigation } from "../../lib/root-stack-reset";

// 冷启动和配对完成后都将对话设为首页，避免返回旧的会话列表。
export function openCollaborationHome(navigation: RootStackNavigation, accountHome: boolean) {
  resetRootStack(navigation, () => ({
    index: 0,
    routes: [{ name: "Collaboration", params: { accountHome } }],
  }));
}

interface Computer {
  readonly environmentId: string;
  readonly entry: { readonly enabled: boolean };
  readonly relayManaged: boolean;
}

// A room belongs to its original computer even if another one comes online first.
export function collaborationHost<T extends Computer>(
  environments: readonly T[],
  environmentId: string | undefined,
  accountHome: boolean | undefined,
): T | undefined {
  if (environmentId !== undefined) {
    return environments.find((e) => e.environmentId === environmentId && e.entry.enabled);
  }
  if (accountHome === undefined) return undefined;
  const computers = environments.filter((e) => e.entry.enabled && e.relayManaged === accountHome);
  return computers.length === 1 ? computers[0] : undefined;
}
