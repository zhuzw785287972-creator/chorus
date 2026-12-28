// oxlint-disable effecttsgo/node-builtin-import -- Use a disposable on-disk database and real symlinks.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeOS from "node:os";
import * as NodeSqlite from "node:sqlite";
import { assert, it } from "@effect/vitest";
import { TeamStore, snapshot } from "./team.ts";
import { reconcile } from "./dispatch.ts";

const req = {
  action: "open",
  project: "p",
  session: "g",
  number: "02",
  supervisor: "lead",
  version: 1,
  model: "test",
  goal: "change boundary",
  soul: "assign as needed",
  file: "code.txt",
};
const assign = JSON.stringify({
  assignments: [{ employee: "dev", role: "engineer", instruction: "review", access: "edit" }],
});
const edit = { file: "code.txt", before: "> 10000", after: ">= 10000" };
function exercise(fn: (s: TeamStore, id: string, root: string) => void) {
  const dir = NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-collab-")));
  const root = NodePath.join(dir, "repo");
  NodeFS.mkdirSync(root);
  NodeFS.writeFileSync(NodePath.join(root, "code.txt"), "cents > 10000");
  NodeFS.writeFileSync(NodePath.join(root, "other.txt"), "cents > 10000");
  const native = new NodeSqlite.DatabaseSync(NodePath.join(dir, "statev2.sqlite"));
  native.exec(
    "CREATE TABLE projection_projects(project_id,workspace_root,deleted_at,archived_at);CREATE TABLE orchestration_v2_projection_messages(message_id,thread_id,run_id);CREATE TABLE orchestration_v2_projection_runs(thread_id,run_id,status);",
  );
  native.prepare("INSERT INTO projection_projects VALUES('p',?,NULL,NULL)").run(root);
  native.exec(
    "INSERT INTO orchestration_v2_projection_messages VALUES('msg','thread','run');INSERT INTO orchestration_v2_projection_runs VALUES('thread','run','running')",
  );
  native.close();
  const store = new TeamStore(dir);
  try {
    assert.throws(() => store.owner(req), /No staffing/);
    store.owner({ action: "grant", supervisor: "lead" });
    store.owner(req);
    fn(store, JSON.stringify(["p", "g", "02"]), root);
  } finally {
    store.close();
    NodeFS.rmSync(dir, { recursive: true, force: true });
  }
}
function deliver(s: TeamStore, id: string, result: string) {
  s.tx(() => {
    const t = s.load(id);
    const j = t.jobs.at(-1)!;
    j.state = "running";
    j.thread = "thread";
    j.run = "run";
    s.finish(t, j, result);
    s.save(t);
  });
}
function approve(s: TeamStore, id: string) {
  deliver(s, id, assign);
  deliver(s, id, '{"report":"boundary"}');
  deliver(s, id, '{"summary":"fix"}');
  const input = { ...req, action: "approve", plan: s.status().tasks[0]!.planId };
  assert.throws(() => s.owner({ ...input, version: 2 }), /Stale/);
  assert.throws(() => s.owner({ ...input, file: "other.txt" }), /Wrong/);
  s.owner(input);
  assert.deepEqual(s.owner(input), { duplicate: true });
  deliver(s, id, assign);
}
it("keeps a second task read-only even when the same employee is an approved writer elsewhere", () => {
  exercise((s, id, root) => {
    approve(s, id);
    const other = JSON.stringify(["p", "g", "03"]);
    s.owner({ ...req, number: "03" });
    deliver(s, other, assign);
    assert.equal(s.status().people.length, 1);
    assert.equal(s.status().members.length, 1);
    assert.throws(() => deliver(s, other, JSON.stringify({ report: "no", edit })), /denied/);
    assert.throws(
      () => deliver(s, other, '{"report":"bad","action":"approve"}'),
      /cannot dispatch/,
    );
    assert.throws(
      () => deliver(s, id, JSON.stringify({ report: "bad", edit: { ...edit, file: "other.txt" } })),
      /denied/,
    );
    assert.equal(snapshot(root, "code.txt").text, "cents > 10000");
    deliver(s, id, JSON.stringify({ report: "patch", edit }));
    assert.equal(snapshot(root, "code.txt").text, "cents >= 10000");
    assert.equal(snapshot(root, "other.txt").text, "cents > 10000");
    assert.equal(s.load(other).approval, undefined);
  });
});
it("refuses a stale replacement and rejects aliases and parent traversal", () => {
  exercise((s, id, root) => {
    approve(s, id);
    NodeFS.writeFileSync(NodePath.join(root, "code.txt"), "updated > 10000");
    assert.throws(() => deliver(s, id, JSON.stringify({ report: "patch", edit })), /Stale file/);
    NodeFS.symlinkSync("code.txt", NodePath.join(root, "link.txt"));
    assert.throws(() => snapshot(root, "link.txt"), /Symlink/);
    assert.throws(() => snapshot(root, "../repo/code.txt"), /Path/);
    assert.equal(snapshot(root, "code.txt").text, "updated > 10000");
  });
});
it("retains a revoked state after re-grant even for an in-flight employee", () => {
  exercise((s, id, root) => {
    approve(s, id);
    s.owner({ action: "revoke", supervisor: "lead" });
    s.owner({ action: "grant", supervisor: "lead" });
    assert.throws(() => deliver(s, id, JSON.stringify({ report: "patch", edit })), /Inactive/);
    assert.equal(snapshot(root, "code.txt").text, "cents > 10000");
  });
});
it("recovers an accepted but unrecorded launch without dispatching a second time", () => {
  exercise((s, id) => {
    const t = s.load(id);
    const j = t.jobs[0]!;
    j.state = "sending";
    j.thread = "thread";
    j.message = "msg";
    s.save(t);
    reconcile(s, { id, job: j.id });
    reconcile(s, { id, job: j.id });
    assert.equal(s.load(id).jobs[0]?.run, "run");
    assert.equal(s.db.prepare("SELECT count(*) n FROM audit WHERE action='recovered'").get()?.n, 1);
  });
});
it("does not guess a thread or blindly retry if the receipt is missing", () => {
  exercise((s, id) => {
    const t = s.load(id);
    const j = t.jobs[0]!;
    j.state = "sending";
    j.thread = "thread";
    j.message = "missing";
    s.save(t);
    assert.throws(() => reconcile(s, { id, job: j.id }), /Receipt unknown/);
    assert.throws(
      () => s.owner({ ...req, action: "note", employee: "dev", message: "extra", request: "a" }),
      /No unique/,
    );
    assert.equal(s.load(id).jobs.length, 1);
  });
});

