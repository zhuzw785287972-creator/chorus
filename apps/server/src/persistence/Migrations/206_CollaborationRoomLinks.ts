import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE collaboration_rooms ADD COLUMN linked_after INTEGER NOT NULL DEFAULT 0`;
  yield* sql`ALTER TABLE collaboration_messages ADD COLUMN direct_owner TEXT`;
  yield* sql`ALTER TABLE collaboration_messages ADD COLUMN direct_room TEXT REFERENCES collaboration_rooms(id)`;
});
