import { resolveThreadListSection } from "@t3tools/client-runtime/state/thread-list";
import type { CollaborationState } from "@t3tools/contracts/collaboration";
import type { Draft } from "./Workspace";

export type Room = CollaborationState["rooms"][number];
export type RoomView = "live" | "archive" | "trash";

export function roomView(room: Room): RoomView {
  return room.deleted ? "trash" : room.archived ? "archive" : "live";
}

export function unusedRoom(room: Room, active: readonly string[], draft?: Draft) {
  return !room.deleted && pristineRoom(room, active, draft);
}

export function projectRemovalBlock(
  projectId: string,
  { rooms, active }: Pick<CollaborationState, "rooms" | "active">,
  drafts: Record<string, Draft>,
) {
  const blocked = rooms.find(
    (r) =>
      r.projectId === projectId &&
      (!r.deleted || r.global || !pristineRoom(r, active, drafts[r.id])),
  );
  return blocked && roomView(blocked);
}

function pristineRoom(room: Room, active: readonly string[], draft?: Draft) {
  return (
    room.empty &&
    !room.archived &&
    !active.includes(room.id) &&
    (room.global || !room.worktreePath) &&
    !room.origin &&
    !room.pinned &&
    !room.group &&
    !room.done &&
    !room.snoozedUntil &&
    !room.pending &&
    !draft?.text &&
    !draft?.files.length &&
    !draft?.quote &&
    !draft?.model &&
    !draft?.execution &&
    !draft?.submitting &&
    !draft?.queued &&
    !draft?.targetRoom &&
    !draft?.prepareWorktree
  );
}

export function roomSections(
  rooms: readonly Room[],
  active: ReadonlySet<string>,
  workingFirst: boolean,
  now: number,
) {
  const sections: Record<ReturnType<typeof resolveThreadListSection>, Room[]> = {
    pinned: [],
    working: [],
    active: [],
    snoozed: [],
    settled: [],
  };
  const groups = new Map<string, Room[]>();
  for (const room of rooms) {
    const section = resolveThreadListSection({
      snoozed: !!room.snoozedUntil && Date.parse(room.snoozedUntil) > now,
      settled: !!room.done,
      pinned: !!room.pinned,
      working: workingFirst && !room.group && active.has(room.id),
    });
    // 与原生列表一致，分组按首个成员的位置显示，单独完成或稍后处理的会话离开分组。
    if (room.group && (section === "pinned" || section === "active")) {
      const group = groups.get(room.group);
      if (group) {
        group.push(room);
        continue;
      }
      groups.set(room.group, [room]);
    }
    sections[section].push(room);
  }
  return { ...sections, groups };
}
