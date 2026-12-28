import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE collaboration_threads RENAME TO collaboration_old_threads`;
  yield* sql`CREATE TABLE collaboration_threads (
    room TEXT NOT NULL REFERENCES collaboration_rooms(id),
    person TEXT NOT NULL, thread_id TEXT NOT NULL PRIMARY KEY,
    context TEXT NOT NULL DEFAULT '', model TEXT, title TEXT
  )`;
  yield* sql`INSERT INTO collaboration_threads(room,person,thread_id)
    SELECT room,person,thread_id FROM collaboration_old_threads`;
  yield* sql`DROP TABLE collaboration_old_threads`;
  yield* sql`CREATE INDEX collaboration_thread_lookup ON collaboration_threads(room,person,context)`;
  yield* sql`CREATE TABLE collaboration_plans (
    seq INTEGER PRIMARY KEY REFERENCES collaboration_messages(seq),
    room TEXT NOT NULL REFERENCES collaboration_rooms(id), document TEXT NOT NULL,
    approval INTEGER UNIQUE REFERENCES collaboration_messages(seq), approved_at TEXT, operator TEXT,
    revoked INTEGER REFERENCES collaboration_messages(seq), replaced_by INTEGER REFERENCES collaboration_messages(seq)
  )`;
  yield* sql`CREATE INDEX collaboration_plans_room ON collaboration_plans(room,seq)`;
  yield* sql`CREATE TABLE collaboration_lists (
    room TEXT NOT NULL REFERENCES collaboration_rooms(id), version INTEGER NOT NULL,
    author TEXT NOT NULL, text TEXT NOT NULL, sources TEXT NOT NULL, at TEXT NOT NULL,
    origin INTEGER NOT NULL REFERENCES collaboration_messages(seq), request TEXT UNIQUE NOT NULL,
    PRIMARY KEY(room,version)
  )`;
  yield* sql`CREATE TABLE collaboration_executions (
    id TEXT PRIMARY KEY, room TEXT NOT NULL REFERENCES collaboration_rooms(id),
    person TEXT NOT NULL, name TEXT NOT NULL, source INTEGER NOT NULL REFERENCES collaboration_messages(seq),
    parent TEXT REFERENCES collaboration_executions(id), thread_id TEXT, run_id TEXT UNIQUE,
    mode TEXT NOT NULL, plan INTEGER REFERENCES collaboration_plans(seq),
    requested TEXT NOT NULL, sent TEXT, actual TEXT, state TEXT NOT NULL,
    created TEXT NOT NULL, updated TEXT NOT NULL, result INTEGER REFERENCES collaboration_messages(seq),
    reason TEXT, files TEXT NOT NULL, workspace TEXT NOT NULL, evidence TEXT, revision TEXT,
    profile TEXT NOT NULL, instruction TEXT NOT NULL, grant_version INTEGER NOT NULL
  )`;
  yield* sql`CREATE INDEX collaboration_execution_room ON collaboration_executions(room,source)`;
  yield* sql`CREATE TABLE collaboration_wakes (
    source INTEGER PRIMARY KEY REFERENCES collaboration_messages(seq), room TEXT NOT NULL,
    manager TEXT NOT NULL, grant_version INTEGER NOT NULL,
    plan INTEGER REFERENCES collaboration_plans(seq), consumed TEXT REFERENCES collaboration_executions(id)
  )`;
});
