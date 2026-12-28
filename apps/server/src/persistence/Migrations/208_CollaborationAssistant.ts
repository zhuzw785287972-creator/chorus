import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import supervisorSoul from "../../collaboration/supervisor.soul.json" with { type: "json" };

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`UPDATE collaboration_profiles SET role='助理'
    WHERE id='supervisor' AND (role='主助理' OR
      (role='主管' AND EXISTS (SELECT 1 FROM collaboration_company WHERE id=1 AND name='')))`;

  // 只同步旧版初始模板，保留自定义 SOUL、历史版本和段落标识。
  const current = supervisorSoul.join("\n");
  const previous = current.replace("你是用户的助理。", "你是用户的主助理。");
  const [seed] = yield* sql`UPDATE collaboration_profiles SET soul=${current}
    WHERE id='supervisor' AND soul=${previous}
      AND NOT EXISTS (SELECT 1 FROM collaboration_rules WHERE person='supervisor' AND version>1)
    RETURNING id`;
  if (seed)
    yield* sql`UPDATE collaboration_rules SET blocks=json_set(blocks,'$[0].text',${supervisorSoul[0]})
      WHERE person='supervisor' AND version=1`;
});
