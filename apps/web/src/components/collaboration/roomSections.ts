export { roomSections } from "@t3tools/client-runtime/collaboration-chat";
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
