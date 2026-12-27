import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE collaboration_threads (
    room TEXT NOT NULL REFERENCES collaboration_rooms(id),
    person TEXT NOT NULL REFERENCES collaboration_profiles(id) ON DELETE CASCADE,
    thread_id TEXT NOT NULL UNIQUE,
    PRIMARY KEY (room,person)
  )`;
});
