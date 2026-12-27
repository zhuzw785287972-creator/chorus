import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE collaboration_executions ADD COLUMN intended_thread TEXT`;
  yield* sql`ALTER TABLE collaboration_executions ADD COLUMN context_key TEXT`;
  yield* sql`ALTER TABLE collaboration_executions ADD COLUMN scope_version INTEGER`;
  // 和主管的群消息同一事务。即使员工会话还没有创建，也能区分已指派与未指派。
  yield* sql`CREATE TABLE collaboration_dispatches (
    parent TEXT NOT NULL REFERENCES collaboration_executions(id),
    slot INTEGER NOT NULL, person TEXT NOT NULL, signature TEXT NOT NULL,
    request TEXT NOT NULL, rule_version INTEGER, scope_version INTEGER NOT NULL,
    attempt TEXT REFERENCES collaboration_executions(id), result INTEGER REFERENCES collaboration_messages(seq),
    PRIMARY KEY (parent,slot)
  )`;
  yield* sql`CREATE INDEX collaboration_wake_room ON collaboration_wakes(room,source) WHERE failure IS NULL`;
  yield* sql`CREATE INDEX collaboration_dispatch_attempt ON collaboration_dispatches(attempt)`;
});
