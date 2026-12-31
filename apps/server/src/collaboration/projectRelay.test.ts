import { briefAttachmentPrompt } from "./briefAttachments.ts";
import { attachmentRelativePath, createAttachmentId } from "../attachmentStore.ts";
import { assert, it } from "@effect/vitest";
import { CommandId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { CollaborationError, supervisorId } from "@t3tools/contracts/collaboration";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { createModelSelection } from "@t3tools/shared/model";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import { makeMcpTestBaseLayer } from "../../testkit/McpToolkitSupport.ts";
import { ServerConfig } from "../config.ts";
import { GitWorkflowService } from "../git/GitWorkflowService.ts";
import { roomWorkspaceFor } from "./roomWorkspace.ts";
import { queuedControls, type Controls } from "./controls.ts";
import { ManagedProjectFolders } from "../project/ManagedProjectFolders.ts";
import { ProjectService } from "../project/ProjectService.ts";
import { makeCompany, type Company } from "./company.ts";
import { readCollaborationUsage } from "./usage.ts";
import { searchRoomMessages } from "./roomSearch.ts";
import { gitAt } from "./files.ts";
import { parseDecision, type Ask } from "./nativeThreads.ts";

const fixtures = makeMcpTestBaseLayer({ prefix: "chorus-relay-" });
const projectId = ProjectId.make("distribution-local");
const origin = "9ed57e9e-89c5-41fa-854e-fec9078013ca";
const other = "ba77253b-cbe0-491a-af06-46825d5e3b45";
let serial = 0;
const requestId = () => "9b7c5fdf-3df2-43a2-992c-" + String(++serial).padStart(12, "0");
const request = (room: string, text: string, quote?: number) => ({
  kind: "send" as const,
  room,
  text,
  to: supervisorId,
  requestId: requestId(),
  ...(quote === undefined ? {} : { quote }),
});
const idle = (c: Company["Service"], room: string) =>
  c.subscribe(room).pipe(
    Stream.filter((s) => s.active.length === 0),
    Stream.runHead,
    Effect.flatMap(Effect.fromOption),
  );
const route = (room?: string, title = "免运费规则") =>
  parseDecision(
    JSON.stringify({
      reply: "已安排项目处理",
      invitations: [],
      projectRoute: { projectId, room, title },
    }),
  );
const reply = (text: string) => Effect.succeed({ reply: text, invitations: [] });
const setup = Effect.fn("ProjectRelay.setup")(function* (ask: Ask, controls?: Controls) {
  const scratch = yield* ManagedProjectFolders;
  const projects = yield* ProjectService;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const config = yield* ServerConfig;
  const { projectId: scratchId } = yield* scratch.ensureScratchProject;
  const root = path.join(yield* fs.realPath(config.baseDir), "distribution");
  yield* fs.makeDirectory(root);
  const git = (...args: string[]) => Effect.promise(() => gitAt(root, args));
  yield* git("init", "-q");
  const file = path.join(root, "shipping.js");
  yield* fs.writeFileString(file, "x>100");
  yield* git("add", "shipping.js");
  yield* git(
    "-c",
    "user.email=qa@example.invalid",
    "-c",
    "user.name=QA",
    "commit",
    "-qm",
    "sample",
  );
  yield* projects.create({
    commandId: CommandId.make("create-distribution"),
    projectId,
    title: "distribution",
    workspaceRoot: root,
    createWorkspaceRootIfMissing: false,
  });
  const open = makeCompany(
    ask,
    null,
    config.stateDir,
    controls,
    undefined,
    undefined,
    roomWorkspaceFor(
      yield* GitWorkflowService,
      () => Effect.void,
      () => Effect.void,
    ),
    scratch,
  );
  const c = yield* open;
  for (const room of [origin, other])
    yield* c.command({ kind: "create", room, projectId: scratchId, global: true });
  return { c, open, root, file, fs, path };
});

it.live(
  "forwards explicit single-project requests and immediate continuations without a global run",
  () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      const { c, open } = yield* setup((_prompt, _model, id) => {
        calls.push(id === projectId ? "project" : "global");
        return reply("已答复");
      });
      const prompt = "请在 distribution 项目做一次只读核对。";
      const follow = "请在刚才的会话继续，核对上次的结果。";
      yield* c.command(request(other, prompt));
      yield* idle(c, other);
      assert.deepEqual(calls, ["global"]);
      yield* c.command({ kind: "grant", enabled: true });
      const first = request(origin, prompt);
      yield* c.command(first);
      const a = yield* idle(c, origin);
      assert.deepEqual(calls, ["global", "project"]);
      const dest = a.relays?.find((l) => l.kind === "routed")?.room;
      if (!dest) return assert.fail("no route");
      assert.isEmpty(a.executions);
      yield* c.command(first);
      yield* idle(c, origin);
      const restarted = yield* open;
      yield* restarted.command(request(origin, follow));
      const b = yield* idle(restarted, origin);
      assert.deepEqual(calls, ["global", "project", "project"]);
      assert.isEmpty(b.executions);
      assert.deepEqual(
        b.relays?.map((l) => l.room),
        [dest, dest, dest, dest],
      );
      assert.deepEqual(
        (yield* idle(restarted, dest)).messages
          .filter((m) => m.author === "user")
          .map((m) => m.body),
        [prompt, follow],
      );
      yield* restarted.command(request(origin, "早上好"));
      yield* idle(restarted, origin);
      yield* restarted.command(request(origin, follow));
      yield* idle(restarted, origin);
      assert.deepEqual(calls.slice(3), ["global", "global"]);
      yield* restarted.command({ kind: "grant", enabled: false });
      yield* restarted.command(request(origin, prompt));
      yield* idle(restarted, origin);
      assert.equal(calls.at(-1), "global");
    }).pipe(Effect.provide(fixtures)),
);

