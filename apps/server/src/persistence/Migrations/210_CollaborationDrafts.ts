import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // 空键对应尚未发送第一条消息的全局草稿，没有关联的会话行。
  yield* sql`CREATE TABLE collaboration_drafts (
    room TEXT PRIMARY KEY NOT NULL, revision INTEGER NOT NULL, body TEXT
  )`;
});
