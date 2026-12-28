import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE collaboration_rooms ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0`;
  yield* sql`ALTER TABLE collaboration_rooms ADD COLUMN archived INTEGER NOT NULL DEFAULT 0`;
  yield* sql`ALTER TABLE collaboration_rooms ADD COLUMN deleted INTEGER NOT NULL DEFAULT 0`;
  yield* sql`ALTER TABLE collaboration_rooms ADD COLUMN custom_title INTEGER NOT NULL DEFAULT 0`;
  yield* sql`ALTER TABLE collaboration_rooms ADD COLUMN room_group TEXT`;
  yield* sql`ALTER TABLE collaboration_rooms ADD COLUMN snoozed_until TEXT`;
  yield* sql`ALTER TABLE collaboration_rooms ADD COLUMN done_seq INTEGER`;
  yield* sql`ALTER TABLE collaboration_rooms ADD COLUMN read_seq INTEGER NOT NULL DEFAULT 0`;
  // 升级后只提示新消息，既有对话保留原来的标题、工作树和线程关联。
  yield* sql`UPDATE collaboration_rooms SET read_seq=coalesce(
    (SELECT max(seq) FROM collaboration_messages WHERE room=collaboration_rooms.id),0)`;
});
