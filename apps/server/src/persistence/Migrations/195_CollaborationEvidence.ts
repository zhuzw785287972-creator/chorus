import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE collaboration_executions ADD COLUMN capture TEXT`;
  yield* sql`CREATE INDEX collaboration_execution_result ON collaboration_executions(room,result)`;
});
