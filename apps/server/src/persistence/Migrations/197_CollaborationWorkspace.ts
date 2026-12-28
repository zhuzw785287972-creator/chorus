import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE collaboration_rooms ADD COLUMN worktree_path TEXT`;
  yield* sql`ALTER TABLE collaboration_rooms ADD COLUMN branch TEXT`;
  yield* sql`ALTER TABLE collaboration_rooms ADD COLUMN workspace_version INTEGER NOT NULL DEFAULT 0`;
  yield* sql`ALTER TABLE collaboration_threads ADD COLUMN workspace_version INTEGER NOT NULL DEFAULT 0`;
  yield* sql`ALTER TABLE collaboration_executions ADD COLUMN workspace_version INTEGER NOT NULL DEFAULT 0`;
});
