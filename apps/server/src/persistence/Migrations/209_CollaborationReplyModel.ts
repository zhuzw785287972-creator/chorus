import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE collaboration_wakes ADD COLUMN reply_model TEXT`;
  yield* sql`ALTER TABLE collaboration_wakes ADD COLUMN reply_to TEXT`;
});
