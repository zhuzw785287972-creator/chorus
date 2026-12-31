import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as NodeSqlite from "node:sqlite";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { symlinksSupported } from "@t3tools/shared/testing/symlinks";
import { readOrcaDirectory } from "./orcaDirectory.ts";

const fixture = Effect.fnUntraced(function* (folders: readonly string[]) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const home = yield* fs.realPath(yield* fs.makeTempDirectoryScoped({ prefix: "t3-orca-test-" }));
  const directory = path.join(
    home,
    "Library",
    "Application Support",
    "orca",
    "profiles",
    "local-default",
  );
  yield* fs.makeDirectory(directory, { recursive: true });
  const file = path.join(directory, "profile-state.db");
  const bots = folders.map((folder, i) => ({
    hostId: folder === "remote" ? "other" : "local",
    id: `a7033f24-255c-4b77-a89c-00000000000${i}`,
    name: `员工${i}`,
    agent: "codex",
    folder,
    launch: { model: "demo", secret: "never-return" },
  }));
  yield* Effect.sync(() => {
    const db = new NodeSqlite.DatabaseSync(file);
    try {
      db.exec("create table profile_state_documents (domain text, payload text)");
      const insert = db.prepare("insert into profile_state_documents values (?,?)");
      insert.run("bots", JSON.stringify(bots));
      insert.run(
        "ui",
        JSON.stringify({
          botSidebarFolders: { folders: [{ name: "研发", keys: ["local/" + bots[0]?.id] }] },
        }),
      );
      insert.run("tokens", "never-return");
    } finally {
      db.close();
    }
  });
  const soulPath = (folder: string) => path.join(home, ".orca", "bots", folder, "SOUL.md");
  const write = Effect.fnUntraced(function* (folder: string, soul: string) {
    const candidate = soulPath(folder);
    yield* fs.makeDirectory(path.dirname(candidate), { recursive: true });
    yield* fs.writeFileString(candidate, soul);
  });
  return { home, fs, file, soulPath, write };
});

it.effect(
  "previews only local profiles and a safe, readable SOUL without mutating the source",
  () =>
    Effect.gen(function* () {
      const { home, fs, file, write } = yield* fixture([
        "bot-1",
        "remote",
        "missing",
        "../up",
        "long",
        "sensitive",
        "empty",
      ]);
      yield* write("bot-1", "  遵守岗位规则。\n");
      yield* write("remote", "not-local");
      yield* write("../up", "not-allowed");
      yield* write("long", "字".repeat(12001));
      yield* write("sensitive", "api_key=never-return");
      yield* write("empty", "  ");
      const before = yield* fs.readFile(file);
      const result = yield* readOrcaDirectory(home);
      assert.isNull(result.error);
      assert.strictEqual(result.profiles.length, 6);
      assert.deepStrictEqual(result.profiles[0], {
        id: "a7033f24-255c-4b77-a89c-000000000000",
        name: "员工0",
        role: "员工0",
        department: "研发",
        agent: "codex",
        model: "demo",
        soul: "遵守岗位规则。",
        problem: null,
      });
      assert.isTrue(result.profiles.slice(1).every((p) => p.problem !== null && !p.soul));
      assert.notMatch(JSON.stringify(result), /never-return|not-allowed|not-local/);
      assert.deepStrictEqual(yield* fs.readFile(file), before);
    }).pipe(Effect.provide(NodeServices.layer)),
);
it.effect.skipIf(!symlinksSupported)("skips linked SOUL files and linked databases", () =>
  Effect.gen(function* () {
    const { home, fs, file, soulPath, write } = yield* fixture(["local"]);
    yield* write("local", "original");
    yield* write("other", "not-permitted");
    yield* fs.remove(soulPath("local"));
    yield* fs.symlink(soulPath("other"), soulPath("local"));
    const first = yield* readOrcaDirectory(home);
    assert.strictEqual(first.profiles[0]?.soul, "");
    assert.isString(first.profiles[0]?.problem);
    yield* fs.rename(file, file + ".copy");
    yield* fs.symlink(file + ".copy", file);
    const second = yield* readOrcaDirectory(home);
    assert.deepStrictEqual(second.profiles, []);
    assert.isString(second.error);
  }).pipe(Effect.provide(NodeServices.layer)),
);
it.effect("handles missing and invalid sources without including their contents", () =>
  Effect.gen(function* () {
    const { home, fs, file } = yield* fixture([]);
    for (const kind of ["empty", "broken", "missing"]) {
      if (kind === "broken") yield* fs.writeFileString(file, "never-return");
      if (kind === "missing") yield* fs.remove(file);
      const result = yield* readOrcaDirectory(home);
      assert.deepStrictEqual(result.profiles, []);
      assert.isString(result.error);
      if (kind === "missing")
        assert.equal(result.error, "Couldn’t find the default Orca bot profiles on this computer.");
      assert.notMatch(JSON.stringify(result), /never-return/);
    }
  }).pipe(Effect.provide(NodeServices.layer)),
);
