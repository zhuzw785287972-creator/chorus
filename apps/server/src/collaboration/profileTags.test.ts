import { assert, it } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import { runMigrations } from "../persistence/Migrations.ts";
import * as Sqlite from "../persistence/Sqlite.ts";
import { makeCompany, type Company } from "./company.ts";

const open = () => makeCompany(() => Effect.die("unexpected provider call"));
const snapshot = (c: Company["Service"]) =>
  c.subscribe("").pipe(Stream.runHead, Effect.flatMap(Effect.fromOption));
const engineer = {
  id: "336da304-cc81-422d-b186-795bc3a79885",
  name: "工程师",
  role: "后端",
  soul: "负责服务端",
  model: null,
};

it.effect("preserves a legacy directory, profile and assignment on upgrade", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`PRAGMA foreign_keys = ON`;
    yield* runMigrations({ toMigrationInclusive: 200 });
    yield* sql`UPDATE collaboration_company SET name='保留旧名称'`;
    yield* sql`INSERT INTO collaboration_departments VALUES ('研发部'),('设计部')`;
    yield* sql`INSERT INTO collaboration_profiles(id, name, role, soul, department, avatar)
      VALUES (${engineer.id},${engineer.name},${engineer.role},${engineer.soul},'研发部',3)`;
    yield* runMigrations();
    assert.deepEqual(yield* runMigrations(), []);
    const state = yield* snapshot(yield* open());
    assert.sameMembers([...state.departments], ["研发部", "设计部"]);
    assert.deepEqual(state.profiles[0]!.tags, []);
    assert.deepEqual(state.profiles[1]!.tags, ["研发部"]);
    assert.include(state.profiles[1]!, { ...engineer, avatar: 3 });
    assert.deepEqual(yield* sql`SELECT name FROM collaboration_company`, [{ name: "保留旧名称" }]);
  }).pipe(
    Effect.provide(
      Layer.merge(NodeSqliteClient.layer({ filename: ":memory:" }), NodeCrypto.layerSecureRandom),
    ),
  ),
);

it.effect("saves optional tags, renames and removes only the selected tag for each Agent", () =>
  Effect.gen(function* () {
    const c = yield* open();
    for (const name of ["开发", "后端"])
      yield* c.command({ kind: "department", previous: null, name });
    const initial = yield* snapshot(c);
    const lead = initial.profiles[0]!;
    yield* c.command({ kind: "save", profile: { ...lead, tags: ["开发"] } });
    yield* c.command({ kind: "save", profile: { ...engineer, tags: ["开发", "后端", "开发"] } });
    const read = yield* open();
    const saved = yield* snapshot(read);
    const { tags, ...legacy } = saved.profiles[1]!;
    assert.deepEqual(tags, ["开发", "后端"]);
    assert.deepEqual(saved.permissions, initial.permissions);
    yield* c.command({ kind: "save", profile: legacy });
    assert.deepEqual((yield* snapshot(c)).profiles[1]?.tags, ["开发", "后端"]);
    assert.isTrue(
      yield* Effect.isFailure(
        c.command({
          kind: "save",
          profile: { ...legacy, name: "误改", tags: ["开发", "已删除"] },
        }),
      ),
    );
    assert.deepEqual((yield* snapshot(c)).profiles, saved.profiles);
    yield* c.command({ kind: "department", previous: "开发", name: "研发" });
    assert.deepEqual(
      (yield* snapshot(c)).profiles.map((p) => p.tags),
      [["研发"], ["研发", "后端"]],
    );
    yield* c.command({ kind: "department", previous: "研发", name: null });
    const [manager, worker] = (yield* snapshot(c)).profiles;
    assert.deepEqual(manager?.tags, []);
    assert.deepEqual(worker?.tags, ["后端"]);
    assert.equal(worker?.department, "后端");
    yield* c.command({ kind: "save", profile: { ...worker!, tags: [] } });
    const cleared = (yield* snapshot(c)).profiles[1]!;
    assert.deepEqual(cleared.tags, []);
    assert.isNull(cleared.department);
    assert.equal(cleared.soul, engineer.soul);
    assert.equal(cleared.ruleVersion, saved.profiles[1]?.ruleVersion);
    yield* c.command({ kind: "save", profile: { ...cleared, tags: ["后端"] } });
    yield* c.command({ kind: "remove", id: engineer.id });
    const sql = yield* SqlClient.SqlClient;
    assert.deepEqual(yield* sql`SELECT * FROM collaboration_profile_tags`, []);
  }).pipe(Effect.provide(Layer.merge(Sqlite.layerMemory, NodeCrypto.layerSecureRandom))),
);
