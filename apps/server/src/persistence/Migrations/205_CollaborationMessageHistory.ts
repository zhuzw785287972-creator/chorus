import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE collaboration_wakes ADD COLUMN operator TEXT`;
  yield* sql`ALTER TABLE collaboration_wakes ADD COLUMN original_text TEXT`;
  yield* sql`ALTER TABLE collaboration_wakes ADD COLUMN recipients TEXT`;
  yield* sql`ALTER TABLE collaboration_wakes ADD COLUMN priority INTEGER NOT NULL DEFAULT 0`;
  yield* sql`ALTER TABLE collaboration_rooms ADD COLUMN message_version INTEGER NOT NULL DEFAULT 0`;
  yield* sql`ALTER TABLE collaboration_messages ADD COLUMN edits TEXT NOT NULL DEFAULT '[]'`;
  yield* sql`ALTER TABLE collaboration_messages ADD COLUMN canceled INTEGER NOT NULL DEFAULT 0`;
  yield* sql`ALTER TABLE collaboration_messages ADD COLUMN delivered_body TEXT`;
  yield* sql`ALTER TABLE collaboration_messages ADD COLUMN copied_from INTEGER`;
  yield* sql`ALTER TABLE collaboration_messages ADD COLUMN copied_recipients TEXT`;
  yield* sql`CREATE UNIQUE INDEX collaboration_copied_messages ON collaboration_messages(room,copied_from) WHERE copied_from IS NOT NULL`;
});
