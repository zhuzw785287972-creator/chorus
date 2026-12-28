import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE collaboration_profile_tags (
    person TEXT NOT NULL REFERENCES collaboration_profiles(id) ON DELETE CASCADE,
    tag TEXT NOT NULL REFERENCES collaboration_departments(name) ON UPDATE CASCADE ON DELETE CASCADE,
    PRIMARY KEY (person, tag)
  )`;
  yield* sql`INSERT INTO collaboration_profile_tags(person, tag)
    SELECT id, department FROM collaboration_profiles WHERE department IS NOT NULL`;
});