it.live(
  "routes a global request, mirrors the actual project plan and approves only that version in its origin",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const person = { name: "小禾", role: "后端", soul: "仅处理运费规则", files: ["shipping.js"] };
      const report = "核对完成，100 元未命中";
      const summary = "开发完成，边界已包含 100";
      let stage = 0;
      let seenProjectFiles = false;
      let seenReport = false;
      let destination = "";
      const { c, open, root, file, fs, path } = yield* setup((prompt, _model, id, _files, ctx) => {
        if (ctx.room === origin) return route(destination || undefined);
        assert.equal(id, projectId);
        destination = ctx.room;
        switch (++stage) {
          case 1:
            return Effect.succeed({
              reply: "请核对",
              invitations: [{ ...person, question: "检查边界", access: "selected" }],
            });
          case 2:
            seenProjectFiles = prompt.includes("x>100") && !ctx.manager;
            return reply(report);
          case 3:
            seenReport = prompt.includes(report) && ctx.manager;
            return Effect.gen(function* () {
              const sources = yield* sql<{
                seq: number;
              }>`SELECT seq FROM collaboration_messages WHERE room=${ctx.room} AND (author='user' OR name=${person.name}) ORDER BY seq`.pipe(
                Effect.orDie,
              );
              return {
                reply: "确认后再修改",
                invitations: [],
                plan: {
                  title: "免运费规则",
                  body: "金额大于或等于 100 时免运费",
                  acceptance: "恰好 100 应免运费",
                  files: person.files,
                  sources: sources.map((s) => s.seq),
                },
              };
            });
          case 4:
            return Effect.succeed({
              reply: "请实施",
              invitations: [{ ...person, question: "按已确认版本实施", mode: "edit" }],
            });
          case 5:
            return reply(
              JSON.stringify({
                summary: "已修改判断",
                edits: [{ path: person.files[0], before: ">100", after: ">=100" }],
              }),
            );
          case 6:
            return reply(summary);
          default:
            return Effect.succeed({
              reply: "",
              invitations: [],
              checklist: { base: 0, text: "复测已补充", sources: [] },
            });
        }
      });
      yield* c.command({ kind: "grant", enabled: true });
      const initial = request(origin, "请处理 distribution 的禅道 #1484，先给我免运费方案");
      yield* c.command(initial);
      yield* c.command(initial);
      const proposed = yield* idle(c, origin);
      assert.include(proposed.rooms.find((r) => r.id === origin)?.title ?? "", "#1484");
      const routed = proposed.relays?.find((r) => r.kind === "routed");
      assert.equal(routed?.assigned, 1);
      assert.equal(routed?.reported, 1);
      const mirror = proposed.relays?.find((r) => r.plan);
      assert.equal(mirror?.reported, 0);
      assert.isDefined(mirror?.plan);
      const p = mirror!.plan!;
      assert.isTrue(
        yield* Effect.isFailure(
          c.command({ kind: "linkRoom", room: origin, targetRoom: destination, link: false }),
        ),
      );
      const project = yield* idle(c, destination);
      assert.equal(destination, p.room);
      assert.equal(mirror!.target, p.seq);
      assert.equal(p.root, root);
      assert.deepEqual(project.plans[0], p);
      assert.equal(project.rooms.find((r) => r.id === origin)?.lastAlert, "approval");
      assert.isNull(project.rooms.find((r) => r.id === destination)?.lastAlert);
      for (const id of [origin, destination]) {
        assert.equal(project.rooms.find((r) => r.id === id)?.pending, 1);
        for (const action of ["archive", "delete"] as const) {
          const blocked = yield* c
            .command({ kind: "organize", action, rooms: [other, id] })
            .pipe(Effect.flip);
          assert.include(blocked.message, "待确认");
        }
      }
      assert.deepEqual(
        project.rooms.flatMap((r) => r.approvals ?? []),
        [{ seq: p.seq, title: p.title, mirror: mirror!.seq }],
      );
      assert.equal(p.sources.length, 2);
      assert.isTrue(seenProjectFiles && seenReport);
      assert.isTrue(project.messages.some((m) => m.body.includes(report)));
      assert.isFalse(proposed.messages.some((m) => m.body.includes(report)));
      assert.isFalse(yield* fs.exists(p.target));
      assert.equal(stage, 3);
      const approval = {
        kind: "approve",
        seq: p.seq,
        digest: p.digest,
        room: origin,
        requestId: requestId(),
      } as const;
      for (const bad of [{ room: other }, { digest: "forged" }]) {
        assert.isTrue(yield* Effect.isFailure(c.command({ ...approval, ...bad })));
      }
      assert.isNull((yield* idle(c, destination)).plans[0]!.approval);
      const branchId = requestId();
      yield* c.command({ kind: "forkRoom", room: origin, seq: mirror!.seq, id: branchId });
      const fork = yield* idle(c, branchId);
      const copied = fork.rooms.find((r) => r.id === branchId)!;
      assert.isTrue(copied.global);
      assert.notEqual(
        copied.worktreePath,
        proposed.rooms.find((r) => r.id === origin)?.worktreePath,
      );
      assert.isEmpty(fork.relays ?? []);
      assert.isEmpty(fork.plans);
      assert.equal(copied.pending, 0);
      assert.isNull(copied.lastAlert);
      assert.isTrue(yield* Effect.isFailure(c.command({ ...approval, room: branchId })));
      assert.equal(stage, 3);
      const restored = yield* open;
      yield* restored.command(approval);
      yield* restored.command(approval);
      const delivered = yield* idle(restored, origin);
      const final = delivered.messages.find((m) => m.body.includes(summary));
      assert.isDefined(final);
      assert.isOk(delivered.relays?.find((r) => r.plan?.seq === p.seq)?.plan?.approval);
      assert.isEmpty(delivered.rooms.flatMap((r) => r.approvals ?? []));
      assert.deepEqual(
        delivered.rooms.filter((r) => r.lastAlert === "reply").map((r) => r.id),
        [origin],
      );
      assert.equal(stage, 6);
      assert.equal(yield* fs.readFileString(file), "x>100");
      assert.equal(yield* fs.readFileString(path.join(p.target, "shipping.js")), "x>=100");
      yield* restored.command(request(origin, "补充一下复测结果", final!.seq));
      const followup = yield* idle(restored, origin);
      assert.lengthOf(
        followup.rooms.filter((r) => !r.global),
        1,
      );
      assert.equal((yield* idle(restored, destination)).checklist?.text, "复测已补充");
      assert.include(followup.messages.at(-1)!.body, "复测已补充");
      assert.isNull(followup.checklist);
      assert.isEmpty((yield* idle(restored, other)).messages);
      yield* restored.command({ ...approval, kind: "revokePlan", requestId: requestId() });
      assert.isOk((yield* idle(restored, destination)).plans[0]!.revoked);
    }).pipe(Effect.provide(fixtures)),
);

