import { assert, it } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import { GitCommandError } from "@t3tools/contracts/git";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";
import * as Deferred from "effect/Deferred";
import * as Stream from "effect/Stream";
import { supervisorId, type WorkspaceChange } from "@t3tools/contracts/collaboration";
import * as Sqlite from "../persistence/Sqlite.ts";
import { makeCompany } from "./company.ts";
import type { Ask } from "./nativeThreads.ts";
import * as ServerConfig from "../config.ts";
import * as GitWorkflowService from "../git/GitWorkflowService.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as VcsDriverRegistry from "../vcs/VcsDriverRegistry.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import { gitAt, local } from "./files.ts";
import { resolveRoomWorkspace, roomWorkspaceFor } from "./roomWorkspace.ts";

const platform = Layer.mergeAll(NodeServices.layer, NodeCrypto.layer);
const layer = GitWorkflowService.layerGitOnly.pipe(
  Layer.provide(VcsDriverRegistry.layer),
  Layer.provideMerge(GitVcsDriver.layer),
  Layer.provideMerge(VcsProcess.layer),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "room-git-" })),
  Layer.provideMerge(platform),
);
const run = (root: string, ...args: string[]) => Effect.promise(() => gitAt(root, args));
const init = Effect.fn("test.roomWorkspace.init")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.realPath(yield* fs.makeTempDirectoryScoped({ prefix: "group checkout " }));
  const git = yield* GitWorkflowService.GitWorkflowService;
  const history: string[] = [];
  const change = roomWorkspaceFor(
    git,
    () => Effect.void,
    (cwd) =>
      Effect.sync(() => {
        history.push(cwd);
      }),
  );
  yield* run(root, "init", "-b", "main");
  yield* run(root, "config", "user.name", "test");
  yield* run(root, "config", "user.email", "t@t");
  yield* fs.writeFileString(path.join(root, "product"), "original");
  yield* run(root, "add", "product");
  yield* run(root, "commit", "-m", "init");
  return { root, change, git, history, fs, path };
});
const create = { action: "createWorktree", baseBranch: "main", startFromOrigin: false } as const;

