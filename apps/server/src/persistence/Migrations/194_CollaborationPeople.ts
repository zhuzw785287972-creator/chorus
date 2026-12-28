import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE collaboration_profiles ADD COLUMN lead INTEGER NOT NULL DEFAULT 0`;
  yield* sql`UPDATE collaboration_profiles SET lead=1 WHERE id='supervisor'`;
  yield* sql`ALTER TABLE collaboration_profiles ADD COLUMN work_model TEXT`;
  yield* sql`ALTER TABLE collaboration_rooms ADD COLUMN manager TEXT NOT NULL DEFAULT 'supervisor'`;
  yield* sql`CREATE TABLE collaboration_rules (
    person TEXT NOT NULL, version INTEGER NOT NULL, author TEXT NOT NULL, at TEXT NOT NULL, blocks TEXT NOT NULL, restored INTEGER,
    PRIMARY KEY(person,version)
  )`;
  yield* sql`CREATE TABLE collaboration_scopes (
    room TEXT NOT NULL REFERENCES collaboration_rooms(id), person TEXT NOT NULL, version INTEGER NOT NULL,
    access TEXT NOT NULL, files TEXT NOT NULL, messages INTEGER NOT NULL, images INTEGER NOT NULL,
    PRIMARY KEY(room,person)
  )`;
  yield* sql`ALTER TABLE collaboration_executions ADD COLUMN access TEXT NOT NULL DEFAULT 'legacy'`;
  yield* sql`ALTER TABLE collaboration_executions ADD COLUMN materials TEXT NOT NULL DEFAULT '[]'`;
});