it.live("keeps concurrent requests for the same project in separate origins", () =>
  Effect.gen(function* () {
    const { c } = yield* setup((prompt, _model, id) =>
      id !== projectId ? route() : reply(prompt.includes("北区") ? "北区回报" : "南区回报"),
    );
    yield* c.command({ kind: "grant", enabled: true });
    yield* Effect.all(
      [
        c.command(request(origin, "请在 distribution 核对北区运费")),
        c.command(request(other, "请在 distribution 核对南区运费")),
      ],
      { concurrency: "unbounded" },
    );
    const a = yield* idle(c, origin);
    const b = yield* idle(c, other);
    const rooms = a.rooms.filter((r) => !r.global);
    assert.lengthOf(rooms, 2);
    assert.isTrue(a.messages.some((m) => m.body.includes("北区回报")));
    assert.isTrue(b.messages.some((m) => m.body.includes("南区回报")));
    assert.isFalse(a.messages.some((m) => m.body.includes("南区回报")));
    assert.isFalse(b.messages.some((m) => m.body.includes("北区回报")));
    assert.notEqual(a.relays?.[0]?.room, b.relays?.[0]?.room);
  }).pipe(Effect.provide(fixtures)),
);

it.live("relays a failed project run once without retrying the work on reconnect", () =>
  Effect.gen(function* () {
    let attempts = 0;
    const { c, open } = yield* setup((_prompt, _model, id) => {
      if (id !== projectId) return route();
      attempts++;
      return Effect.fail(new CollaborationError({ message: "项目服务不可用" }));
    });
    yield* c.command({ kind: "grant", enabled: true });
    const first = request(origin, "请在 distribution 排查超时");
    yield* c.command(first);
    const state = yield* idle(c, origin);
    assert.equal(attempts, 1);
    assert.lengthOf(state.relays?.filter((r) => r.kind === "error") ?? [], 1);
    assert.deepEqual(
      state.rooms.filter((r) => r.lastAlert === "error").map((r) => r.id),
      [origin],
    );
    const restarted = yield* open;
    yield* restarted.command(first);
    const after = yield* idle(restarted, origin);
    assert.deepEqual(after.messages, state.messages);
    assert.equal(attempts, 1);
  }).pipe(Effect.provide(fixtures)),
);

it.live("skips archived projects even when the assistant returns their ID", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const { c } = yield* setup(() => route());
    yield* c.command({ kind: "grant", enabled: true });
    yield* sql`UPDATE projection_projects SET archived_at='2026-12-27T08:12:00Z' WHERE project_id=${projectId}`;
    yield* c.command(request(origin, "请在 distribution 查看退款"));
    const after = yield* idle(c, origin);
    assert.isEmpty(after.rooms.filter((r) => !r.global));
    assert.isEmpty(after.relays ?? []);
  }).pipe(Effect.provide(fixtures)),
);

it.live("recovers a lost failure notice once, without running the failed work again", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    let attempts = 0;
    const { c, open } = yield* setup((_prompt, _model, id) => {
      if (id !== projectId) return route();
      attempts++;
      return reply("收到");
    });
    yield* c.command({ kind: "grant", enabled: true });
    yield* c.command(request(origin, "请在 distribution 排查超时"));
    const state = yield* idle(c, origin);
    const room = state.relays?.find((r) => r.kind === "routed")?.room;
    if (!room) return assert.fail("Missing project room");
    // 模拟派工失败已落库、失败回报尚未提交时退出。
    yield* sql`UPDATE collaboration_executions SET state='error',reason='项目服务中断',result=NULL
      WHERE id IN (SELECT consumed FROM collaboration_wakes WHERE room=${room})`;
    for (let i = 0; i < 2; i++) {
      const restored = yield* open;
      yield* restored.recover;
      const after = yield* idle(restored, origin);
      assert.lengthOf(after.relays?.filter((r) => r.kind === "error") ?? [], 1);
      assert.equal(after.messages.at(-1)?.body, "项目服务中断");
      assert.equal(attempts, 1);
    }
  }).pipe(Effect.provide(fixtures)),
);

