// oxlint-disable effecttsgo/node-builtin-import -- All file operations are scoped to one temporary local Git repository.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeOS from "node:os";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, it } from "@effect/vitest";
import { supervisorId, type CollaborationReply } from "@t3tools/contracts/collaboration";
import * as SqlClient from "effect/sql/SqlClient";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as Sqlite from "../persistence/Sqlite.ts";
import { makeCompany } from "./company.ts";
import { gitAt } from "./files.ts";

let serial = 0;
const uid = () => "2202165e-abba-4c00-8293-" + String(++serial).padStart(12, "0");
const db = Layer.merge(Sqlite.layerMemory, NodeCrypto.layerSecureRandom);
const room = uid();
const tracked = "shipping.js";
const added = "notes/report.md";
const dirty = "extra.ts";
const setup = Effect.fn("Delivery.setup")(function* (withCheck = false) {
  const dir = yield* Effect.acquireRelease(
    Effect.sync(() =>
      NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "chorus-delivery-"))),
    ),
    (dir) => Effect.sync(() => NodeFS.rmSync(dir, { force: true, recursive: true })),
  );
  const root = NodePath.join(dir, "sample");
  const git = (...args: string[]) => Effect.promise(() => gitAt(root, args));
  const file = (name: string) => NodePath.join(root, name);
  const read = (name = tracked) => NodeFS.readFileSync(file(name), "utf8");
  NodeFS.mkdirSync(root);
  NodeFS.writeFileSync(file(tracked), "x>100", { mode: 0o750 });
  NodeFS.chmodSync(file(tracked), 0o750);
  yield* git("init", "-q", "-b", "main");
  NodeFS.writeFileSync(file("readonly.md"), "只读依据");
  yield* git("add", tracked, "readonly.md");
  yield* git(
    "-c",
    "user.email=qa@example.invalid",
    "-c",
    "user.name=QA",
    "commit",
    "-qm",
    "initial",
  );
  NodeFS.writeFileSync(file(dirty), "before");
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO projection_projects(project_id,title,workspace_root,scripts_json,created_at,updated_at)
   VALUES('sample','sample',${root},'[]','2026','2026')`;
  const files = [tracked, added, dirty];
  const edits = [
    { path: tracked, before: ">", after: ">=" },
    { path: added, before: null, after: "result" },
    { path: dirty, before: "before", after: "after" },
  ];
  const script: (typeof CollaborationReply.Type)[] = [
    {
      reply: "请确认",
      invitations: [],
      plan: {
        title: "边界",
        body: "满额免运费",
        acceptance: "恰好 100",
        files,
        sources: [1],
        inputs: ["readonly.md"],
        ...(withCheck ? { checks: [["node", tracked]] } : {}),
      },
    },
    {
      reply: "核对",
      invitations: [
        { name: "工程师", role: "开发", soul: "仅改差异", question: "调整", mode: "edit", files },
      ],
    },
    { reply: JSON.stringify({ summary: "边界调整", edits }), invitations: [] },
  ];
  if (withCheck)
    script.push(
      {
        reply: "执行验收",
        invitations: [
          {
            name: "验收员",
            role: "测试",
            soul: "仅验收",
            question: "执行检查",
            mode: "test",
            files,
            planRef: 2,
          },
        ],
      },
      { reply: "验收结果", invitations: [] },
    );
  const pause = yield* Deferred.make<void>();
  const open = makeCompany(
    (prompt) =>
      (prompt.includes("等候外部通知") ? Deferred.await(pause) : Effect.void).pipe(
        Effect.as(script.shift() ?? { reply: "完成", invitations: [] }),
      ),
    null,
    dir,
  );
  const c = yield* open;
  const snapshot = () =>
    c.subscribe(room).pipe(
      Stream.filter((s) => !s.active.includes(room)),
      Stream.runHead,
      Effect.flatMap(Effect.fromOption),
    );
  yield* c.command({ kind: "grant", enabled: true });
  yield* c.command({ kind: "create", projectId: "sample", room });
  yield* c.command({ kind: "send", room, to: supervisorId, text: "提供方案", requestId: uid() });
  const initial = yield* snapshot();
  const p = initial.plans[0]!;
  const preview = { room, digest: p.digest, seq: p.seq, action: "preview" } as const;
  assert.isTrue(yield* Effect.isFailure(c.delivery(preview)));
  yield* c.command({ ...preview, kind: "approve", requestId: uid() });
  const done = yield* snapshot();
  assert.ok(done.executions.find((e) => e.mode === "edit")?.revision, done.messages.at(-1)?.body);
  const apply = (revision: string, ...paths: string[]) => ({
    ...preview,
    action: "apply" as const,
    revision,
    paths,
  });
  const undo = (revision: string, ...paths: string[]) => ({
    ...preview,
    action: "rollback" as const,
    revision,
    paths,
  });
  return { root, c, p, preview, apply, undo, git, file, read, open, sql, pause, snapshot };
});

it.effect(
  "previews real files without mutation, applies a selection and rolls back across restart and revocation",
  () =>
    Effect.gen(function* () {
      const { root, c, preview, apply, undo, git, file, read, open } = yield* setup();
      const status = () => git("status", "--porcelain");
      const before = yield* status();
      const first = yield* c.delivery(preview);
      assert.equal(first.root, root);
      assert.equal(first.branch, "main");
      assert.equal(first.files[0]?.before, "x>100");
      assert.equal(first.files[0]?.after, "x>=100");
      assert.deepEqual(
        first.files.map((f) => f.state),
        ["available", "available", "conflict"],
      );
      assert.equal(yield* status(), before);
      for (const paths of [
        [],
        [tracked, dirty],
        [tracked, tracked],
        [tracked, "../path"],
        [".git/config"],
      ]) {
        assert.isTrue(yield* Effect.isFailure(c.delivery(apply(first.revision, ...paths))));
      }
      const partial = yield* c.delivery(apply(first.revision, tracked));
      assert.equal(read(), "x>=100");
      assert.equal(NodeFS.statSync(file(tracked)).mode & 0o777, 0o750);
      assert.isFalse(NodeFS.existsSync(file(added)));
      assert.isTrue(yield* Effect.isFailure(c.delivery(apply(first.revision, added))));
      const complete = yield* c.delivery(apply(partial.revision, added));
      assert.equal(read(added), "result");
      assert.equal(read(dirty), "before");
      assert.equal(yield* git("diff", "--cached", "--name-only"), "");
      const restarted = yield* open;
      assert.deepEqual(yield* restarted.delivery(preview), complete);
      const foreign = yield* restarted.delivery(preview, "another");
      assert.isTrue(
        yield* Effect.isFailure(restarted.delivery(undo(foreign.revision, tracked), "another")),
      );
      yield* restarted.command({ ...preview, kind: "revokePlan", requestId: uid() });
      const revoked = yield* restarted.delivery(preview);
      assert.include(revoked.warning ?? "", "授权");
      const partialUndo = yield* restarted.delivery(undo(revoked.revision, tracked));
      assert.equal(read(), "x>100");
      assert.equal(NodeFS.statSync(file(tracked)).mode & 0o777, 0o750);
      assert.isTrue(
        yield* Effect.isFailure(restarted.delivery(apply(partialUndo.revision, tracked))),
      );
      yield* restarted.delivery(undo(partialUndo.revision, added));
      assert.isFalse(NodeFS.existsSync(file(added)));
      assert.equal(yield* status(), before);
    }).pipe(Effect.provide(db)),
);
it.effect(
  "preserves outside edits, rejects a changed checkout, symbolic links, a stale grant and a tampered delivery",
  () =>
    Effect.gen(function* () {
      const { c, p, preview, apply, undo, git, file, read } = yield* setup();
      const first = yield* c.delivery(preview);
      yield* git("switch", "-q", "-c", "alternate");
      assert.isTrue(yield* Effect.isFailure(c.delivery(apply(first.revision, tracked))));
      yield* git("switch", "-q", "main");
      assert.isTrue(yield* Effect.isFailure(c.delivery({ ...preview, room: uid() })));
      assert.isTrue(yield* Effect.isFailure(c.delivery({ ...preview, digest: "other" })));
      NodeFS.symlinkSync(NodePath.dirname(file(tracked)), file("notes"));
      assert.isTrue(yield* Effect.isFailure(c.delivery(apply(first.revision, added))));
      NodeFS.unlinkSync(file("notes"));
      NodeFS.writeFileSync(file(tracked), "external");
      assert.isTrue(yield* Effect.isFailure(c.delivery(apply(first.revision, tracked, added))));
      const changed = yield* c.delivery(preview);
      assert.equal(changed.files[0]?.state, "conflict");
      assert.isTrue(yield* Effect.isFailure(c.delivery(apply(changed.revision, tracked, added))));
      assert.isFalse(NodeFS.existsSync(file(added)));
      const applied = yield* c.delivery(apply(changed.revision, added));
      assert.equal(read(), "external");
      NodeFS.writeFileSync(file(added), "external note");
      assert.isTrue(yield* Effect.isFailure(c.delivery(undo(applied.revision, added))));
      assert.equal(read(added), "external note");
      NodeFS.writeFileSync(file(tracked), "x>100");
      yield* c.command({ kind: "grant", enabled: false });
      yield* c.command({ kind: "grant", enabled: true });
      const blocked = yield* c.delivery(preview);
      assert.isTrue(yield* Effect.isFailure(c.delivery(apply(blocked.revision, tracked))));
      NodeFS.writeFileSync(NodePath.join(p.target, tracked), "manual");
      assert.isTrue(yield* Effect.isFailure(c.delivery(preview)));
      assert.equal(read(), "x>100");
    }).pipe(Effect.provide(db)),
);
it.effect("restores originals and new paths if the receipt transaction fails mid-batch", () =>
  Effect.gen(function* () {
    const { c, preview, apply, file, read, sql, root } = yield* setup();
    const first = yield* c.delivery(preview);
    const [row] = yield* sql<{
      contents: string;
    }>`SELECT contents FROM collaboration_delivery_baselines WHERE plan=${preview.seq}`;
    assert.notInclude(row!.contents, "只读依据");
    NodeFS.writeFileSync(file("readonly.md"), "修改的依据");
    assert.isTrue(yield* Effect.isFailure(c.delivery(apply(first.revision, tracked))));
    NodeFS.writeFileSync(file("readonly.md"), "只读依据");
    yield* sql`CREATE TRIGGER fail_delivery BEFORE INSERT ON collaboration_delivery_receipts
    WHEN NEW.path='notes/report.md' BEGIN SELECT RAISE(ABORT,'test receipt failure'); END`;
    assert.isTrue(yield* Effect.isFailure(c.delivery(apply(first.revision, tracked, added))));
    assert.equal(read(), "x>100");
    assert.isFalse(NodeFS.existsSync(file("notes")));
    assert.isFalse(NodeFS.readdirSync(root).some((s) => s.startsWith(".chorus-")));
    assert.deepEqual(yield* c.delivery(preview), first);
  }).pipe(Effect.provide(db)),
);

it.effect(
  "reports only actual checks for this delivery revision and refuses writes on a busy checkout",
  () =>
    Effect.gen(function* () {
      const { c, sql, preview, apply, read, pause, snapshot } = yield* setup(true);
      const checked = yield* c.delivery(preview);
      assert.deepEqual(checked.checks?.[0]?.argv, ["node", tracked]);
      assert.notEqual(checked.checks?.[0]?.exit, 0);
      assert.include(checked.warning ?? "", "验收命令未通过");
      assert.equal(checked.files[0]?.state, "available");
      yield* c.command({
        kind: "send",
        room,
        to: supervisorId,
        text: "等候外部通知",
        requestId: uid(),
      });
      assert.isTrue(yield* Effect.isFailure(c.delivery(apply(checked.revision, tracked))));
      assert.equal(read(), "x>100");
      yield* Deferred.succeed(pause, undefined);
      yield* snapshot();
      yield* sql`UPDATE collaboration_executions SET revision='older' WHERE mode='test'`;
      const older = yield* c.delivery(preview);
      assert.isEmpty(older.checks);
      assert.notEqual(older.revision, checked.revision);
      assert.isTrue(yield* Effect.isFailure(c.delivery(apply(checked.revision, tracked))));
      yield* sql`DELETE FROM collaboration_delivery_baselines WHERE plan=${preview.seq}`;
      const legacy = yield* c.delivery(preview);
      yield* c.delivery(apply(legacy.revision, tracked));
      assert.equal(read(), "x>=100");
    }).pipe(Effect.provide(db)),
);
