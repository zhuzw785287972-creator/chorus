import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // 原有会话和档案的模型均属于默认 Codex 实例，空值仍表示继承。
  yield* sql`UPDATE collaboration_profiles SET model=json_object('instanceId','codex','model',model) WHERE model IS NOT NULL`;
  yield* sql`UPDATE collaboration_rooms SET model=json_object('instanceId','codex','model',model) WHERE model IS NOT NULL`;
});