it.live("does not start work without a grant or with a grant revoked during the global turn", () =>
  Effect.gen(function* () {
    const requested = yield* Deferred.make<void>();
    const proceed = yield* Deferred.make<void>();
    let delay = false;
    const { c } = yield* setup((_prompt, _model, id) => {
      if (id === projectId) return reply("意外收到项目内容");
      if (!delay) return route();
      return Deferred.succeed(requested, undefined).pipe(
        Effect.andThen(Deferred.await(proceed)),
        Effect.andThen(route()),
      );
    });
    const check = Effect.gen(function* () {
      const state = yield* idle(c, origin);
      assert.isEmpty(state.rooms.filter((r) => !r.global));
      assert.isEmpty(state.relays ?? []);
      assert.include(state.messages.at(-1)!.body, "授权");
    });
    yield* c.command(request(origin, "在 distribution 处理需求"));
    yield* check;
    yield* c.command({ kind: "grant", enabled: true });
    delay = true;
    yield* c.command(request(origin, "在 distribution 处理需求"));
    yield* Deferred.await(requested);
    yield* c.command({ kind: "grant", enabled: false });
    yield* Deferred.succeed(proceed, undefined);
    yield* check;
  }).pipe(Effect.provide(fixtures)),
);
it.live(
  "keeps private history in the global chat, follows a quoted result across same-project topics and rejects misrouting",
  () =>
    Effect.gen(function* () {
      const turns: { room: string; model: string; prompt: string }[] = [];
      const global = [
        reply("仅留在本对话"),
        route(undefined, "运费 #1484"),
        route(undefined, "退款 #1485"),
      ];
      let destination = "";
      const { c } = yield* setup((prompt, model, id, _files, ctx) => {
        if (id !== projectId) return global.shift() ?? route(destination);
        turns.push({ room: ctx.room, model: model.model, prompt });
        return reply("核对完毕");
      });
      yield* c.command({ kind: "grant", enabled: true });
      const send = (text: string, quote?: number) =>
        c.command(request(origin, text, quote)).pipe(Effect.andThen(idle(c, origin)));
      const switchModel = (model: string) =>
        c.command({
          kind: "model",
          room: origin,
          model: createModelSelection(ProviderInstanceId.make("codex"), model),
        });
      yield* send("这是全局私密记录");
      yield* switchModel("first-model");
      const first = yield* send("请在 distribution 核对运费 #1484");
      const quoted = first.relays?.find((r) => r.kind === "reply");
      if (!quoted) return assert.fail("Missing project report");
      yield* switchModel("second-model");
      yield* send("请在 distribution 另开会话核对退款 #1485");
      assert.lengthOf(turns, 2);
      assert.notEqual(turns[0]!.room, turns[1]!.room);
      destination = turns[1]!.room;
      yield* send("补充一次核对", quoted.seq);
      assert.lengthOf(turns, 2);
      destination = quoted.room;
      const last = yield* send("重新核对", quoted.seq);
      assert.lengthOf(
        last.rooms.filter((r) => !r.global),
        2,
      );
      assert.deepEqual(
        turns.map((t) => t.model),
        ["first-model", "second-model", "first-model"],
      );
      assert.equal(turns[2]!.room, quoted.room);
      const line = first.messages.find((m) => m.seq === quoted.seq)!;
      assert.include(turns[2]!.prompt, `引用 ${line.name}：${line.body}\n重新核对`);
      assert.isFalse(turns.some((t) => t.prompt.includes("全局私密记录")));
      assert.isFalse(turns[2]!.prompt.includes("退款 #1485"));
      const project = yield* idle(c, quoted.room);
      assert.equal(project.messages.at(-2)!.quote, quoted.target);
    }).pipe(Effect.provide(fixtures)),
);

it.live("finds literal text across archived history, pages without repeats and omits trash", () =>
  Effect.gen(function* () {
    const { c } = yield* setup(() =>
      parseDecision(JSON.stringify({ reply: "ok", invitations: [] })),
    );
    const sql = yield* SqlClient.SqlClient;
    const query = "运费%_a";
    for (let i = 0; i < 45; i++) {
      yield* sql`INSERT INTO collaboration_messages(room,author,name,body,at) VALUES(${origin},'user','我',${"x".repeat(300) + "运费%_A" + i},datetime('now'))`;
    }
    yield* sql`INSERT INTO collaboration_messages(room,author,name,body,at) VALUES(${other},'user','我','运费xyzA',datetime('now'))`;
    yield* c.command({ kind: "organize", rooms: [origin], action: "archive" });
    const first = yield* searchRoomMessages({ query });
    assert.lengthOf(first, 41);
    assert.include(first[0]!.excerpt, "运费%_A44");
    assert.isBelow(first[0]!.excerpt.length, 100);
    const next = yield* searchRoomMessages({ query, before: first[39]!.seq });
    assert.lengthOf(next, 5);
    assert.equal(first[40]!.seq, next[0]!.seq);
    yield* c.command({ kind: "organize", rooms: [origin], action: "delete" });
    assert.deepEqual(yield* searchRoomMessages({ query }), []);
    yield* c.command({ kind: "organize", rooms: [origin], action: "restore" });
    assert.lengthOf(yield* searchRoomMessages({ query }), 41);
  }).pipe(Effect.provide(fixtures)),
);

