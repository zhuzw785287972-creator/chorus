import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE collaboration_delivery_baselines (
    plan INTEGER PRIMARY KEY REFERENCES collaboration_plans(seq),
    contents TEXT NOT NULL,
    workspace_version INTEGER NOT NULL
  )`;
  yield* sql`CREATE TABLE collaboration_delivery_receipts (
    plan INTEGER NOT NULL REFERENCES collaboration_delivery_baselines(plan),
    path TEXT NOT NULL,
    owner TEXT NOT NULL,
    revision TEXT NOT NULL,
    stamp TEXT NOT NULL,
    PRIMARY KEY(plan,path)
  )`;
});