it("routes by session, project, task and employee, and rejects stale instructions", () => {
  exercise((s, id) => {
    const other = JSON.stringify(["p", "g", "03"]);
    const note = {
      ...req,
      action: "note",
      employee: "dev",
      request: "extra",
      message: "minimal diff",
    };
    s.owner({ ...req, number: "03" });
    for (const target of [id, other]) {
      deliver(s, target, assign);
      const t = s.load(target);
      const j = t.jobs.at(-1)!;
      j.state = "running";
      j.thread = "thread-" + t.number;
      j.run = "run-" + t.number;
      s.save(t);
    }
    for (const wrong of [
      { session: "foreign" },
      { project: "foreign" },
      { employee: "unknown" },
      { version: 0 },
    ]) {
      assert.throws(() => s.owner({ ...note, ...wrong }));
    }
    s.owner(note);
    assert.deepEqual(s.owner(note), { duplicate: true });
    assert.throws(() => s.owner({ ...note, message: "other" }), /Conflicting/);
    assert.equal(s.load(id).jobs.at(-1)?.thread, "thread-02");
    assert.equal(s.load(id).jobs.at(-1)?.run, "run-02");
    assert.equal(s.load(other).jobs.length, 2);
  });
});

it("rejects file proposals from a read-only reviewer after approval", () => {
  exercise((s, id, root) => {
    approve(s, id);
    const t = s.load(id);
    t.jobs.at(-1)!.canEdit = false;
    s.save(t);
    assert.throws(() => deliver(s, id, JSON.stringify({ report: "edit", edit })), /Write denied/);
    assert.equal(snapshot(root, req.file).text, "cents > 10000");
  });
});