it.live(
  "resurfaces archived origins on a report but suspends relay links while a room is in trash",
  () =>
    Effect.gen(function* () {
      let count = 0;
      const { c } = yield* setup((_prompt, _model, id) =>
        id !== projectId ? route() : reply("项目汇报 " + ++count),
      );
      yield* c.command({ kind: "grant", enabled: true });
      yield* c.command(request(origin, "请在 distribution 核对运费"));
      const first = yield* idle(c, origin);
      const destination = first.relays?.find((r) => r.kind === "routed")?.room;
      if (!destination) return assert.fail("Missing project room");
      const current = yield* readCollaborationUsage({ room: origin, scope: "current" });
      const linked = yield* readCollaborationUsage({ room: origin, scope: "linked" });
      assert.lengthOf(current.entries, 1);
      assert.isTrue(current.entries[0]!.global);
      assert.lengthOf(linked.entries, 2);
      assert.equal(linked.entries[0]!.room, destination);
      assert.equal(linked.entries[0]!.projectId, projectId);
      assert.deepEqual(linked.entries[0]!.receipts, []);
      assert.notProperty(linked.entries[0]!, "instruction");
      assert.isNull(linked.next);
      const sql = yield* SqlClient.SqlClient;
      const [last] = yield* sql<{ id: number }>`SELECT max(rowid) id FROM collaboration_executions`;
      assert.deepEqual(
        yield* readCollaborationUsage({ room: origin, scope: "all", before: last!.id }),
        current,
      );
      const act = (action: "archive" | "delete" | "restore", id = origin) =>
        c.command({ kind: "organize", rooms: [id], action });
      const follow = () =>
        c.command(request(destination, "请继续核对")).pipe(Effect.andThen(idle(c, origin)));
      yield* act("archive");
      const next = yield* follow();
      assert.equal(next.messages.at(-1)?.body, "项目汇报 2");
      assert.isFalse(next.rooms.find((r) => r.id === origin)?.archived);
      yield* act("delete");
      const hidden = yield* follow();
      assert.isEmpty(hidden.messages);
      assert.isNull(hidden.rooms.find((r) => r.id === destination)?.origin);
      assert.isEmpty((yield* idle(c, destination)).relays ?? []);
      yield* act("restore");
      assert.deepEqual((yield* idle(c, origin)).messages, next.messages);
      const resumed = yield* follow();
      assert.equal(resumed.messages.at(-1)?.body, "项目汇报 4");
      yield* act("delete", destination);
      assert.isEmpty((yield* idle(c, origin)).relays ?? []);
      assert.isTrue(yield* Effect.isFailure(c.command(request(destination, "请继续"))));
      yield* act("restore", destination);
      assert.deepEqual((yield* idle(c, origin)).relays, resumed.relays);
      yield* act("delete", destination);
      yield* c.command({ kind: "organize", action: "purge", rooms: [destination] });
      const remaining = yield* idle(c, origin);
      assert.isEmpty(remaining.relays ?? []);
      assert.isFalse(remaining.rooms.some((r) => r.id === destination));
      assert.deepEqual(
        remaining.messages.map((m) => m.body),
        resumed.messages.map((m) => m.body),
      );
      assert.isEmpty(yield* sql`PRAGMA foreign_key_check`);
    }).pipe(Effect.provide(fixtures)),
);

it.live(
  "commits all routes together and keeps each project's request and both replies in the right rooms",
  () =>
    Effect.gen(function* () {
      const beta = ProjectId.make("ops-beta");
      const texts = ["distribution 只读核对运费", "ops-beta 请核对库存"];
      let bad = true;
      const { c, root } = yield* setup((prompt, _model, id, _files, ctx) => {
        if (ctx.room === origin)
          return parseDecision(
            JSON.stringify({
              reply: "分别核对",
              invitations: [],
              projectRoutes: [
                { projectId, title: "检查运费", request: texts[0] },
                { projectId: bad ? "missing" : beta, title: "检查库存", request: texts[1] },
              ],
            }),
          );
        const shipping = id === projectId;
        assert.isTrue(prompt.includes(texts[shipping ? 0 : 1]!));
        assert.isFalse(prompt.includes(texts[shipping ? 1 : 0]!));
        return reply(shipping ? "运费已核对" : "库存已核对");
      });
      const ps = yield* ProjectService;
      yield* ps.create({
        commandId: CommandId.make("create-beta"),
        projectId: beta,
        title: "ops-beta",
        workspaceRoot: root + "-beta",
        createWorkspaceRootIfMissing: true,
      });
      yield* c.command({ kind: "grant", enabled: true });
      yield* c.command(request(origin, texts.join("，")));
      assert.isEmpty((yield* idle(c, origin)).rooms.filter((r) => !r.global));
      bad = false;
      const send = request(origin, texts.join("，"));
      yield* c.command(send);
      yield* c.command(send);
      const pending = yield* idle(c, origin);
      const targets = pending.rooms.filter((r) => !r.global);
      assert.lengthOf(targets, 2, pending.messages.at(-1)?.body);
      for (const r of targets) {
        const s = yield* idle(c, r.id);
        assert.equal(s.messages[0]?.body, texts[r.projectId === projectId ? 0 : 1]);
      }
      const done = yield* idle(c, origin);
      assert.lengthOf(done.relays?.filter((l) => l.kind === "routed") ?? [], 2);
      assert.lengthOf(done.relays?.filter((l) => l.kind === "reply") ?? [], 2);
      const shared = done.messages.findLast((m) => m.author === "user")!.seq;
      yield* c.command(request(origin, "接着核对", shared));
      const ambiguous = yield* idle(c, origin);
      assert.include(ambiguous.messages.at(-1)?.body ?? "", "引用具体的项目回报");
      assert.deepEqual(ambiguous.relays, done.relays);
      assert.isTrue(
        yield* Effect.isFailure(
          c.command({ ...request(origin, "继续", shared), targetRoom: targets[0]!.id }),
        ),
      );
      const wrong = done.relays!.find((l) => l.kind === "reply" && l.room !== targets[0]!.id)!;
      assert.isTrue(
        yield* Effect.isFailure(
          c.command({ ...request(origin, "继续", wrong.seq), targetRoom: targets[0]!.id }),
        ),
      );
      assert.isEmpty((yield* idle(c, other)).messages);
    }).pipe(Effect.provide(fixtures)),
);

