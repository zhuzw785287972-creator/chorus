import { CollaborationError, type CollaborationDraft } from "@t3tools/contracts/collaboration";
import * as Effect from "effect/Effect";
import * as PubSub from "effect/PubSub";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

// 草稿单独订阅，不进入聊天记录、派工上下文或未读通知。
export const makeRoomDrafts = Effect.fn("RoomDrafts.make")(function* (
  problem: (cause: unknown) => CollaborationError,
) {
  const sql = yield* SqlClient.SqlClient;
  const changes = yield* PubSub.unbounded<CollaborationDraft | null>();
  const live = sql`SELECT r.id FROM collaboration_rooms r
    JOIN projection_projects p ON p.project_id=r.project_id
    WHERE r.deleted=0 AND p.deleted_at IS NULL`;
  const snapshot = sql<CollaborationDraft>`SELECT room, revision, body AS text
    FROM collaboration_drafts WHERE room='' OR room IN (${live})`.pipe(Effect.mapError(problem));
  const drafts = Stream.unwrap(
    Effect.gen(function* () {
      const sub = yield* PubSub.subscribe(changes);
      return Stream.concat(
        Stream.fromEffect(snapshot),
        Stream.fromSubscription(sub).pipe(
          Stream.mapEffect(
            (
              row,
            ): Effect.Effect<
              CollaborationDraft | readonly CollaborationDraft[],
              CollaborationError
            > => (row ? Effect.succeed(row) : snapshot),
          ),
        ),
      );
    }),
  );
  const saveDraft = Effect.fn("RoomDrafts.save")(function* (input: CollaborationDraft) {
    const { room, revision, text } = input;
    const result = yield* sql.withTransaction(
      Effect.gen(function* () {
        if (room && !(yield* sql`SELECT 1 WHERE ${room} IN (${live})`).length)
          return yield* new CollaborationError({ message: "会话已移除，不能同步草稿。" });
        const [old] = yield* sql<CollaborationDraft>`SELECT room,revision,body AS text
        FROM collaboration_drafts WHERE room=${room}`;
        const current = old ?? { room, revision: 0, text: null };
        // 保留清空后的版本号，避免离线设备把已发送的旧稿写回来。
        if (current.revision !== revision || current.text === text)
          return { row: current, changed: false };
        yield* sql`INSERT INTO collaboration_drafts(room,revision,body) VALUES(${room},${revision + 1},${text})
        ON CONFLICT(room) DO UPDATE SET revision=excluded.revision,body=excluded.body`;
        return { row: { room, revision: revision + 1, text }, changed: true };
      }),
    );
    if (result.changed) yield* PubSub.publish(changes, result.row);
    return result.row;
  }, Effect.mapError(problem));
  return { drafts, saveDraft, refreshDrafts: PubSub.publish(changes, null) };
});
