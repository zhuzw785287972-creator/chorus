import { checkSnapshot, prepare } from "./quality.ts";
import { validateChecks } from "./verification.ts";
import { gitAt, validatePaths, readMaterials } from "./files.ts";
import { parseDecision } from "./nativeThreads.ts";
import { mayDispatch } from "./managed.ts";
// oxlint-disable effecttsgo/node-builtin-import -- Create an isolated local Git fixture synchronously and delete only its own directory.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeOS from "node:os";
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, it } from "@effect/vitest";
import { type CollaborationReply, supervisorId } from "@t3tools/contracts/collaboration";
import * as SqlClient from "effect/sql/SqlClient";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as Sqlite from "../persistence/Sqlite.ts";
import { makeCompany } from "./company.ts";
import { makeJournal } from "./journal.ts";
import { applyChanges } from "./planFiles.ts";

let counter = 0;
function requestId() {
  return "3202165e-abba-4c00-8293-" + String(++counter).padStart(12, "0");
}
const db = Layer.merge(Sqlite.layerMemory, NodeCrypto.layerSecureRandom);
const room = "2ad45ac7-baea-4593-a9ed-d72068acb0c4";
const other = "35f60f20-cf5f-4dfe-a614-368b42923642";
const plan = {
  title: "调整边界",
  body: "包含等于 100",
  acceptance: "100 应免运费",
  files: ["shipping.js", "note.txt"],
  sources: [1],
};
const checklist = { base: 0, text: "待业务核对 · 已批准开发", sources: [1] };
const invite = {
  name: "甲",
  role: "研发",
  soul: "做必要改动",
  question: "检查边界",
  mode: "edit",
  files: ["shipping.js"],
} as const;
const proposal = { reply: "请确认", invitations: [], plan, checklist };
const edit = { path: "shipping.js", before: ">100", after: ">=100" };
type Response = typeof CollaborationReply.Type;
function newRepo() {
  const dir = NodeFS.realpathSync(
    NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-approval-")),
  );
  const root = NodePath.join(dir, "sample");
  NodeFS.mkdirSync(root);
  const git = (...args: string[]) =>
    NodeChildProcess.execFileSync("git", [
      "-C",
      root,
      "-c",
      "core.hooksPath=/dev/null",
      "-c",
      "user.email=qa@example.invalid",
      "-c",
      "user.name=QA",
      "-c",
      "commit.gpgSign=false",
      ...args,
    ]);
  git("init", "-q");
  const file = NodePath.join(root, "shipping.js");
  NodeFS.writeFileSync(file, "x>100");
  git("add", "shipping.js");
  git("commit", "-qm", "sample");
  return { dir, root, file, git };
}
const setup = Effect.fn("Plans.setup")(function* (...script: Response[]) {
  const { dir, root, file, git } = yield* Effect.acquireRelease(Effect.sync(newRepo), ({ dir }) =>
    Effect.sync(() => NodeFS.rmSync(dir, { recursive: true, force: true })),
  );
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO projection_projects(project_id,title,workspace_root,scripts_json,created_at,updated_at) VALUES('sample','sample',${root},'[]','2026','2026')`;
  const prompts: string[] = [];
  const c = yield* makeCompany(
    (text) => {
      prompts.push(text);
      return Effect.succeed(script.shift() ?? { reply: "已核对", invitations: [] });
    },
    null,
    dir,
  );
  yield* c.command({ kind: "grant", enabled: true });
  yield* c.command({ kind: "create", projectId: "sample", room });
  const snapshot = () =>
    c.subscribe(room).pipe(
      Stream.filter((s) => !s.active.includes(room)),
      Stream.runHead,
      Effect.flatMap(Effect.fromOption),
    );
  const send = (text: string) =>
    c.command({ kind: "send", room, text, to: supervisorId, requestId: requestId() });
  yield* send("请出方案");
  const first = yield* snapshot();
  const p = first.plans[0]!;
  const approve = () => ({
    kind: "approve" as const,
    room,
    requestId: requestId(),
    digest: p.digest,
    seq: p.seq,
  });
  return { c, send, snapshot, first, p, approve, dir, root, file, prompts, git };
});
it.effect(
  "publishes only after explicit approval, once, without changing the supervisor list",
  () =>
    Effect.gen(function* () {
      const { c, first, p, approve, file, prompts, snapshot, send } = yield* setup(
        proposal,
        { reply: "确认业务", invitations: [] },
        { reply: "请修改", invitations: [invite] },
        {
          reply:
            '{"summary":"调整判断","edits":[{"path":"shipping.js","before":">100","after":">=100"}]}',
          invitations: [],
        },
      );
      assert.equal(first.checklist?.version, 1);
      yield* send("确认");
      assert.isNull((yield* snapshot()).plans[0]!.approval);
      assert.isFalse(NodeFS.existsSync(p.target));
      yield* c.command(approve());
      yield* c.command(approve());
      const s = yield* snapshot();
      assert.lengthOf(prompts, 5);
      // 口头确认仍是只读轮次，批准方案后才提供开发派工规则。
      assert.include(prompts[0]!, "plan.checks");
      assert.notInclude(prompts[0]!, "revises");
      assert.include(prompts[1]!, "revises");
      assert.notInclude(prompts[1]!, "recheck");
      for (const prompt of prompts.slice(0, 2)) {
        assert.include(prompt, "本轮禁止 mode:edit");
        assert.notInclude(prompt, "planRef");
        assert.notInclude(prompt, "同批 edit");
      }
      assert.include(prompts[2]!, "planRef");
      assert.notInclude(prompts[2]!, "recheck");
      assert.include(prompts[2]!, "同批 edit");
      assert.include(prompts[2]!, "手动应用");
      assert.equal(s.executions.filter((x) => x.mode === "edit").length, 1);
      assert.isOk(s.executions.find((x) => x.mode === "edit")?.revision);
      assert.equal(s.checklist?.version, 1);
      assert.equal(NodeFS.readFileSync(file, "utf8"), "x>100");
      assert.equal(NodeFS.readFileSync(NodePath.join(p.target, "shipping.js"), "utf8"), "x>=100");
      assert.include(s.messages.at(-2)!.body, "@研发主管");
      yield* c.command({ ...approve(), kind: "revokePlan" });
      assert.isTrue(yield* Effect.isFailure(c.command(approve())));
    }).pipe(Effect.provide(db)),
);
it.effect(
  "requires the original checkout for approval but allows revocation from a different branch",
  () =>
    Effect.gen(function* () {
      const { c, approve, git, p, snapshot } = yield* setup(proposal);
      git("switch", "-q", "-c", "other");
      assert.isTrue(yield* Effect.isFailure(c.command(approve())));
      git("switch", "-q", p.tree!.branch);
      yield* c.command(approve());
      assert.isOk((yield* snapshot()).plans[0]!.approval);
      git("switch", "-q", "other");
      yield* c.command({ ...approve(), kind: "revokePlan" });
      assert.isOk((yield* snapshot()).plans[0]!.revoked);
    }).pipe(Effect.provide(db)),
);
it.effect("rejects obsolete, forged, cross-room and stale-base approval", () =>
  Effect.gen(function* () {
    const { c, send, approve, p, snapshot, file } = yield* setup(proposal, {
      reply: "修订",
      invitations: [],
      plan: { ...plan, revises: 2 },
    });
    yield* c.command({ kind: "create", projectId: "sample", room: other });
    assert.isTrue(yield* Effect.isFailure(c.command({ ...approve(), room: other })));
    assert.isTrue(yield* Effect.isFailure(c.command({ ...approve(), digest: "invalid" })));
    yield* send("修订");
    assert.isTrue(yield* Effect.isFailure(c.command(approve())));
    const s = yield* snapshot();
    const v = s.plans[1]!;
    assert.equal(v.version, 2);
    assert.equal(s.plans[0]!.replacedBy, v.seq);
    NodeFS.writeFileSync(file, "changed");
    assert.isTrue(
      yield* Effect.isFailure(c.command({ ...approve(), seq: v.seq, digest: v.digest })),
    );
    assert.isFalse(NodeFS.existsSync(p.target));
    assert.isTrue((yield* snapshot()).plans.every((x) => !x.approval));
  }).pipe(Effect.provide(db)),
);
it.effect("a checklist, employee message or missing approval cannot grant write access", () =>
  Effect.gen(function* () {
    const { c, first, dir } = yield* setup({
      reply: "已批准开发",
      invitations: [invite],
      checklist,
    });
    assert.lengthOf(first.profiles, 1);
    assert.lengthOf(first.plans, 0);
    assert.equal(first.messages.at(-1)?.author, "system");
    const j = yield* makeJournal(dir);
    const write = (key: string, author = supervisorId, base = 0) =>
      j.update(room, author, 1, key, { ...checklist, base });
    yield* write("a");
    yield* write("a");
    assert.isTrue(yield* Effect.isFailure(write("b")));
    assert.isTrue(yield* Effect.isFailure(write("c", "other", 1)));
    assert.equal((yield* j.list(room))?.version, 1);
    yield* c.command({ kind: "create", projectId: "sample", room: other });
    assert.isTrue(yield* Effect.isFailure(j.references(other, [1])));
  }).pipe(Effect.provide(db)),
);
it.effect(
  "limits text edits to the confirmed scope, verifies unique before text and preserves external changes",
  () =>
    Effect.gen(function* () {
      const { p, dir, root } = yield* setup(proposal);
      for (const f of ["../a", "/tmp/out", ".git/index", "a/.env.local", "x/../y", "a\\b"])
        assert.throws(() => validatePaths([f]));
      const snapshot = (files: readonly string[]) =>
        prepare({
          directory: dir,
          id: "scope",
          room,
          root,
          plan: p,
          prior: null,
          published: null,
          request: invite,
          files,
        });
      assert.isTrue(yield* Effect.isFailure(snapshot(["other"])));
      const { contents } = yield* snapshot(p.files);
      const change = (
        edits: readonly { path: string; before: string | null; after: string }[],
        published: string | null = null,
      ) => applyChanges(p, contents, { edits, summary: "test" }, published);
      assert.isTrue(yield* Effect.isFailure(change([edit, { ...edit, path: "other" }])));
      assert.isTrue(yield* Effect.isFailure(change([{ ...edit, before: "0" }])));
      assert.isFalse(NodeFS.existsSync(p.target));
      const result = yield* change([edit, { path: "note.txt", before: null, after: "note" }]);
      assert.lengthOf(result.files, 2);
      const file = NodePath.join(p.target, "shipping.js");
      NodeFS.writeFileSync(file, "external");
      assert.isTrue(yield* Effect.isFailure(change([edit], result.revision)));
      assert.equal(NodeFS.readFileSync(file, "utf8"), "external");
    }).pipe(Effect.provide(db)),
);

it("a client, employee and unrelated group cannot steer, fork or elevate a managed thread", () => {
  const id = "collab-room-one";
  assert.isTrue(mayDispatch("message.dispatch", "regular-thread", null));
  assert.isTrue(mayDispatch("thread.visit", id, null));
  assert.isTrue(mayDispatch("thread.metadata.update", id, id));
  assert.isFalse(mayDispatch("thread.metadata.update", id, null));
  assert.isFalse(mayDispatch("message.dispatch", id, null));
  assert.isFalse(mayDispatch("thread.fork", "ordinary", null, id));
  assert.isFalse(mayDispatch("run.interrupt", id, "collab-room-two"));
  assert.isFalse(mayDispatch("thread.runtime-mode.set", id, id));
  assert.isFalse(mayDispatch("delegated_task.request", id, id));
  assert.isTrue(mayDispatch("message.dispatch", id, id));
});

it.effect("allows a reply with no dispatch and never synthesizes missing authorizations", () =>
  Effect.gen(function* () {
    const output = yield* parseDecision(
      '{"reply":"ok","invitations":[{"name":"甲","mode":"review","question":"复核","recheck":{"result":148,"name":"甲"}}]}',
    );
    assert.equal(output.invitations[0]?.recheck, 148);
    assert.deepStrictEqual((yield* parseDecision('{"reply":"hello"}')).invitations, []);
    assert.isTrue(yield* Effect.isFailure(parseDecision('{"reply":"no","plan":{"title":"no"}}')));
    assert.isTrue(
      yield* Effect.isFailure(parseDecision('{"reply":"no","invitations":[{"name":"甲"}]}')),
    );
  }),
);
it.effect(
  "copies the real index, dirty lines and selected untracked files without sharing the original checkout",
  () =>
    Effect.gen(function* () {
      const { dir, root, file } = yield* Effect.acquireRelease(Effect.sync(newRepo), ({ dir }) =>
        Effect.sync(() => NodeFS.rmSync(dir, { recursive: true, force: true })),
      );
      const write = (name: string, text: string) =>
        NodeFS.writeFileSync(NodePath.join(root, name), text);
      write("shipping.js", "staged\n");
      yield* Effect.promise(() => gitAt(root, ["add", "shipping.js"]));
      write("shipping.js", "dirty\n");
      write("note.txt", "included\n");
      write("hidden.txt", "not requested\n");
      const { capture: v } = yield* prepare({
        directory: dir,
        id: "review",
        room,
        root,
        plan: null,
        prior: null,
        published: null,
        request: { ...invite, mode: "review" },
        files: plan.files,
      });
      assert.deepStrictEqual(v.tree.staged, ["shipping.js"]);
      assert.deepStrictEqual(v.tree.unstaged, ["shipping.js"]);
      assert.deepStrictEqual(v.tree.untracked, ["note.txt"]);
      assert.equal(
        yield* Effect.promise(() => gitAt(v.location, ["show", ":shipping.js"])),
        "staged\n",
      );
      assert.equal(
        NodeFS.readFileSync(NodePath.join(v.location, "shipping.js"), "utf8"),
        "dirty\n",
      );
      assert.isFalse(NodeFS.existsSync(NodePath.join(v.location, "hidden.txt")));
      assert.include(v.diff, "+dirty");
      assert.include(v.diff, "+included");
      yield* checkSnapshot(v, null);
      NodeFS.writeFileSync(file, "changed outside");
      assert.isTrue(yield* Effect.isFailure(checkSnapshot(v, null)));
      assert.equal(NodeFS.readFileSync(file, "utf8"), "changed outside");
    }),
);
it.effect("integrates disjoint paths and links later review to the changed source only", () =>
  Effect.gen(function* () {
    const { dir, root, file, p } = yield* setup(proposal);
    const args = {
      directory: dir,
      room,
      root,
      plan: p,
      prior: null,
      published: null,
      request: invite,
    };
    const a = yield* prepare({ ...args, files: ["shipping.js"], id: "a" });
    const b = yield* prepare({ ...args, files: ["note.txt"], id: "b" });
    const one = yield* applyChanges(
      p,
      a.contents,
      { summary: "a", edits: [edit] },
      null,
      a.capture.location,
    );
    const two = yield* applyChanges(
      p,
      b.contents,
      { summary: "b", edits: [{ path: "note.txt", before: null, after: "missing units" }] },
      one.revision,
      b.capture.location,
    );
    assert.equal(NodeFS.readFileSync(NodePath.join(p.target, "shipping.js"), "utf8"), "x>=100");
    assert.isFalse(NodeFS.existsSync(NodePath.join(a.capture.location, "note.txt")));
    assert.isFalse(NodeFS.existsSync(NodePath.join(b.capture.location, "shipping.js")));
    assert.isTrue(
      yield* Effect.isFailure(
        applyChanges(p, a.contents, { summary: "conflict", edits: [edit] }, two.revision),
      ),
    );
    const r = {
      ...args,
      files: p.files,
      request: { ...invite, mode: "review" as const, subject: "事项 4" },
      published: two.revision,
    };
    const first = yield* prepare({ ...r, id: "review1" });
    assert.equal(first.capture.revision, two.revision);
    const next = {
      ...r,
      prior: first.capture,
      request: { ...r.request, recheck: 31 },
      id: "review2",
    };
    assert.isTrue(yield* Effect.isFailure(prepare(next)));
    const note = NodePath.join(p.target, "note.txt");
    NodeFS.writeFileSync(note, "10000 分");
    const second = yield* prepare(next);
    assert.equal(second.capture.origin, p.target);
    assert.equal(second.capture.previous, 31);
    assert.notEqual(second.capture.revision, first.capture.revision);
    assert.include(second.capture.diff, "-missing units");
    assert.include(second.capture.diff, "+10000 分");
    NodeFS.writeFileSync(file, "x>=101");
    assert.isTrue(yield* Effect.isFailure(prepare({ ...next, id: "both" })));
    const selected = yield* prepare({
      ...next,
      id: "chosen",
      request: { ...next.request, location: "project" },
    });
    assert.equal(selected.capture.origin, root);
    NodeFS.writeFileSync(NodePath.join(first.capture.location, "note.txt"), "overwritten");
    assert.isTrue(
      yield* Effect.isFailure(
        prepare({ ...next, id: "tamper", request: { ...next.request, location: "delivery" } }),
      ),
    );
    assert.equal(NodeFS.readFileSync(file, "utf8"), "x>=101");
  }).pipe(Effect.provide(db)),
);
it.effect("does not grant writes to read-only inputs or allow an arbitrary command", () =>
  Effect.gen(function* () {
    const { p } = yield* setup({
      ...proposal,
      plan: { ...plan, files: ["shipping.js"], inputs: ["note.txt"] },
    });
    const before = yield* readMaterials(p.root, ["note.txt"]);
    assert.isTrue(
      yield* Effect.isFailure(
        applyChanges(
          p,
          before,
          { summary: "x", edits: [{ path: "note.txt", before: null, after: "x" }] },
          null,
        ),
      ),
    );
    for (const command of [
      ["bash", "shipping.js"],
      ["node", "unknown.js"],
      ["node", "shipping.js", "--extra"],
    ]) {
      assert.throws(() => validateChecks({ ...p, checks: [command] }));
    }
    assert.throws(() =>
      validateChecks({
        ...p,
        checks: [
          ["node", "shipping.js"],
          ["node", "shipping.js"],
        ],
      }),
    );
    validateChecks({ ...p, checks: [["node", "shipping.js"]] });
  }).pipe(Effect.provide(db)),
);
it.effect("stops two simultaneous writers on the same path before either is allowed to run", () =>
  Effect.gen(function* () {
    const { c, approve, snapshot, p } = yield* setup(proposal, {
      reply: "并行",
      invitations: [invite, { ...invite, name: "乙" }],
    });
    yield* c.command(approve());
    const s = yield* snapshot();
    assert.isFalse(NodeFS.existsSync(p.target));
    assert.lengthOf(
      s.executions.filter((x) => x.mode === "edit"),
      0,
    );
    assert.isTrue(s.executions.some((x) => x.reason?.includes("重复写入路径")));
  }).pipe(Effect.provide(db)),
);
it.effect("one person can do two distinct jobs without duplicated membership", () =>
  Effect.gen(function* () {
    const read = { ...invite, mode: "read" as const };
    const { first } = yield* setup({
      reply: "只读",
      invitations: [read, read, { ...read, question: "另一个问题" }],
    });
    assert.lengthOf(first.members, 2);
    assert.lengthOf(
      first.executions.filter((x) => x.mode === "read"),
      2,
    );
    assert.lengthOf(
      first.messages.filter((m) => m.body.includes("加入群聊")),
      1,
    );
  }).pipe(Effect.provide(db)),
);

it.effect(
  "a review reference without repeated instructions still dispatches only to the original reviewer",
  () =>
    Effect.gen(function* () {
      const { first, file, snapshot, send, prompts } = yield* setup(
        { reply: "核对", invitations: [{ ...invite, mode: "review", subject: "第四条" }] },
        { reply: "原结论", invitations: [] },
        { reply: "收到", invitations: [] },
        yield* parseDecision(
          '{"reply":"复核","invitations":[{"name":"甲","mode":"review","recheck":4}]}',
        ),
        { reply: "新结论", invitations: [] },
        { reply: "已核对", invitations: [] },
        { reply: "复核", invitations: [{ ...invite, name: "乙", mode: "review", recheck: 4 }] },
      );
      const prior = first.executions.find((x) => x.mode === "review")!;
      assert.equal(prior.result, 4);
      assert.include(prompts.at(-1)!, "recheck");
      assert.notInclude(prompts.at(-1)!, "planRef");
      NodeFS.writeFileSync(file, "x>=100");
      yield* send("我改好了");
      const next = (yield* snapshot()).executions.filter((x) => x.mode === "review");
      assert.lengthOf(next, 2);
      assert.equal(next[1]!.person, prior.person);
      assert.equal(next[1]!.capture?.previous, 4);
      assert.include(next[1]!.instruction, "第四条");
      assert.notEqual(next[1]!.revision, prior.revision);
      yield* send("再次核对");
      const after = yield* snapshot();
      assert.lengthOf(
        after.executions.filter((x) => x.mode === "review"),
        2,
      );
      assert.isTrue(after.executions.some((x) => x.reason?.includes("原评审")));
      assert.equal(NodeFS.readFileSync(file, "utf8"), "x>=100");
      assert.lengthOf(after.members, 2);
      assert.equal(after.checklist, null);
    }).pipe(Effect.provide(db)),
);

it.effect("applies a supervisor's one-item revision verbatim and rejects ambiguous excerpts", () =>
  Effect.gen(function* () {
    const prior = "甲 | 等待\n乙 | 等待\n丙 | $12";
    const { snapshot, send } = yield* setup(
      { reply: "已记录", invitations: [], checklist: { base: 0, text: prior, sources: [1] } },
      {
        reply: "已修改",
        invitations: [],
        checklist: { base: 1, before: "乙 | 等待", text: "乙 | 新结论 $&", sources: [1] },
      },
      {
        reply: "拒绝",
        invitations: [],
        checklist: { base: 2, before: " | ", text: "BAD", sources: [1] },
      },
    );
    yield* send("只更新乙");
    const expected = (yield* snapshot()).checklist!;
    assert.equal(expected.text, "甲 | 等待\n乙 | 新结论 $&\n丙 | $12");
    yield* send("更新");
    const s = yield* snapshot();
    assert.deepStrictEqual(s.checklist, expected);
    assert.isTrue(s.executions.some((x) => x.reason?.includes("唯一的清单原文")));
  }).pipe(Effect.provide(db)),
);

const retest = {
  ...invite,
  name: "乙",
  role: "测试",
  mode: "test",
  question: "在本版执行原测试",
  planRef: 2,
} as const;
const reuseCase = (...followups: Response[]) =>
  setup(
    { ...proposal, plan: { ...plan, files: ["shipping.js"], checks: [["node", "shipping.js"]] } },
    { reply: "修改", invitations: [invite] },
    {
      reply:
        '{"summary":"修改","edits":[{"path":"shipping.js","before":"x>100","after":"console.log(100>=100)"}]}',
      invitations: [],
    },
    { reply: "首次测试", invitations: [retest] },
    { reply: "首轮结果", invitations: [] },
    { reply: "收到", invitations: [] },
    ...followups,
  );
const again: Response = { reply: "复测", invitations: [retest] };

it.effect(
  "reruns the exact approved test on the same published version in a fresh session without editing",
  () =>
    Effect.gen(function* () {
      const { c, approve, snapshot, send, file, prompts } = yield* reuseCase(
        again,
        { reply: "第二次结果", invitations: [] },
        { reply: "收到", invitations: [] },
      );
      yield* c.command(approve());
      const before = yield* snapshot();
      assert.lengthOf(
        before.executions.filter((x) => x.mode === "test"),
        1,
      );
      yield* send("再测一次");
      const s = yield* snapshot();
      assert.include(prompts.at(-1)!, "不填 recheck");
      assert.include(prompts.at(-1)!, "本轮禁止 mode:edit");
      const tests = s.executions.filter((x) => x.mode === "test");
      assert.lengthOf(tests, 2);
      const [first, second] = tests;
      assert.equal(first!.revision, second!.revision);
      assert.notEqual(first!.capture!.location, second!.capture!.location);
      assert.deepEqual(
        second!.capture!.checks.map((c) => c.argv),
        [["node", "shipping.js"]],
      );
      assert.equal(s.plans[0]!.approval, before.plans[0]!.approval);
      assert.lengthOf(
        s.executions.filter((x) => x.mode === "edit"),
        1,
      );
      assert.equal(NodeFS.readFileSync(file, "utf8"), "x>100");
    }).pipe(Effect.provide(db)),
);
it.effect.each([
  "changed delivery",
  "changed baseline",
  "grant revoked then restored",
  "plan revoked",
])("does not execute an old test when %s", (reason) =>
  Effect.gen(function* () {
    const { c, p, approve, send, snapshot, file, prompts } = yield* reuseCase(again);
    yield* c.command(approve());
    const initial = yield* snapshot();
    assert.lengthOf(
      initial.executions.filter((x) => x.capture?.checks.length),
      1,
    );
    if (reason === "changed delivery")
      NodeFS.writeFileSync(NodePath.join(p.target, "shipping.js"), "console.log('other')");
    if (reason === "changed baseline") NodeFS.writeFileSync(file, "x>101");
    if (reason === "grant revoked then restored") {
      yield* c.command({ kind: "grant", enabled: false });
      yield* c.command({ kind: "grant", enabled: true });
    }
    if (reason === "plan revoked") yield* c.command({ ...approve(), kind: "revokePlan" });
    yield* send("再测一次");
    const s = yield* snapshot();
    if (reason === "plan revoked") assert.notInclude(prompts.at(-1)!, "不填 recheck");
    assert.lengthOf(
      s.executions.filter((x) => x.capture?.checks.length),
      1,
    );
    assert.lengthOf(
      s.executions.filter((x) => x.mode === "edit"),
      1,
    );
    assert.lengthOf(
      s.executions.filter((x) => x.mode === "test" && x.state === "ended"),
      1,
    );
  }).pipe(Effect.provide(db)),
);