it.live("only accepts original file bytes from a verified relay in the active link", () =>
  Effect.gen(function* () {
    const { c, fs, root, path } = yield* setup((_prompt, _model, id) =>
      id === projectId ? reply("ok") : route(),
    );
    const sql = yield* SqlClient.SqlClient;
    const file = {
      id: createAttachmentId(origin, "txt")!,
      type: "file" as const,
      name: "验证.txt",
      sizeBytes: 5,
      mimeType: "text/plain",
    };
    const location = path.join(root, attachmentRelativePath(file)!);
    yield* fs.makeDirectory(path.dirname(location), { recursive: true });
    yield* fs.writeFileString(location, "34567");
    yield* c.command({ kind: "grant", enabled: true });
    yield* c.command({ ...request(origin, "distribution 核对附件"), files: [file] });
    const project = (yield* idle(c, origin)).rooms.find((r) => !r.global)!;
    yield* idle(c, project.id);
    const read = (target: string, attachment = file) =>
      briefAttachmentPrompt(root, target, [attachment], "核对", sql);
    assert.include(yield* read(project.id), "34567");
    assert.isTrue(yield* Effect.isFailure(read(other)));
    assert.isTrue(yield* Effect.isFailure(read(project.id, { ...file, name: "其他.txt" })));
    yield* sql`UPDATE collaboration_rooms SET linked_after=(SELECT max(seq) FROM collaboration_messages) WHERE id=${project.id}`;
    assert.isTrue(yield* Effect.isFailure(read(project.id)));
  }).pipe(Effect.provide(fixtures)),
);

