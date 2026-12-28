import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE collaboration_updates(
    seq INTEGER PRIMARY KEY REFERENCES collaboration_messages(seq),execution TEXT NOT NULL REFERENCES collaboration_executions(id),
    request_id TEXT NOT NULL UNIQUE,kind TEXT NOT NULL,state TEXT NOT NULL,body TEXT NOT NULL,
    reason TEXT,acknowledged INTEGER REFERENCES collaboration_messages(seq),next_execution TEXT REFERENCES collaboration_executions(id)
 )`;
  yield* sql`CREATE INDEX collaboration_updates_execution ON collaboration_updates(execution,seq)`;
  yield* sql`ALTER TABLE collaboration_wakes ADD COLUMN prompt TEXT`;
  yield* sql`ALTER TABLE collaboration_wakes ADD COLUMN failure TEXT`;
  yield* sql`ALTER TABLE collaboration_executions ADD COLUMN replaces TEXT REFERENCES collaboration_executions(id)`;
  yield* sql`ALTER TABLE collaboration_executions ADD COLUMN rationale TEXT`;
});
