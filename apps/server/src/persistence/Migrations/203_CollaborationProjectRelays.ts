import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE collaboration_rooms ADD COLUMN origin TEXT REFERENCES collaboration_rooms(id)`;
  yield* sql`CREATE INDEX collaboration_room_origin ON collaboration_rooms(origin) WHERE origin IS NOT NULL`;
  yield* sql`CREATE TABLE collaboration_project_relays (
    seq INTEGER PRIMARY KEY REFERENCES collaboration_messages(seq),
    target INTEGER NOT NULL UNIQUE REFERENCES collaboration_messages(seq),
    kind TEXT NOT NULL
  )`;
});
