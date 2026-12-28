import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE collaboration_company (id INTEGER PRIMARY KEY CHECK(id=1), name TEXT NOT NULL)`;
  // 仅新建公司以空名标记待设置，已有用户保留原名（包括“研发公司”）。
  yield* sql`INSERT INTO collaboration_company VALUES(1,'')`;
  yield* sql`CREATE TABLE collaboration_departments (name TEXT PRIMARY KEY)`;
  yield* sql`ALTER TABLE collaboration_profiles ADD COLUMN department TEXT REFERENCES collaboration_departments(name) ON UPDATE CASCADE ON DELETE SET NULL`;
  yield* sql`ALTER TABLE collaboration_profiles ADD COLUMN avatar INTEGER`;
  yield* sql`ALTER TABLE collaboration_messages ADD COLUMN quote INTEGER REFERENCES collaboration_messages(seq)`;
  yield* sql`ALTER TABLE collaboration_messages ADD COLUMN files TEXT NOT NULL DEFAULT '[]'`;
});
