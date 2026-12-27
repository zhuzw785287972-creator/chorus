import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import supervisorSoul from "../../collaboration/supervisor.soul.json" with { type: "json" };

// One local company per T3 environment. Projects share identities, never membership or transcripts.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE collaboration_profiles (
    id TEXT PRIMARY KEY, name TEXT UNIQUE NOT NULL, role TEXT NOT NULL, soul TEXT NOT NULL, model TEXT,
    grant_version INTEGER NOT NULL DEFAULT 0, enabled INTEGER NOT NULL DEFAULT 0
  )`;
  yield* sql`INSERT INTO collaboration_profiles (id,name,role,soul,model) VALUES
    ('supervisor','研发主管','主管',${supervisorSoul.join("\n")},NULL)`;
  yield* sql`CREATE TABLE collaboration_rooms (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL, title TEXT NOT NULL, model TEXT
  )`;
  yield* sql`CREATE TABLE collaboration_members (
    room TEXT REFERENCES collaboration_rooms(id), person TEXT REFERENCES collaboration_profiles(id),
    PRIMARY KEY (room,person)
  )`;
  yield* sql`CREATE TABLE collaboration_messages (
    seq INTEGER PRIMARY KEY AUTOINCREMENT, room TEXT NOT NULL REFERENCES collaboration_rooms(id),
    author TEXT NOT NULL, name TEXT NOT NULL, body TEXT NOT NULL, at TEXT NOT NULL,
    request_id TEXT UNIQUE
  )`;
  yield* sql`CREATE INDEX collaboration_timeline ON collaboration_messages(room,seq)`;
});