it.effect(
  "uses native Git to create isolated worktrees from one base, switch and reuse their actual branches",
  () =>
    Effect.gen(function* () {
      const { root, fs, path, change, history } = yield* init();
      const hook = path.join(root, ".git/hooks/post-checkout");
      yield* fs.writeFileString(hook, "#!/bin/sh\ntouch hook-ran\n");
      yield* fs.chmod(hook, 0o755);
      const a = yield* change(root, null, create);
      const b = yield* change(root, a.worktreePath, create);
      assert.ok(a.worktreePath && b.worktreePath && a.branch && b.branch);
      assert.notEqual(a.worktreePath, b.worktreePath);
      assert.notEqual(a.branch, b.branch);
      const first = a.worktreePath;
      const second = b.worktreePath;
      assert.equal(yield* fs.readFileString(path.join(first, "product")), "original");
      yield* fs.writeFileString(path.join(first, "product"), "changed");
      assert.equal(yield* fs.readFileString(path.join(second, "product")), "original");
      assert.equal(yield* fs.readFileString(path.join(root, "product")), "original");
      const named = yield* change(root, first, { action: "createBranch", branch: "feature/first" });
      assert.deepEqual(named, { branch: "feature/first", worktreePath: first });
      assert.deepEqual(yield* change(root, first, { action: "switch", branch: a.branch }), a);
      assert.deepEqual(
        yield* change(root, null, { action: "use", worktreePath: second, branch: b.branch }),
        b,
      );
      assert.isTrue(
        yield* Effect.isFailure(
          change(root, null, { action: "use", worktreePath: second, branch: "stale" }),
        ),
      );
      assert.equal(yield* fs.readFileString(path.join(first, "product")), "changed");
      assert.isFalse(yield* fs.exists(path.join(first, "hook-ran")));
      assert.deepEqual(history, [root, root, first, first]);
      assert.deepEqual(yield* change(root, second, { action: "use", worktreePath: null }), {
        branch: "main",
        worktreePath: null,
      });
    }).pipe(Effect.scoped, Effect.provide(layer)),
);
it.effect("rejects busy and conflicting checkouts and never checks out a stale file name", () =>
  Effect.gen(function* () {
    const { root, change, git, path, fs } = yield* init();
    const busy = roomWorkspaceFor(
      git,
      (cwd) =>
        Effect.fail(
          new GitCommandError({
            operation: "test",
            command: "git checkout",
            cwd,
            detail: "checkout busy",
          }),
        ),
      () => Effect.die("unexpected refresh"),
    );
    const conflict = { action: "switch", branch: "conflict" } as const;
    yield* run(root, "checkout", "-b", conflict.branch);
    const file = path.join(root, "product");
    yield* fs.writeFileString(file, "other");
    yield* run(root, "commit", "-am", "change");
    yield* run(root, "checkout", "main");
    assert.equal((yield* Effect.flip(busy(root, null, conflict))).message, "checkout busy");
    yield* fs.writeFileString(file, "keep");
    assert.isTrue(yield* Effect.isFailure(change(root, null, conflict)));
    assert.isTrue(
      yield* Effect.isFailure(change(root, null, { action: "switch", branch: "product" })),
    );
    assert.equal(yield* fs.readFileString(file), "keep");
    assert.equal((yield* run(root, "branch", "--show-current")).trim(), "main");
  }).pipe(Effect.scoped, Effect.provide(layer)),
);
it.effect(
  "rejects an unrelated or replaced worktree and still allows returning to a non-Git project",
  () =>
    Effect.gen(function* () {
      const { root, change, fs, path } = yield* init();
      const plain = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
      assert.deepEqual(yield* local(() => resolveRoomWorkspace(plain, null)), {
        root: plain,
        branch: null,
      });
      const another = yield* init();
      const use = (target: string) => change(root, null, { action: "use", worktreePath: target });
      assert.isTrue(yield* Effect.isFailure(use(another.root)));
      const folder = path.join(plain, "linked 目录");
      yield* run(root, "worktree", "add", "--detach", folder);
      assert.deepEqual(yield* use(folder), { worktreePath: folder, branch: null });
      yield* fs.rename(folder, path.join(plain, "moved"));
      assert.isTrue(yield* Effect.isFailure(use(folder)));
      yield* fs.makeDirectory(folder);
      yield* run(folder, "init", "-b", "foreign");
      assert.isTrue(yield* Effect.isFailure(use(folder)));
      assert.isTrue(
        yield* Effect.isFailure(change(root, folder, { action: "createBranch", branch: "no" })),
      );
      assert.deepEqual(yield* change(root, folder, { action: "use", worktreePath: null }), {
        worktreePath: null,
        branch: "main",
      });
    }).pipe(Effect.scoped, Effect.provide(layer)),
);
it.effect(
  "honors remote bases and tracks remote branches while keeping the local checkout intact",
  () =>
    Effect.gen(function* () {
      const { root, change, path, fs } = yield* init();
      const remote = yield* init();
      yield* run(root, "remote", "add", "origin", remote.root);
      yield* fs.writeFileString(path.join(remote.root, "product"), "remote");
      yield* run(remote.root, "commit", "-am", "remote");
      yield* run(remote.root, "branch", "remote-topic");
      yield* run(root, "branch", "t3");
      const selected = yield* change(root, null, { ...create, startFromOrigin: true });
      assert.ok(selected.worktreePath && selected.branch);
      assert.equal(yield* fs.readFileString(path.join(selected.worktreePath, "product")), "remote");
      assert.equal(yield* fs.readFileString(path.join(root, "product")), "original");
      yield* run(root, "fetch", "origin", "remote-topic");
      const tracking = yield* change(root, selected.worktreePath, {
        action: "switch",
        branch: "origin/remote-topic",
      });
      assert.equal(tracking.branch, "remote-topic");
      assert.equal(tracking.worktreePath, selected.worktreePath);
      assert.equal((yield* run(root, "branch", "--show-current")).trim(), "main");
    }).pipe(Effect.scoped, Effect.provide(layer)),
);
it.effect("rejects options and Git revision syntax before checkout or remote resolution", () =>
  Effect.gen(function* () {
    const { root, change, history } = yield* init();
    yield* run(root, "checkout", "-b", "other");
    yield* run(root, "checkout", "main");
    const names = yield* run(root, "branch", "--list");
    for (const branch of [
      "--detach",
      "-",
      "@{-1}",
      "main~1",
      "--track=origin/head",
      "feature:invalid",
    ]) {
      const actions = [
        { action: "switch", branch },
        { action: "createBranch", branch },
        { ...create, baseBranch: branch, startFromOrigin: true },
      ] as const;
      for (const action of actions)
        assert.isTrue(yield* Effect.isFailure(change(root, null, action)));
    }
    assert.deepEqual(history, []);
    assert.equal(yield* run(root, "branch", "--list"), names);
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

const groupSettings = Effect.succeed({
  ...DEFAULT_SERVER_SETTINGS,
  projectSettingsOverrides: {
    p: { branchNamingMode: "static" as const, branchNamePrefix: "dev/room" },
  },
});

it.effect("uses the project prefix and flattens an occupied nested branch prefix", () =>
  Effect.gen(function* () {
    const { root, git } = yield* init();
    const change = roomWorkspaceFor(
      git,
      () => Effect.void,
      () => Effect.void,
      { getSettings: groupSettings, inUse: () => Effect.succeed(false) },
    );
    const scopedChange = () => change(root, null, create, "p").pipe(Effect.scoped);
    const first = yield* scopedChange();
    assert.match(first.branch!, /^dev\/room\/[a-f0-9]{8}$/);
    yield* run(root, "worktree", "remove", first.worktreePath!);
    yield* run(root, "branch", "-d", first.branch!);
    yield* run(root, "branch", "dev/room");
    const second = yield* scopedChange();
    assert.match(second.branch!, /^dev-room-[a-f0-9]{8}$/);
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

it.effect("only reclaims an unbound, clean, unshared checkout after a failed binding", () =>
  Effect.gen(function* () {
    const { root, git, fs, path } = yield* init();
    for (const reason of ["clean", "modified", "ignored", "committed", "shared"]) {
      const change = roomWorkspaceFor(
        git,
        () => Effect.void,
        () => Effect.void,
        {
          getSettings: groupSettings,
          inUse: () => Effect.succeed(reason === "shared"),
        },
      );
      let checkout = "";
      let branch = "";
      const bind = Effect.gen(function* () {
        const target = yield* change(root, null, create, "p");
        checkout = target.worktreePath!;
        branch = target.branch!;
        if (reason === "modified" || reason === "committed") {
          yield* fs.writeFileString(path.join(checkout, "product"), "user changes");
          if (reason === "committed") yield* run(checkout, "commit", "-am", "user");
        }
        if (reason === "ignored") {
          yield* fs.writeFileString(path.join(root, ".git/info/exclude"), "saved.config");
          yield* fs.writeFileString(path.join(checkout, "saved.config"), "local changes");
        }
        return yield* Effect.fail("bind failed");
      });
      assert.equal(yield* bind.pipe(Effect.scoped, Effect.flip), "bind failed");
      assert.equal(yield* fs.exists(checkout), reason !== "clean");
      assert.equal(
        (yield* run(root, "branch", "--list", branch)).includes(branch),
        reason !== "clean",
      );
    }
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

const one = "336da304-cc81-422d-b186-795bc3a79885";
const two = "2b6ee54e-b54b-4592-bae0-a711253aba02";
const rooms = Effect.fn("test.groupWorkspaces")(function* (ask: Ask) {
  const fixture = yield* init();
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO projection_projects(project_id,title,workspace_root,scripts_json,created_at,updated_at)
    VALUES ('p','test',${fixture.root},'[]','2026','2026')`;
  const company = yield* makeCompany(
    ask,
    null,
    "",
    undefined,
    undefined,
    undefined,
    fixture.change,
  );
  yield* company.command({ kind: "grant", enabled: true });
  for (const room of [one, two]) yield* company.command({ kind: "create", projectId: "p", room });
  const snapshot = (room: string) =>
    company.subscribe(room).pipe(
      Stream.filter((state) => !state.active.includes(room)),
      Stream.runHead,
      Effect.flatMap(Effect.fromOption),
    );
  const select = (room: string, workspaceVersion: number, change: WorkspaceChange) =>
    company.command({ kind: "workspace", room, workspaceVersion, change });
  return { ...fixture, company, snapshot, select };
});
const groupsLayer = Layer.merge(layer, Sqlite.layerMemory);
const send = (room: string, workspaceVersion: number) =>
  ({
    kind: "send",
    to: supervisorId,
    room,
    requestId: room,
    text: "独立读取指定文件。",
    workspaceVersion,
  }) as const;
it.effect(
  "persists two room checkouts on first send and uses each one for the supervisor, worker and summary",
  () =>
    Effect.gen(function* () {
      const calls: Array<Parameters<Ask>[4]> = [];
      const files: string[] = [];
      const { root, fs, path, company, snapshot } = yield* rooms(
        (prompt, _model, _project, _files, context) => {
          const assign = !calls.some((item) => item.room === context.room);
          calls.push(context);
          if (!context.manager) files.push(prompt);
          return Effect.succeed({
            reply: "已核对",
            invitations: assign
              ? [
                  {
                    name: "分析师",
                    role: "分析",
                    soul: "读取提供的材料",
                    question: "核实文件",
                    files: ["product"],
                  },
                ]
              : [],
          });
        },
      );
      yield* run(root, "checkout", "-b", "alternate");
      yield* fs.writeFileString(path.join(root, "product"), "alternate-content");
      yield* run(root, "commit", "-am", "other");
      yield* run(root, "checkout", "main");
      for (const room of [one, two]) {
        const request = {
          ...send(room, 0),
          prepareWorktree: {
            baseBranch: room === one ? "main" : "alternate",
            startFromOrigin: false,
          },
        };
        yield* company.command(request);
        const state = yield* snapshot(room);
        const entry = state.rooms.find((item) => item.id === room)!;
        assert.ok(entry.worktreePath && entry.branch);
        assert.equal(entry.workspaceVersion, 1);
        assert.deepEqual(
          state.executions.map((e) => e.workspace),
          [entry.worktreePath, entry.worktreePath, entry.worktreePath],
        );
        const turns = calls.filter((c) => c.room === room);
        assert.deepEqual(
          turns.map((c) => c.manager),
          [true, false, true],
        );
        for (const turn of turns) {
          assert.equal(turn.worktreePath, entry.worktreePath);
          assert.equal(turn.branch, entry.branch);
          assert.equal(turn.workspaceVersion, entry.workspaceVersion);
        }
        yield* company.command(request);
        assert.lengthOf((yield* snapshot(room)).executions, 3);
      }
      const { rooms: both } = yield* snapshot(one);
      assert.notEqual(both[0]!.worktreePath, both[1]!.worktreePath);
      assert.notEqual(both[0]!.branch, both[1]!.branch);
      assert.lengthOf(files, 2);
      assert.include(files[0], "original");
      assert.notInclude(files[0], "alternate-content");
      assert.include(files[1], "alternate-content");
      assert.equal((yield* run(root, "branch", "--show-current")).trim(), "main");
      assert.equal(
        (yield* run(root, "worktree", "list", "--porcelain")).match(/^worktree /gm)?.length,
        3,
      );
    }).pipe(Effect.scoped, Effect.provide(groupsLayer)),
);
it.effect(
  "updates every room in a shared checkout, rejects old versions and protects a running peer",
  () =>
    Effect.gen(function* () {
      const entered = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const { root, company, snapshot, select, history } = yield* rooms(() =>
        Deferred.succeed(entered, undefined).pipe(
          Effect.andThen(Deferred.await(release)),
          Effect.as({ reply: "已完成", invitations: [] }),
        ),
      );
      yield* select(one, 0, { action: "createBranch", branch: "shared" });
      const shared = yield* snapshot(two);
      assert.deepEqual(
        shared.rooms.map((r) => [r.branch, r.workspaceVersion]),
        [
          ["shared", 1],
          ["shared", 1],
        ],
      );
      const back = { action: "switch", branch: "main" } as const;
      assert.isTrue(yield* Effect.isFailure(select(two, 0, back)));
      assert.isTrue(
        yield* Effect.isFailure(company.command({ ...send(two, 0), prepareWorktree: create })),
      );
      assert.isTrue(yield* Effect.isFailure(company.command(send(two, 0))));
      assert.lengthOf((yield* snapshot(two)).messages, 0);
      yield* company.command(send(one, 1));
      yield* Deferred.await(entered);
      assert.isTrue(yield* Effect.isFailure(select(two, 1, back)));
      assert.isTrue(yield* Effect.isFailure(select(one, 1, create)));
      assert.deepEqual(history, [root]);
      assert.equal((yield* run(root, "branch", "--show-current")).trim(), "shared");
      yield* Deferred.succeed(release, undefined);
      yield* snapshot(one);
      yield* select(two, 1, back);
      assert.deepEqual(
        (yield* snapshot(one)).rooms.map((r) => [r.branch, r.workspaceVersion]),
        [
          ["main", 2],
          ["main", 2],
        ],
      );
      assert.deepEqual(history, [root, root]);
    }).pipe(Effect.scoped, Effect.provide(groupsLayer)),
);

it.effect(
  "returns a group to the native project checkout without switching its former worktree",
  () =>
    Effect.gen(function* () {
      const entered = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const { root, company, snapshot, select, history } = yield* rooms(() =>
        Deferred.succeed(entered, undefined).pipe(
          Effect.andThen(Deferred.await(release)),
          Effect.as({ reply: "已完成", invitations: [] }),
        ),
      );
      yield* select(two, 0, { action: "createBranch", branch: "feature/a" });
      yield* select(one, 1, create);
      const source = (yield* snapshot(one)).rooms.find((r) => r.id === one)!;
      assert.ok(source.worktreePath && source.branch);
      const peer = "015f99b9-0ce0-4d2a-b4d1-2a0a7b4e2e22";
      yield* company.command({ kind: "create", room: peer, projectId: "p" });
      yield* select(peer, 0, {
        action: "use",
        worktreePath: source.worktreePath,
        branch: source.branch,
      });
      const back = { action: "switch", branch: "main", projectCheckout: true } as const;
      yield* company.command(send(two, 1));
      yield* Deferred.await(entered);
      try {
        assert.isTrue(yield* Effect.isFailure(select(one, 2, back)));
        assert.equal((yield* run(root, "branch", "--show-current")).trim(), "feature/a");
      } finally {
        yield* Deferred.succeed(release, undefined);
      }
      yield* snapshot(two);
      yield* select(one, 2, back);
      const current = (yield* snapshot(one)).rooms;
      assert.deepEqual(
        current.map((r) => [r.id, r.branch, r.worktreePath, r.workspaceVersion]),
        [
          [two, "main", null, 2],
          [peer, source.branch, source.worktreePath, 1],
          [one, "main", null, 3],
        ],
      );
      assert.isTrue(yield* Effect.isFailure(select(two, 1, back)));
      assert.isTrue(yield* Effect.isFailure(company.command(send(one, 2))));
      assert.equal((yield* run(root, "branch", "--show-current")).trim(), "main");
      assert.equal(
        (yield* run(source.worktreePath, "branch", "--show-current")).trim(),
        source.branch,
      );
      assert.deepEqual(history, [root, root, root]);
    }).pipe(Effect.scoped, Effect.provide(groupsLayer)),
);