it.live(
  "links only idle rooms of the same assistant and never carries old replies across links",
  () =>
    Effect.gen(function* () {
      const targetRoom = requestId();
      const calls: string[] = [];
      const { c } = yield* setup((_text, _model, _project, _files, ctx) => {
        calls.push(ctx.room);
        return reply("项目回报 " + calls.length);
      });
      const link = { kind: "linkRoom", room: origin, targetRoom, link: true } as const;
      const unlink = { ...link, link: false };
      yield* c.command({ kind: "create", room: targetRoom, projectId });
      yield* c.command(request(targetRoom, "关联前的对话"));
      yield* idle(c, targetRoom);
      assert.isTrue(yield* Effect.isFailure(c.command(link)));
      yield* c.command({ kind: "grant", enabled: true });
      assert.isTrue(yield* Effect.isFailure(c.command({ ...link, targetRoom: other })));
      const foreignRoom = requestId();
      const former = requestId();
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO collaboration_profiles(id,name,role,soul,model,lead,enabled)
        SELECT ${former},'旧助理',role,soul,model,1,1 FROM collaboration_profiles WHERE id=${supervisorId}`;
      const foreign = { kind: "create", room: foreignRoom, manager: former, projectId } as const;
      assert.isTrue(yield* Effect.isFailure(c.command({ ...foreign, origin })));
      yield* sql`INSERT INTO collaboration_rooms(id,project_id,title,manager)
        VALUES(${foreignRoom},${projectId},'旧会话',${former})`;
      yield* sql`INSERT INTO collaboration_members(room,person) VALUES(${foreignRoom},${former})`;
      assert.isTrue(yield* Effect.isFailure(c.command({ ...link, targetRoom: foreignRoom })));
      yield* c.command(link);
      assert.isTrue(yield* Effect.isFailure(c.command({ ...link, room: other })));
      assert.isTrue(
        yield* Effect.isFailure(c.command({ ...request(other, "错误的来源"), targetRoom })),
      );
      const before = yield* idle(c, origin);
      assert.lengthOf(before.messages, 0);
      assert.equal(before.rooms.find((r) => r.id === targetRoom)?.origin, origin);
      const direct = { ...request(origin, "看一下边界"), targetRoom, targetWorkspaceVersion: 0 };
      yield* c.command(direct);
      yield* c.command(direct);
      const first = yield* idle(c, origin);
      assert.deepEqual(calls, [targetRoom, targetRoom]);
      assert.equal(first.messages[0]?.targetRoom, targetRoom);
      assert.equal(first.messages[0]?.recipient, supervisorId);
      assert.equal(first.messages.at(-1)?.body, "项目回报 2");
      const receipt = first.messages.at(-1)!.seq;
      const edit = {
        kind: "editMessage",
        room: origin,
        seq: first.messages[0]!.seq,
        text: "只看免运费",
        revision: 0,
      } as const;
      assert.isTrue(yield* Effect.isFailure(c.command(edit, "different-owner")));
      yield* c.command(edit);
      assert.equal((yield* idle(c, origin)).messages[0]?.edits?.[0]?.text, edit.text);
      assert.equal((yield* idle(c, targetRoom)).messages.at(-2)?.body, direct.text);
      yield* c.command({ ...request(origin, "继续", receipt), targetRoom });
      const project = yield* idle(c, targetRoom);
      assert.equal(project.messages.at(-2)?.quote, project.messages.at(-3)?.seq);
      yield* c.command({ kind: "grant", enabled: false });
      assert.isTrue(
        yield* Effect.isFailure(c.command({ ...request(origin, "授权已关闭"), targetRoom })),
      );
      yield* c.command(unlink);
      const old = yield* idle(c, origin);
      assert.isEmpty(old.relays);
      yield* c.command({ kind: "grant", enabled: true });
      yield* c.command({ ...link, room: other });
      const second = yield* idle(c, other);
      assert.isEmpty(second.relays);
      assert.isEmpty(second.messages);
      yield* c.command({ ...request(other, "新的问题"), targetRoom });
      assert.lengthOf((yield* idle(c, other)).relays!, 2);
      assert.deepEqual((yield* idle(c, origin)).messages, old.messages);
      yield* c.command({ ...unlink, room: other });
      yield* c.command(link);
      assert.isTrue(
        yield* Effect.isFailure(c.command({ ...request(origin, "过期引用", receipt), targetRoom })),
      );
      assert.isEmpty((yield* idle(c, origin)).relays);
      yield* c.command({ kind: "organize", rooms: [targetRoom], action: "archive" });
      yield* c.command(unlink);
      assert.isTrue(yield* Effect.isFailure(c.command(link)));
    }).pipe(Effect.provide(fixtures)),
);

it.live(
  "creates the selected worktree in the linked project without changing the origin or another room",
  () =>
    Effect.gen(function* () {
      const targetRoom = requestId();
      const sibling = requestId();
      const { c, root } = yield* setup(() => reply("核实完成"));
      const create = { kind: "create", room: targetRoom, projectId, origin } as const;
      assert.isTrue(yield* Effect.isFailure(c.command(create)));
      yield* c.command({ kind: "grant", enabled: true });
      yield* c.command(create);
      yield* c.command({ ...create, room: sibling });
      const before = yield* idle(c, origin);
      const baseBranch = (yield* Effect.promise(() =>
        gitAt(root, ["branch", "--show-current"]),
      )).trim();
      const direct = {
        ...request(origin, "核对运费"),
        targetRoom,
        workspaceVersion: 0,
        targetWorkspaceVersion: 0,
        prepareWorktree: { baseBranch, startFromOrigin: false },
      };
      assert.isTrue(yield* Effect.isFailure(c.command({ ...direct, targetWorkspaceVersion: 9 })));
      assert.isTrue(yield* Effect.isFailure(c.command({ ...direct, room: other })));
      yield* c.command(direct);
      const project = yield* idle(c, targetRoom);
      const target = project.rooms.find((r) => r.id === targetRoom)!;
      assert.equal(target.workspaceVersion, 1);
      assert.ok(target.worktreePath && target.worktreePath !== root);
      assert.equal(target.title, direct.text);
      assert.equal(project.executions[0]?.workspace, target.worktreePath);
      assert.equal(project.rooms.find((r) => r.id === sibling)?.worktreePath, null);
      assert.equal(
        project.rooms.find((r) => r.id === origin)?.worktreePath,
        before.rooms.find((r) => r.id === origin)?.worktreePath,
      );
      assert.isTrue(
        yield* Effect.isFailure(
          c.command({ ...request(origin, "旧版"), targetRoom, targetWorkspaceVersion: 0 }),
        ),
      );
      yield* c.command({ ...request(origin, "继续"), targetRoom, targetWorkspaceVersion: 1 });
      const after = yield* idle(c, targetRoom);
      assert.equal(after.executions[1]?.workspace, target.worktreePath);
    }).pipe(Effect.provide(fixtures)),
);

it.live(
  "routes supplements and stops through the original execution only for its authorized global room",
  () =>
    Effect.gen(function* () {
      const targetRoom = requestId();
      const began = yield* Deferred.make<string>();
      const resume = yield* Deferred.make<void>();
      const second = yield* Deferred.make<string>();
      const interrupt = yield* Deferred.make<void>();
      const events: string[] = [];
      const prompts: string[] = [];
      const { c } = yield* setup(
        (prompt, model, _project, _files, ctx) =>
          Effect.gen(function* () {
            if (ctx.manager)
              return prompts.length === 0
                ? {
                    reply: "请核实",
                    invitations: [
                      { name: "分析员", role: "分析", soul: "核对规则", question: "核对边界" },
                    ],
                  }
                : { reply: "核实完成", invitations: [] };
            prompts.push(prompt);
            yield* ctx.started("worker", "run-" + prompts.length, model).pipe(Effect.orDie);
            if (prompts.length === 1) {
              yield* Deferred.succeed(began, ctx.execution);
              yield* Deferred.await(resume);
            } else {
              yield* Deferred.succeed(second, ctx.execution);
              yield* Deferred.await(interrupt);
              return yield* new CollaborationError({
                interrupted: true,
                message: "用户停止了运行",
              });
            }
            return { reply: "完成", invitations: [] };
          }),
        {
          ...queuedControls,
          deliver: (i) => {
            events.push(i.target.id + " " + i.action);
            return i.action === "stop"
              ? Effect.succeed({ state: "sent" as const, reason: null })
              : queuedControls.deliver(i);
          },
        },
      );
      yield* c.command({ kind: "grant", enabled: true });
      yield* c.command({ kind: "create", room: targetRoom, projectId, origin });
      yield* c.command({ ...request(origin, "检查边界"), targetRoom });
      const execution = yield* Deferred.await(began);
      const snapshot = (room: string) =>
        c.subscribe(room).pipe(Stream.runHead, Effect.flatMap(Effect.fromOption));
      const active = yield* snapshot(origin);
      const job = active.linkedExecutions?.find((x) => x.execution.id === execution);
      assert.equal(job?.room, targetRoom);
      assert.equal(job?.execution.state, "running");
      assert.isFalse(job?.queueOnly);
      assert.isEmpty((yield* snapshot(other)).linkedExecutions);
      assert.isTrue(
        yield* Effect.isFailure(
          c.command({ kind: "linkRoom", room: origin, targetRoom, link: false }),
        ),
      );
      const extra = {
        kind: "adjust",
        room: origin,
        targetRoom,
        execution,
        action: "queue",
        text: "补测恰好 100 元",
        requestId: requestId(),
      } as const;
      assert.isTrue(yield* Effect.isFailure(c.command({ ...extra, room: other })));
      yield* c.command(extra);
      yield* c.command(extra);
      yield* c.subscribe(origin).pipe(
        Stream.filter((s) => s.updates.some((u) => u.state === "queued")),
        Stream.runHead,
      );
      yield* Deferred.succeed(resume, undefined);
      const next = yield* Deferred.await(second);
      const nextExtra = {
        ...extra,
        execution: next,
        requestId: requestId(),
        text: "尚未送达的补充",
      };
      yield* c.command(nextExtra);
      const stop = { ...extra, execution: next, requestId: requestId(), action: "stop" } as const;
      assert.isTrue(yield* Effect.isFailure(c.command({ ...stop, room: other })));
      yield* c.command(stop);
      const receipt = yield* c.subscribe(origin).pipe(
        Stream.filter((s) => s.updates.some((u) => u.kind === "stop" && u.state === "sent")),
        Stream.runHead,
        Effect.flatMap(Effect.fromOption),
      );
      assert.isTrue(receipt.linkedExecutions?.find((x) => x.execution.id === next)?.stopping);
      assert.isTrue(yield* Effect.isFailure(c.command({ ...stop, requestId: requestId() })));
      assert.lengthOf(receipt.updates, 3);
      assert.isTrue(
        receipt.updates.every((u) =>
          receipt.messages.some((m) => m.seq === u.seq && m.author === "user"),
        ),
      );
      assert.isEmpty((yield* snapshot(other)).updates);
      assert.deepEqual(events, [execution + " queue", next + " queue", next + " stop"]);
      yield* c.command({ ...request(origin, "排队跟进"), targetRoom });
      assert.equal((yield* snapshot(origin)).linkedInboxes?.[0]?.room, targetRoom);
      yield* Deferred.succeed(interrupt, undefined);
      const done = yield* idle(c, origin);
      assert.equal(
        done.updates.find((u) => u.execution === next && u.kind === "queue")?.state,
        "failed",
      );
      assert.equal(
        done.updates.find((u) => u.execution === next && u.kind === "stop")?.state,
        "stopped",
      );
      assert.isEmpty(done.linkedInboxes);
      assert.isEmpty(done.linkedExecutions);
      assert.include(prompts[1] ?? "", extra.text);
      assert.lengthOf(prompts, 2);
      yield* c.command({ kind: "linkRoom", room: origin, targetRoom, link: false });
      assert.isTrue(yield* Effect.isFailure(c.command({ ...extra, requestId: requestId() })));
    }).pipe(Effect.provide(fixtures)),
);

it.live("does not dispatch a late supervisor reply after a cross-room stop", () =>
  Effect.gen(function* () {
    const began = yield* Deferred.make<string>();
    const complete = yield* Deferred.make<void>();
    const targetRoom = requestId();
    let worker = false;
    const { c } = yield* setup(
      (_prompt, model, _project, _files, ctx) =>
        Effect.gen(function* () {
          if (!ctx.manager) {
            worker = true;
            return { reply: "完成", invitations: [] };
          }
          yield* ctx.started("lead", "manager-run", model).pipe(Effect.orDie);
          yield* Deferred.succeed(began, ctx.execution);
          yield* Deferred.await(complete);
          return {
            reply: "开始分析",
            invitations: [{ name: "研发分析", role: "分析师", soul: "检查", question: "核对" }],
          };
        }),
      { ...queuedControls, deliver: () => Effect.succeed({ state: "sent", reason: null }) },
    );
    yield* c.command({ kind: "grant", enabled: true });
    yield* c.command({ kind: "create", room: targetRoom, projectId, origin });
    yield* c.command({ ...request(origin, "核对"), targetRoom });
    const execution = yield* Deferred.await(began);
    yield* c.command({
      kind: "adjust",
      room: origin,
      targetRoom,
      action: "stop",
      execution,
      requestId: requestId(),
    });
    yield* c.subscribe(origin).pipe(
      Stream.filter((s) => s.updates[0]?.state === "sent"),
      Stream.runHead,
    );
    yield* Deferred.succeed(complete, undefined);
    const result = yield* idle(c, origin);
    assert.isFalse(worker);
    assert.isFalse(result.profiles.some((p) => p.name === "研发分析"));
    assert.include(result.messages.at(-1)?.body ?? "", "停止");
  }).pipe(Effect.provide(fixtures)),
);
