import type { CollaborationState, Execution } from "@t3tools/contracts/collaboration";

export function chatTimeline(
  messages: CollaborationState["messages"],
  manager: string,
  jobs: ReadonlyMap<number, readonly Pick<Execution, "name">[]>,
) {
  const visible: CollaborationState["messages"][number][] = [];
  for (const [index, line] of messages.entries()) {
    if (line.canceled) continue;
    const group = line.author === manager ? jobs.get(line.seq) : undefined;
    // 同一条指派前的连续入群通知合并显示，保留原消息及顺序。
    if (group && group.length > 1) {
      const invites = new Map(
        group.map(({ name }) => [`${line.name} 邀请 ${name} 加入群聊`, name]),
      );
      const names: string[] = [];
      for (let i = index - 1; i >= 0; i--) {
        const prev = messages[i]!;
        const name = invites.get(prev.body);
        if (
          !name ||
          prev.author !== "system" ||
          prev.canceled ||
          prev.quote !== null ||
          prev.files.length ||
          prev.edits?.length
        )
          break;
        names.unshift(name);
        invites.delete(prev.body);
      }
      if (names.length > 1) {
        const first = visible.length - names.length;
        visible.splice(first, names.length, {
          ...visible[first]!,
          body: `${line.name} 邀请 ${names.join("、")} 加入群聊`,
        });
      }
    }
    visible.push(line);
  }
  return visible;
}
