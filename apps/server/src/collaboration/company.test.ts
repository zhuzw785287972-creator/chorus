import * as NodeOS from "node:os";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { createModelSelection } from "@t3tools/shared/model";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { assert, it } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import {
  applyCollaborationUpdate,
  CollaborationError,
  supervisorId,
} from "@t3tools/contracts/collaboration";
import * as Sqlite from "../persistence/Sqlite.ts";
import { queuedControls, selectFinalReply } from "./controls.ts";
import { makeCompany, type Company } from "./company.ts";

const room = "336da304-cc81-422d-b186-795bc3a79885";
const other = "2b6ee54e-b54b-4592-bae0-a711253aba02";
const invite = { name: "橙子", role: "业务分析", soul: "只回答收到的问题", question: "请核实边界" };
const request = {
  kind: "send",
  room,
  to: supervisorId,
  text: "内部资料",
  requestId: "e738fcfd-4814-4726-8b1a-4ca40f2310cb",
} as const;
const decision = { reply: "请分析", invitations: [invite, invite] };
const setup = Effect.fn("setup")(function* (
  ask: Parameters<typeof makeCompany>[0],
  brief?: ReadonlySet<string>,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT OR IGNORE INTO projection_projects (project_id,title,workspace_root,scripts_json,created_at,updated_at)
  VALUES ('a','alpha',${NodeOS.tmpdir()},'[]','2026-12-01','2026-12-01'),('b','beta',${NodeOS.tmpdir()},'[]','2026-12-01','2026-12-01')`;
  const company = yield* makeCompany(
    ask,
    null,
    "",
    undefined,
    undefined,
    brief && Effect.succeed({ brief, textOnly: brief, queueOnly: brief }),
  );
  yield* company.command({ kind: "create", projectId: "a", room });
  return company;
});
const snapshot = (company: Company["Service"], id = room) =>
  company.subscribe(id).pipe(
    Stream.filter((s) => !s.active.includes(id)),
    Stream.runHead,
    Effect.flatMap(Effect.fromOption),
  );
const db = Layer.merge(Sqlite.layerMemory, NodeCrypto.layerSecureRandom);
it.effect(
  "names a fresh company and supervisor atomically, without reconfiguring the supervisor",
  () =>
    Effect.gen(function* () {
      const c = yield* makeCompany(() => Effect.die("unexpected provider call"));
      const initial = yield* snapshot(c, "");
      assert.isTrue(initial.needsSetup);
      const names = { kind: "setup", company: "声部工作室", supervisor: "林小和" } as const;
      const invalid = yield* c.command({ ...names, supervisor: "@我" }).pipe(Effect.flip);
      assert.equal(invalid.message, "请使用有效的名称。");
      assert.deepEqual(yield* snapshot(c, ""), initial);

      yield* c.command(names);
      yield* c.command(names);
      yield* c.command({ ...names, company: "其他公司", supervisor: "新主管" });
      const restarted = yield* makeCompany(() => Effect.die("unexpected provider call"));
      assert.deepEqual(yield* snapshot(restarted, ""), {
        ...initial,
        company: names.company,
        needsSetup: false,
        profiles: [{ ...initial.profiles[0]!, name: names.supervisor, role: "助理" }],
      });
    }).pipe(Effect.provide(db)),
);
it.effect("sets up just one assistant and keeps the selected Agent and model across restarts", () =>
  Effect.gen(function* () {
    const ask = () => Effect.die("unexpected provider call");
    const c = yield* makeCompany(ask);
    const model = createModelSelection(ProviderInstanceId.make("local"), "assistant-model");
    const config = { kind: "setup", supervisor: "小七", model } as const;
    const rejecting = yield* makeCompany(ask, null, "", undefined, () =>
      Effect.fail(new CollaborationError({ message: "不可用" })),
    );
    yield* rejecting.command(config).pipe(Effect.flip);
    assert.isTrue((yield* snapshot(c, "")).needsSetup);
    yield* c.command(config);
    yield* c.command({ ...config, supervisor: "其他" });
    const restored = yield* snapshot(yield* makeCompany(ask), "");
    assert.isFalse(restored.needsSetup);
    assert.equal(restored.profiles.length, 1);
    assert.equal(restored.profiles[0]!.name, config.supervisor);
    assert.equal(restored.profiles[0]!.role, "助理");
    assert.deepEqual(restored.profiles[0]!.model, model);
    assert.include(restored.profiles[0]!.soul, "你是用户的助理。");
    assert.include(restored.profiles[0]!.soul, "能直接回答时");
    assert.include(restored.profiles[0]!.soul, "同一批");
    assert.include(restored.profiles[0]!.soul, "独立评审");
    assert.include(restored.profiles[0]!.soul, "等用户确认");
    assert.isFalse(restored.enabled);
    assert.isEmpty(restored.rooms);
  }).pipe(Effect.provide(db)),
);
it.effect("does not fall back to a project for a requested global conversation", () =>
  Effect.gen(function* () {
    const c = yield* setup(() => Effect.die("unexpected provider call"));
    const result = yield* c
      .command({ kind: "create", room: other, projectId: "a", global: true })
      .pipe(Effect.flip);
    assert.include(result.message, "全局对话目录不可用");
    assert.isFalse((yield* snapshot(c, room)).rooms.some((r) => r.id === other));
  }).pipe(Effect.provide(db)),
);
it.effect("keeps existing installations with the original default names out of setup", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE collaboration_company SET name='研发公司' WHERE id=1`;
    const c = yield* makeCompany(() => Effect.die("unexpected provider call"));
    const initial = yield* snapshot(c, "");
    assert.isFalse(initial.needsSetup);
    yield* c.command({ kind: "setup", company: "其他公司", supervisor: "新主管" });
    assert.deepEqual(yield* snapshot(c, ""), initial);
  }).pipe(Effect.provide(db)),
);
it.effect("preserves markdown paragraphs in group replies and exact names in assignments", () =>
  Effect.gen(function* () {
    const table =
      "- 复测通过\n\n| 金额 | 运费 |\n|---|---|\n|100|0|\n\n```js\nconst a = 1;\n\nvoid a;\n```";
    const reviewer = { ...invite, name: "代码评审 Grok" };
    const steps = [
      { reply: "请核对\n\n仅本轮\n@代码评审 Grok 请核实边界", invitations: [reviewer] },
      { reply: "@研发 主管 确认", invitations: [] },
      { reply: table, invitations: [] },
    ];
    const receipts: (Effect.Effect<boolean> | undefined)[] = [];
    const c = yield* setup((_prompt, _model, _project, _files, context) => {
      receipts.push(context.published);
      return Effect.succeed(steps.shift()!);
    });
    const manager = (yield* snapshot(c)).profiles[0]!;
    yield* c.command({ kind: "save", profile: { ...manager, name: "研发 主管" } });
    yield* c.command({ kind: "grant", enabled: true });
    yield* c.command(request);
    const s = yield* snapshot(c);
    assert.deepEqual(yield* Effect.forEach(receipts, (r) => r ?? Effect.undefined), [
      false,
      undefined,
      true,
    ]);
    assert.deepEqual(
      s.messages.slice(2).map((m) => m.body),
      [
        "已创建代码评审 Grok（业务分析）。\n请核对\n\n仅本轮\n@代码评审 Grok 请核实边界",
        "@研发 主管 确认",
        table,
      ],
    );
  }).pipe(Effect.provide(db)),
);
it.effect("blocks unapproved invitations and rejects unknown projects", () =>
  Effect.gen(function* () {
    const c = yield* setup(() => Effect.succeed(decision));
    const initial = yield* snapshot(c);
    assert.isFalse(initial.enabled);
    assert.deepEqual(initial.members, [{ room, person: supervisorId }]);
    yield* c.command(request);
    const after = yield* snapshot(c);
    assert.lengthOf(after.profiles, 1);
    assert.deepEqual(
      after.messages.map((m) => m.author),
      ["user", "system"],
    );
    assert.isTrue(
      yield* Effect.isFailure(c.command({ kind: "create", room: other, projectId: "no" })),
    );
  }).pipe(Effect.provide(db)),
);
it.effect("reuses profiles but isolates recipients, timelines and model selections", () =>
  Effect.gen(function* () {
    const calls: { prompt: string; model: ModelSelection }[] = [];
    const custom = createModelSelection(ProviderInstanceId.make("work-account"), "custom-model");
    const c = yield* setup((prompt, model) => {
      calls.push({ prompt, model });
      return Effect.succeed(
        calls.length % 3 === 1 ? decision : { reply: "包含等号", invitations: [] },
      );
    });
    yield* c.command({ kind: "grant", enabled: true });
    yield* c.command({ kind: "model", room, model: custom });
    yield* c.command(request);
    const a = yield* snapshot(c);
    assert.lengthOf(a.profiles, 2);
    assert.lengthOf(a.members, 2);
    assert.deepEqual(
      a.messages.map((m) => m.author),
      ["user", "system", "supervisor", a.profiles[1]?.id, "supervisor"],
    );
    assert.include(a.messages[2]?.body, "@橙子");
    assert.include(a.messages[3]?.body, "@研发主管");
    assert.notInclude(calls[1]?.prompt, "内部资料");
    assert.deepEqual(calls[1]?.model, custom);
    assert.equal(a.executions[1]?.access, "brief");
    yield* c.command(request);
    yield* c.command({ kind: "create", projectId: "b", room: other });
    const b = yield* snapshot(c, other);
    assert.lengthOf(b.messages, 0);
    assert.lengthOf(
      b.members.filter((m) => m.room === other),
      1,
    );
    const next = { ...request, room: other, requestId: other, text: "请邀请橙子" };
    const person = a.profiles[1]!;
    assert.isTrue(yield* Effect.isFailure(c.command({ ...next, to: person.id })));
    yield* c.command(next);
    const result = yield* snapshot(c, other);
    assert.lengthOf(result.profiles, 2);
    assert.lengthOf(result.messages, 5);
    assert.equal(result.messages[3]?.author, person.id);
    assert.include(calls[2]?.prompt, "包含等号");
    assert.notInclude(calls[3]?.prompt, "内部资料");
    assert.deepEqual(calls[4]?.model, a.profiles[0]?.model);
    yield* c.command({ kind: "grant", enabled: false });
    assert.isTrue(yield* Effect.isFailure(c.command({ ...next, to: person.id, requestId: room })));
    assert.deepEqual((yield* snapshot(c)).messages, a.messages);
  }).pipe(Effect.provide(db)),
);
it.effect("validates the work thread and scopes its model to one group follow-up", () =>
  Effect.gen(function* () {
    const calls: ModelSelection[] = [];
    const company = yield* setup((_, model) => {
      calls.push(model);
      return Effect.succeed(calls.length === 1 ? decision : { reply: "核对完成", invitations: [] });
    });
    yield* company.command({ kind: "grant", enabled: true });
    yield* company.command(request);
    const group = yield* snapshot(company);
    const person = group.profiles[1]!;
    const version = group.rooms.find((r) => r.id === room)!.workspaceVersion;
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO collaboration_threads(room,person,thread_id,workspace_version) VALUES(${room},${person.id},'employee',${version})`;
    yield* sql`UPDATE collaboration_executions SET thread_id='employee' WHERE person=${person.id} AND room=${room}`;
    const model = createModelSelection(ProviderInstanceId.make("work"), "alternate");
    const message = {
      ...request,
      requestId: other,
      workspaceVersion: version,
      to: person.id,
      text: "再核实一次",
      workReply: { threadId: "employee", model },
    };
    assert.isTrue(yield* Effect.isFailure(company.command({ ...message, to: supervisorId })));
    assert.isTrue(
      yield* Effect.isFailure(company.command({ ...message, workspaceVersion: version + 1 })),
    );
    assert.isTrue(
      yield* Effect.isFailure(
        company.command({ ...message, workReply: { threadId: "unknown", model } }),
      ),
    );
    yield* company.command(message);
    yield* company.command(message);
    const done = yield* snapshot(company);
    assert.lengthOf(calls, 4);
    assert.deepEqual(calls[3], model);
    assert.equal(done.messages.at(-2)?.body, "@橙子 再核实一次");
    assert.equal(done.messages.at(-1)?.author, person.id);
    assert.equal(done.rooms[0]?.lastAlert, "reply");
    assert.equal(done.executions.at(-1)?.access, "brief");
    assert.equal(group.scopes.find((s) => s.person === person.id)?.access, "project");
    yield* company.command({ ...request, requestId: room, to: person.id });
    yield* snapshot(company);
    assert.deepEqual(calls[4], calls[1]);
  }).pipe(Effect.provide(db)),
);
it.effect("does not let a previous grant survive revocation while the supervisor responds", () =>
  Effect.gen(function* () {
    const gate = yield* Deferred.make<void>();
    const c = yield* setup(() => Deferred.await(gate).pipe(Effect.as(decision)));
    yield* c.command({ kind: "grant", enabled: true });
    yield* c.command(request);
    yield* c.command({ kind: "grant", enabled: false });
    yield* c.command({ kind: "grant", enabled: true });
    yield* Deferred.succeed(gate, undefined);
    const state = yield* snapshot(c);
    assert.lengthOf(state.members, 1);
    assert.lengthOf(state.profiles, 1);
    assert.equal(state.messages.at(-1)?.author, "system");
  }).pipe(Effect.provide(db)),
);
it.effect("keeps the user's message after a provider failure and releases the room", () =>
  Effect.gen(function* () {
    const c = yield* setup(() => Effect.fail(new CollaborationError({ message: "未登录" })));
    yield* c.command(request);
    const state = yield* snapshot(c);
    assert.deepEqual(
      state.messages.map((m) => m.body),
      [request.text, "未登录"],
    );
    assert.equal(state.rooms[0]?.lastAlert, "error");
    yield* c.command({ ...request, requestId: other });
    assert.lengthOf((yield* snapshot(c)).messages, 4);
  }).pipe(Effect.provide(db)),
);
it.effect("keeps employees when a department changes and preserves replies after removal", () =>
  Effect.gen(function* () {
    let first = true;
    const c = yield* setup(() => {
      const response = first ? decision : { reply: "已核对", invitations: [] };
      first = false;
      return Effect.succeed(response);
    });
    yield* c.command({ kind: "grant", enabled: true, company: "协作示例" });
    yield* c.command({ kind: "department", previous: null, name: "设计" });
    const profile = {
      id: other,
      name: invite.name,
      role: invite.role,
      soul: invite.soul,
      model: null,
      avatar: 2,
      avatarImage:
        "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      department: "设计",
    };
    yield* c.command({ kind: "save", profile });
    yield* c.command({ kind: "department", previous: "设计", name: "方案" });
    const a = yield* snapshot(c);
    assert.equal(a.company, "协作示例");
    assert.deepEqual(a.profiles[1], {
      ...profile,
      department: "方案",
      tags: ["方案"],
      lead: false,
      ruleVersion: 1,
      workModel: null,
    });
    yield* c.command({ kind: "save", profile: { ...a.profiles[1]!, avatarImage: null } });
    const reset = (yield* snapshot(c)).profiles[1]!;
    assert.isNull(reset.avatarImage);
    assert.equal(reset.avatar, 2);
    yield* c.command(request);
    const before = yield* snapshot(c);
    assert.equal(before.messages.at(-2)?.author, other);
    yield* c.command({ kind: "department", previous: "方案", name: null });
    assert.isNull((yield* snapshot(c)).profiles[1]?.department);
    assert.isTrue(yield* Effect.isFailure(c.command({ kind: "remove", id: supervisorId })));
    yield* c.command({ kind: "remove", id: other });
    const after = yield* snapshot(c);
    assert.deepEqual(after.messages, before.messages);
    assert.lengthOf(after.profiles, 1);
    assert.deepEqual(after.members, [{ room, person: supervisorId }]);
  }).pipe(Effect.provide(db)),
);
it.effect("persists filenames and resolves quotes only within their originating room", () =>
  Effect.gen(function* () {
    const c = yield* setup(() => Effect.succeed({ reply: "已收到", invitations: [] }));
    yield* c.command(request);
    const first = yield* snapshot(c);
    const next = {
      ...request,
      requestId: other,
      text: "继续",
      quote: first.messages[1]!.seq,
      files: ["a.txt"],
    };
    yield* c.command({ kind: "create", room: other, projectId: "b" });
    assert.isTrue(yield* Effect.isFailure(c.command({ ...next, room: other })));
    yield* c.command(next);
    const after = yield* snapshot(c);
    assert.equal(after.messages[2]?.quote, next.quote);
    assert.deepEqual(after.messages[2]?.files, next.files);
    assert.lengthOf((yield* snapshot(c, other)).messages, 0);
  }).pipe(Effect.provide(db)),
);

it.effect(
  "limits supervisor context to 40 eligible messages while sharing only named old text and images",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const calls: { prompt: string; images: string[] }[] = [];
      const c = yield* setup((prompt, _model, _project, files) => {
        calls.push({ prompt, images: files.map((f) => f.id) });
        return Effect.succeed({
          reply: "收到",
          invitations:
            calls.length === 1
              ? [{ ...invite, sources: [3, 1, 3], images: [2, 2] }]
              : calls.length === 4
                ? [{ ...invite, sources: [1001] }]
                : [],
        });
      });
      yield* c.command({ kind: "grant", enabled: true });
      yield* c.command({ kind: "create", room: other, projectId: "b" });
      const image = {
        type: "image",
        id: room + "-" + other,
        name: "a.png",
        mimeType: "image/png",
        sizeBytes: 4,
      };
      yield* sql`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<1000)
      INSERT INTO collaboration_messages(room,author,name,body,at,files)
      SELECT ${room},'user','我','正文-'||i||'-','2026-12-01',CASE WHEN i=2 THEN ${JSON.stringify([image])} ELSE '[]' END FROM n`;
      yield* sql`INSERT INTO collaboration_messages(room,author,name,body,at)
      VALUES(${other},'user','我','跨群机密','2026-12-01')`;
      yield* c.command(request);
      yield* snapshot(c);
      assert.lengthOf(calls, 3);
      const context = calls[0]!.prompt;
      assert.deepEqual(
        context.match(/正文-\d+-/g),
        Array.from({ length: 39 }, (_, i) => "正文-" + (i + 962) + "-"),
      );
      assert.notInclude(context, "跨群机密");
      const worker = calls[1]!;
      assert.deepEqual(worker.prompt.match(/正文-\d+-/g), ["正文-1-", "正文-3-"]);
      assert.deepEqual(worker.images, [image.id]);
      yield* c.command({ ...request, requestId: other });
      const denied = yield* snapshot(c);
      assert.include(denied.messages.at(-1)?.body, "引用的消息不属于本群");
      assert.lengthOf(calls, 4);
    }).pipe(Effect.provide(db)),
);
it.effect("uses employee settings and only shares images with the addressed person", () =>
  Effect.gen(function* () {
    const calls: { model: ModelSelection; ids: readonly string[] }[] = [];
    const c = yield* setup((_prompt, model, _project, images) => {
      calls.push({ model, ids: images?.map((f) => f.id) ?? [] });
      return Effect.succeed(calls.length === 1 ? decision : { reply: "收到", invitations: [] });
    });
    const image = {
      type: "image" as const,
      id: room + "-" + other,
      name: "a.png",
      mimeType: "image/png",
      sizeBytes: 4,
    };
    const custom = createModelSelection(ProviderInstanceId.make("work-account"), "custom-model", [
      { id: "reasoningEffort", value: "high" },
    ]);
    yield* c.command({ kind: "grant", enabled: true });
    yield* c.command({ kind: "model", room, model: custom });
    assert.isTrue(
      yield* Effect.isFailure(
        c.command({ ...request, files: [{ ...image, id: other + "-" + room }] }),
      ),
    );
    yield* c.command({ ...request, files: [image, "a.txt"] });
    const state = yield* snapshot(c);
    assert.deepEqual(state.messages[0]?.files, [image, "a.txt"]);
    assert.deepEqual(calls, [
      { model: custom, ids: [image.id] },
      { model: custom, ids: [] },
      { model: custom, ids: [] },
    ]);
    const profile = state.profiles[1]!;
    const override = createModelSelection(ProviderInstanceId.make("alternate"), "employee-model");
    yield* c.command({ kind: "save", profile: { ...profile, model: override } });
    yield* c.command({ ...request, requestId: other, to: profile.id, files: [image] });
    yield* snapshot(c);
    assert.deepEqual(calls[3], { model: override, ids: [image.id] });
  }).pipe(Effect.provide(db)),
);

it.effect("collects both reports before waking the same supervisor once", () =>
  Effect.gen(function* () {
    const prompts: string[] = [];
    const both = yield* Deferred.make<void>();
    const c = yield* setup((prompt, _model, _project, _images, { person }) =>
      Effect.gen(function* () {
        if (person.id === supervisorId) {
          prompts.push(prompt);
          return prompts.length === 1
            ? {
                reply: "请分别核对",
                invitations: [invite, { ...invite, name: "苹果", question: "请核实接口" }],
              }
            : { reply: "汇总完成", invitations: [] };
        }
        if (person.name === "橙子") yield* Deferred.await(both);
        else yield* Deferred.succeed(both, undefined);
        return { reply: person.name + "已查", invitations: [] };
      }),
    );
    yield* c.command({ kind: "grant", enabled: true });
    yield* c.command(request);
    const state = yield* snapshot(c);
    assert.lengthOf(prompts, 2);
    assert.include(prompts[1], "橙子已查");
    assert.include(prompts[1], "苹果已查");
    assert.equal(state.messages.at(-1)?.body, "汇总完成");
    assert.lengthOf(
      state.messages.filter((m) => m.body.startsWith("@研发主管 ")),
      2,
    );
  }).pipe(Effect.provide(db)),
);

it.effect("revoking access during work prevents delivery and continuation", () =>
  Effect.gen(function* () {
    const started = yield* Deferred.make<void>();
    const finish = yield* Deferred.make<void>();
    let calls = 0;
    const c = yield* setup(() =>
      Effect.gen(function* () {
        if (++calls === 1) return decision;
        yield* Deferred.succeed(started, undefined);
        yield* Deferred.await(finish);
        return { reply: "未授权的结果", invitations: [] };
      }),
    );
    yield* c.command({ kind: "grant", enabled: true });
    yield* c.command(request);
    yield* Deferred.await(started);
    yield* c.command({ kind: "grant", enabled: false });
    yield* Deferred.succeed(finish, undefined);
    const state = yield* snapshot(c);
    assert.equal(calls, 2);
    assert.isFalse(state.messages.some((m) => m.body.includes("未授权的结果")));
    assert.equal(state.messages.at(-1)?.author, "system");
  }).pipe(Effect.provide(db)),
);

it.effect("does not send a repeated assignment on automatic continuation", () =>
  Effect.gen(function* () {
    let calls = 0;
    const c = yield* setup(() =>
      Effect.succeed(++calls === 2 ? { reply: "完成", invitations: [] } : decision),
    );
    yield* c.command({ kind: "grant", enabled: true });
    yield* c.command(request);
    const state = yield* snapshot(c);
    assert.equal(calls, 3);
    assert.include(state.messages.at(-1)?.body, "重复指派");
  }).pipe(Effect.provide(db)),
);

it.effect(
  "queues a targeted supplement in the same context and leaves ordinary messages for the supervisor",
  () =>
    Effect.gen(function* () {
      const began = yield* Deferred.make<string>();
      const complete = yield* Deferred.make<void>();
      const prompts: string[] = [];
      const managers: string[] = [];
      const c = yield* setup((prompt, model, _project, _images, ctx) =>
        Effect.gen(function* () {
          if (ctx.manager) {
            managers.push(prompt);
            return managers.length === 1 ? decision : { reply: "主管回应", invitations: [] };
          }
          prompts.push(prompt);
          yield* ctx.started("worker-thread", "task-" + prompts.length, model).pipe(Effect.orDie);
          if (prompts.length === 1) {
            yield* Deferred.succeed(began, ctx.execution);
            yield* Deferred.await(complete);
          }
          return {
            reply: prompts.length === 1 ? "待补充" : "收到补充 #4，已核实",
            invitations: [],
          };
        }),
      );
      yield* c.command({ kind: "grant", enabled: true });
      yield* c.command(request);
      const execution = yield* Deferred.await(began);
      const supplement = {
        kind: "adjust",
        room,
        action: "queue",
        execution,
        requestId: "7b6ff2c8-fb52-4041-ba52-1ea82b8bfc4a",
        text: "只核对代码",
      } as const;
      yield* c.command(supplement);
      yield* c.command(supplement);
      yield* c.command({
        ...request,
        text: "只想问进度",
        requestId: "b5621051-61a5-4f48-b566-f249d793ff4e",
      });
      yield* c.subscribe(room).pipe(
        Stream.filter((s) => s.updates[0]?.state === "queued"),
        Stream.runHead,
      );
      yield* Deferred.succeed(complete, undefined);
      const state = yield* snapshot(c);
      assert.lengthOf(prompts, 2);
      assert.lengthOf(managers, 3);
      assert.include(managers[1], "只核对代码");
      assert.notInclude(managers[1], "只想问进度");
      assert.include(managers[2], "只想问进度");
      assert.include(prompts[1], "只核对代码");
      assert.notInclude(prompts[1], "只想问进度");
      assert.lengthOf(state.updates, 1);
      assert.equal(state.updates[0]?.state, "confirmed");
      assert.isNotNull(state.updates[0]?.nextExecution);
      assert.lengthOf(state.inbox, 0);
      assert.isTrue(
        yield* Effect.isFailure(
          c.command({ ...supplement, requestId: "ecf7db71-14f5-42b9-b6dc-8d7ec00868bd" }),
        ),
      );
      assert.lengthOf((yield* snapshot(c)).updates, 1);
    }).pipe(Effect.provide(db)),
);

it.effect(
  "a stopped or failed employee does not advance the list until the supervisor responds",
  () =>
    Effect.gen(function* () {
      const reported = yield* Deferred.make<void>();
      const resume = yield* Deferred.make<void>();
      let managers = 0;
      const c = yield* setup((_text, _model, _project, _images, ctx) =>
        Effect.gen(function* () {
          if (!ctx.manager) {
            if (ctx.person.name === "橙子")
              return yield* new CollaborationError({ message: "原执行人未提供凭据" });
            return { reply: "证据来自新会话", invitations: [] };
          }
          ++managers;
          if (managers === 1)
            return { ...decision, checklist: { base: 0, text: "需要核实", sources: [1] } };
          if (managers === 2) {
            yield* Deferred.succeed(reported, undefined);
            yield* Deferred.await(resume);
            return {
              reply: "更换人员",
              invitations: [{ ...invite, name: "乙", replaces: 4, rationale: "原执行未提供凭据" }],
            };
          }
          return {
            reply: "核对后更新",
            invitations: [],
            checklist: { base: 1, text: "可交付", sources: [7] },
          };
        }),
      );
      yield* c.command({ kind: "grant", enabled: true });
      yield* c.command(request);
      yield* Deferred.await(reported);
      const paused = yield* c
        .subscribe(room)
        .pipe(Stream.runHead, Effect.flatMap(Effect.fromOption));
      assert.equal(paused.checklist?.text, "需要核实");
      assert.equal(paused.executions[1]?.state, "error");
      assert.equal(paused.executions[1]?.result, 4);
      yield* Deferred.succeed(resume, undefined);
      const final = yield* snapshot(c);
      assert.equal(final.executions[3]?.replaces, paused.executions[1]?.id);
      assert.equal(final.checklist?.version, 2);
      assert.equal(final.checklist?.text, "可交付");
    }).pipe(Effect.provide(db)),
);

const secondaryId = "c6984d71-55ab-45d2-a071-25fadd3d14a7";
const anotherRequest = "999b9a49-29ab-4b43-8056-503986531eb0";
it.effect("keeps one assistant independently of editable job titles", () =>
  Effect.gen(function* () {
    const c = yield* setup(() => Effect.die("unexpected provider call"));
    const original = (yield* snapshot(c)).profiles[0]!;
    const save = (profile: typeof original) => c.command({ kind: "save", profile });
    const worker = { ...original, id: secondaryId, name: "小夏", role: "助理", lead: false };
    yield* c.command({ kind: "grant", enabled: true });
    yield* save({ ...original, role: "产品经理" });
    assert.isTrue(yield* Effect.isFailure(save({ ...worker, lead: true })));
    yield* save(worker);
    assert.isTrue(yield* Effect.isFailure(save({ ...worker, lead: true })));
    assert.isTrue(yield* Effect.isFailure(save({ ...original, lead: false })));
    assert.isTrue(yield* Effect.isFailure(c.command({ kind: "remove", id: supervisorId })));
    assert.isTrue(
      yield* Effect.isFailure(c.command({ kind: "grant", manager: worker.id, enabled: true })),
    );
    yield* c.command({ kind: "create", room: other, projectId: "b" });
    const result = yield* snapshot(c, other);
    assert.deepEqual(
      result.profiles.filter((p) => p.lead),
      [{ ...original, role: "产品经理" }],
    );
    assert.deepEqual(result.permissions, [{ manager: supervisorId, enabled: true }]);
    assert.isTrue(result.rooms.every((r) => r.manager === supervisorId));
  }).pipe(Effect.provide(db)),
);

it.effect("keeps grants, authors and membership isolated in legacy assistant rooms", () =>
  Effect.gen(function* () {
    let approved = false;
    const c = yield* setup((_, _m, _p, _f, ctx) =>
      Effect.succeed(
        !ctx.manager
          ? { reply: "交付", invitations: [] }
          : approved
            ? {
                reply: "收到",
                invitations: [],
                checklist: { base: 0, text: "已核验", sources: [] },
              }
            : decision,
      ),
    );
    yield* c.command({ kind: "grant", enabled: true });
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO collaboration_profiles(id,name,role,soul,model,lead)
      SELECT ${secondaryId},'旧助理',role,soul,model,1 FROM collaboration_profiles WHERE id=${supervisorId}`;
    const create = { kind: "create", projectId: "b", room: other, manager: secondaryId } as const;
    assert.isTrue(yield* Effect.isFailure(c.command(create)));
    yield* sql`INSERT INTO collaboration_rooms(id,project_id,title,manager) VALUES(${other},'b','旧会话',${secondaryId})`;
    yield* sql`INSERT INTO collaboration_members(room,person) VALUES(${other},${secondaryId})`;
    const initial = yield* snapshot(c, other);
    assert.isFalse(initial.enabled);
    assert.deepEqual(
      initial.members.filter((m) => m.room === other),
      [{ room: other, person: secondaryId }],
    );
    assert.isTrue(yield* Effect.isFailure(c.command({ kind: "remove", id: secondaryId })));
    assert.isTrue(yield* Effect.isFailure(c.command({ ...request, room: other })));
    yield* c.command({ ...request, room: other, to: secondaryId });
    assert.lengthOf((yield* snapshot(c, other)).profiles, 2);
    assert.isTrue(
      yield* Effect.isFailure(c.command({ kind: "member", room, person: secondaryId, join: true })),
    );
    yield* c.command({ kind: "grant", manager: secondaryId, enabled: true });
    yield* c.command({ kind: "grant", enabled: false });
    assert.isFalse((yield* snapshot(c)).enabled);
    assert.isTrue((yield* snapshot(c, other)).enabled);
    approved = true;
    yield* c.command({ ...request, room: other, to: secondaryId, requestId: anotherRequest });
    const result = yield* snapshot(c, other);
    assert.equal(result.checklist?.author, secondaryId);
    assert.isNull((yield* snapshot(c)).checklist);
  }).pipe(Effect.provide(db)),
);

it.effect(
  "protects only owner edits, rejects stale patches and restores to a new immutable version",
  () =>
    Effect.gen(function* () {
      let result: typeof import("@t3tools/contracts/collaboration").CollaborationReply.Type = {
        reply: "已邀请",
        invitations: [{ ...invite, question: "", soul: "共享段落\n可编辑段落" }],
      };
      const c = yield* setup(() => Effect.succeed(result));
      yield* c.command({ kind: "grant", enabled: true });
      yield* c.command(request);
      const old = (yield* snapshot(c)).profiles[1]!;
      yield* c.command({ kind: "save", profile: { ...old, soul: "新要求\n共享段落\n用户要求" } });
      const lead = yield* snapshot(c);
      const versions = lead.rules.filter((v) => v.person === old.id);
      const blocks = versions[0]!.blocks;
      assert.equal(blocks[1]?.id, versions[1]?.blocks[0]?.id);
      assert.deepEqual(
        blocks.map((b) => b.protected),
        [true, false, true],
      );
      assert.isTrue(yield* Effect.isFailure(c.command({ kind: "save", profile: old })));
      const apply = (base: number, block: string, requestId: string) =>
        Effect.gen(function* () {
          result = {
            reply: "更新",
            invitations: [],
            ruleChanges: [{ name: old.name, base, block, text: "更改后的段落" }],
          };
          yield* c.command({ ...request, requestId });
          return yield* snapshot(c);
        });
      const denied = yield* apply(2, blocks[2]!.id, anotherRequest);
      assert.equal(denied.profiles[1]?.soul, "新要求\n共享段落\n用户要求");
      assert.include(denied.messages.at(-1)?.body, "用户保护");
      const changed = yield* apply(2, blocks[1]!.id, secondaryId);
      assert.equal(changed.profiles[1]?.soul, "新要求\n更改后的段落\n用户要求");
      assert.include(changed.messages.at(-1)?.body, "SOUL 至 v3");
      assert.equal((yield* apply(2, blocks[1]!.id, other)).profiles[1]?.ruleVersion, 3);
      assert.isTrue(
        yield* Effect.isFailure(
          c.command({ kind: "restore", person: old.id, base: 2, version: 1 }),
        ),
      );
      yield* c.command({ kind: "restore", person: old.id, base: 3, version: 2 });
      const restored = yield* snapshot(c);
      assert.equal(restored.profiles[1]?.ruleVersion, 4);
      assert.equal(restored.profiles[1]?.soul, "新要求\n共享段落\n用户要求");
      assert.deepEqual(restored.rules.find((r) => r.person === old.id)?.blocks, blocks);
    }).pipe(Effect.provide(db)),
);

it.effect("waits for the selected local agent before fixing the scope of a cold-start send", () =>
  Effect.gen(function* () {
    const initial = yield* setup(() => Effect.die("unexpected provider call"));
    const settings = yield* snapshot(initial);
    const lead = settings.profiles.find((p) => p.lead)!;
    const id = lead.model!.instanceId;
    let pending = true;
    const company = yield* makeCompany(
      (_prompt, _model, _project, _attachments, ctx) =>
        Effect.succeed({ reply: ctx.limited ? "仅文字" : "项目", invitations: [] }),
      null,
      "",
      undefined,
      () =>
        Effect.sync(() => {
          pending = false;
          return "project" as const;
        }),
      Effect.sync(() => ({
        pending: new Set(pending ? [id] : []),
        brief: new Set(pending ? [id] : []),
        textOnly: new Set([id]),
        queueOnly: new Set([id]),
      })),
    );
    yield* company.command(request);
    const state = yield* snapshot(company);
    assert.equal(state.executions.at(-1)?.access, "project");
    assert.include(state.messages.at(-1)?.body, "项目");
  }).pipe(Effect.provide(db)),
);
it.effect("narrows direct mentions to the agent without changing the member grant", () =>
  Effect.gen(function* () {
    const daily = createModelSelection(ProviderInstanceId.make("local"), "daily");
    const c = yield* setup(
      (_text, _model, _project, _attachments, ctx) =>
        Effect.succeed({ reply: ctx.limited ? "仅文字" : "项目", invitations: [] }),
      new Set(["local"]),
    );
    yield* c.command({ kind: "grant", enabled: true });
    yield* c.command({ kind: "save", profile: { ...invite, id: other, model: daily } });
    yield* c.command({ kind: "member", room, person: other, join: true });
    yield* c.command({ ...request, to: other });
    const state = yield* snapshot(c);
    assert.equal(state.scopes.find((s) => s.person === other)?.access, "project");
    assert.equal(state.executions.at(-1)?.access, "brief");
    assert.include(state.messages.at(-1)?.body, "仅文字");
  }).pipe(Effect.provide(db)),
);

it.effect("does not inherit a daily model on assignment and rejects stale or broader grants", () =>
  Effect.gen(function* () {
    const daily = createModelSelection(ProviderInstanceId.make("codex"), "daily");
    const work = createModelSelection(ProviderInstanceId.make("codex"), "work");
    const leader = createModelSelection(ProviderInstanceId.make("codex"), "mgr");
    const calls: string[] = [];
    let dispatch = true,
      broader = false;
    const c = yield* setup((_prompt, selection, _project, _attachments, ctx) => {
      if (!ctx.manager) {
        calls.push(selection.model);
        assert.isTrue(ctx.limited);
      }
      const assign = dispatch && ctx.manager;
      if (ctx.manager) dispatch = !dispatch;
      return Effect.succeed({
        reply: "收到",
        invitations: assign
          ? [{ ...invite, ...(broader ? { access: "project" as const } : {}) }]
          : [],
      });
    });
    yield* c.command({ kind: "grant", enabled: true });
    yield* c.command({ kind: "model", room, model: leader });
    const profile = { ...invite, id: other, model: daily };
    yield* c.command({ kind: "save", profile });
    const membership = { kind: "member" as const, room, person: other, join: true };
    yield* c.command(membership);
    yield* c.command(membership);
    const grant = {
      kind: "scope" as const,
      room,
      scope: {
        access: "brief" as const,
        messages: false,
        images: false,
        person: other,
        version: 0,
        files: [],
      },
    };
    yield* c.command(grant);
    assert.isTrue(yield* Effect.isFailure(c.command(grant)));
    yield* c.command(request);
    const res = yield* snapshot(c);
    yield* c.command({ kind: "save", profile: { ...res.profiles[1]!, workModel: work } });
    yield* c.command({ ...request, requestId: anotherRequest });
    yield* snapshot(c);
    yield* c.command({ ...request, requestId: other, to: other });
    yield* snapshot(c);
    assert.deepEqual(calls, ["mgr", "work", "daily"]);
    broader = true;
    yield* c.command({ ...request, requestId: secondaryId });
    const denied = yield* snapshot(c);
    assert.include(denied.messages.at(-1)?.body, "超出群成员");
    assert.lengthOf(calls, 3);
    assert.isTrue(
      yield* Effect.isFailure(
        c.command({ ...request, to: other, quote: res.messages[0]!.seq, requestId: room }),
      ),
    );
    yield* c.command({ ...membership, join: false });
    assert.isTrue(yield* Effect.isFailure(c.command({ ...request, to: other, requestId: room })));
    yield* c.command({ kind: "remove", id: other });
    assert.isTrue(yield* Effect.isFailure(c.command({ kind: "save", profile })));
    yield* c.command({ kind: "save", profile: { ...profile, id: secondaryId } });
    const after = yield* snapshot(c);
    assert.equal(after.profiles[1]!.id, secondaryId);
    assert.isTrue(after.executions.some((x) => x.person === other));
    assert.isFalse(after.executions.some((x) => x.person === secondaryId));
  }).pipe(Effect.provide(db)),
);

const interruptedBatch = Effect.fn("test.interruptedBatch")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const pending = yield* Deferred.make<string>();
  const thread = "collab-" + room + "-limited-worker";
  const id = yield* Effect.scoped(
    Effect.gen(function* () {
      const c = yield* setup((_q, _m, _p, _a, ctx) =>
        Effect.gen(function* () {
          if (ctx.manager)
            return { ...decision, checklist: { base: 0, text: "等待交付", sources: [1] } };
          yield* sql`UPDATE collaboration_executions SET intended_thread=${thread},context_key='ctx' WHERE id=${ctx.execution}`.pipe(
            Effect.orDie,
          );
          yield* Deferred.succeed(pending, ctx.execution);
          return yield* Effect.never;
        }),
      );
      yield* c.command({ kind: "grant", enabled: true });
      yield* c.command(request);
      return yield* Deferred.await(pending);
    }),
  );
  const native = Effect.fn("test.nativeReceipt")(function* (project: string) {
    yield* sql`INSERT INTO orchestration_v2_projection_threads(thread_id,project_id,title,default_provider,runtime_mode,interaction_mode,created_at,updated_at,payload_json)
      VALUES(${thread},${project},'work','codex','approval-required','default','2026-12-01','2026-12-01','{}')`;
    yield* sql`INSERT INTO orchestration_v2_projection_runs(run_id,thread_id,ordinal,provider,status,requested_at,payload_json,provider_instance_id)
      SELECT 'first',${thread},1,'codex','completed','2026-12-01',json_object('userMessageId',id,'modelSelection',json(requested)),'codex'
        FROM collaboration_executions WHERE id=${id}`;
    yield* sql`INSERT INTO orchestration_v2_projection_messages(message_id,thread_id,run_id,role,streaming,created_at,updated_at,payload_json)
      VALUES(${id},${thread},'first','user',0,'2026-12-01','2026-12-01','{}'),
      ('answer',${thread},'first','assistant',0,'2026-12-01','2026-12-01','{"text":"蓝色凭证739"}')`;
  });
  return { native, thread, id };
});

it.effect(
  "recovers the original accepted thread when the server lost the launch response, and wakes the supervisor once",
  () =>
    Effect.gen(function* () {
      const { native, thread } = yield* interruptedBatch();
      yield* native("a");
      const calls: string[] = [];
      const start = () =>
        makeCompany(
          (prompt, _model, _project, _files, ctx) => {
            calls.push(ctx.manager ? "manager" : "employee");
            assert.include(prompt, "蓝色凭证739");
            return Effect.succeed({ reply: "已收到", invitations: [] });
          },
          null,
          "",
          {
            ...queuedControls,
            finalReply: (target, runId) => {
              assert.equal(target.projectId, "a");
              assert.equal(target.threadId, thread);
              assert.equal(runId, "first");
              return Effect.succeed(
                selectFinalReply(
                  [
                    { runId, streaming: false, text: "草稿" },
                    { runId, streaming: false, text: "  蓝色凭证739  " },
                    { runId, streaming: false, text: "  " },
                    { runId, streaming: true, text: "未结束" },
                    { runId: "second", streaming: false, text: "另一轮" },
                  ],
                  runId,
                ),
              );
            },
          },
        );
      const c = yield* start();
      yield* c.recover;
      const first = yield* snapshot(c);
      assert.deepEqual(calls, ["manager"]);
      assert.deepEqual(
        first.messages.slice(-2).map((m) => m.body),
        ["@研发主管 蓝色凭证739", "已收到"],
      );
      assert.equal(first.executions[1]?.threadId, thread);
      assert.equal(first.executions[1]?.runId, "first");
      assert.equal(first.checklist?.text, "等待交付");
      yield* c.command(request);
      const restarted = yield* start();
      yield* restarted.recover;
      const next = yield* snapshot(restarted);
      assert.deepEqual(next.messages, first.messages);
      assert.deepEqual(calls, ["manager"]);
    }).pipe(Effect.provide(db)),
);

it.effect(
  "a receipt from another project cannot become a delivery or trigger another attempt",
  () =>
    Effect.gen(function* () {
      const { native } = yield* interruptedBatch();
      yield* native("b");
      let calls = 0;
      const c = yield* makeCompany((prompt, _m, _p, _a, ctx) => {
        ++calls;
        assert.isTrue(ctx.manager);
        assert.notInclude(prompt, "蓝色凭证739");
        return Effect.succeed({ reply: "暂停核实", invitations: [] });
      });
      yield* c.recover;
      const state = yield* snapshot(c);
      assert.equal(calls, 1);
      assert.equal(state.executions[1]?.state, "unknown");
      assert.equal(state.executions[1]?.threadId, null);
      assert.equal(state.checklist?.version, 1);
    }).pipe(Effect.provide(db)),
);

it.effect(
  "missing start and late provider results stay auditable without being applied to a reassignment",
  () =>
    Effect.gen(function* () {
      const { native } = yield* interruptedBatch();
      const calls: string[] = [];
      const start = () =>
        makeCompany((_text, _model, _project, _files, ctx) => {
          calls.push(ctx.person.name);
          if (ctx.manager && calls.length === 1)
            return Effect.succeed({
              reply: "换人核对",
              invitations: [{ ...invite, name: "乙", replaces: 4, rationale: "原运行无回执" }],
            });
          return Effect.succeed({
            reply: ctx.manager ? "接受第二次结果" : "替代凭证",
            invitations: [],
          });
        });
      const c = yield* start();
      yield* c.recover;
      const first = yield* snapshot(c);
      assert.equal(first.executions[1]?.state, "unknown");
      assert.equal(first.executions[3]?.replaces, first.executions[1]?.id);
      assert.deepEqual(calls, ["研发主管", "乙", "研发主管"]);
      yield* native("a");
      const restarted = yield* start();
      yield* restarted.recover;
      const after = yield* snapshot(restarted);
      assert.deepEqual(after.messages, first.messages);
      assert.equal(after.checklist?.version, 1);
      assert.deepEqual(calls, ["研发主管", "乙", "研发主管"]);
    }).pipe(Effect.provide(db)),
);

it.effect(
  "resumes a committed assignment that had no attempt yet but never repeats its user message or its report",
  () =>
    Effect.gen(function* () {
      const { id } = yield* interruptedBatch();
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE collaboration_dispatches SET attempt=NULL WHERE attempt=${id}`;
      yield* sql`DELETE FROM collaboration_executions WHERE id=${id}`;
      const calls: string[] = [];
      const start = () =>
        makeCompany((_q, _m, _p, _a, ctx) => {
          calls.push(ctx.person.name);
          return Effect.succeed({ reply: ctx.manager ? "已收齐" : "我的交付", invitations: [] });
        });
      const c = yield* start();
      yield* c.recover;
      const original = yield* snapshot(c);
      assert.deepEqual(calls, ["橙子", "研发主管"]);
      assert.equal(original.messages.filter((x) => x.body.includes("我的交付")).length, 1);
      const restarted = yield* start();
      yield* restarted.recover;
      yield* restarted.command(request);
      assert.deepEqual((yield* snapshot(restarted)).messages, original.messages);
      assert.deepEqual(calls, ["橙子", "研发主管"]);
    }).pipe(Effect.provide(db)),
);

it.effect("does not leave old employee attempts running on a revoked wake", () =>
  Effect.gen(function* () {
    const { native, id } = yield* interruptedBatch();
    yield* native("a");
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE collaboration_profiles SET enabled=0,grant_version=grant_version+1 WHERE lead=1`;
    const c = yield* makeCompany(() => Effect.die("unexpected call after revoke"));
    yield* c.recover;
    const first = yield* snapshot(c);
    assert.equal(first.executions.find((x) => x.id === id)?.state, "unknown");
    assert.equal(first.checklist?.text, "等待交付");
    assert.isFalse(first.messages.some((x) => x.body.includes("蓝色凭证739")));
    assert.isEmpty(first.active);
  }).pipe(Effect.provide(db)),
);

it.effect(
  "imports only selected directory entries atomically without adding a second lead or transferring authority",
  () =>
    Effect.gen(function* () {
      const c = yield* setup(() => Effect.die("import cannot dispatch"));
      const initial = yield* snapshot(c);
      const employee = {
        id: "3310ec57-eec2-44a1-9c5b-210051a78cee",
        name: "员工",
        role: "工程师",
        department: "开发",
        model: null,
        soul: "检查工程实现。",
      };
      const imported = {
        kind: "importDirectory",
        employees: [employee],
        supervisor: null,
      } as const;
      const manager = initial.profiles[0]!;
      yield* Effect.flip(
        c.command({
          ...imported,
          employees: [employee, { ...employee, id: room, name: manager.name }],
        }),
      );
      assert.deepEqual((yield* snapshot(c)).departments, []);
      const next = { ...imported, supervisor: { base: manager.ruleVersion!, soul: "新主管规则" } };
      yield* Effect.flip(c.command({ ...next, supervisor: { ...next.supervisor, base: 98 } }));
      assert.deepEqual((yield* snapshot(c)).profiles, initial.profiles);
      yield* c.command(next);
      yield* Effect.flip(c.command(imported));
      yield* Effect.flip(c.command({ ...imported, employees: [{ ...employee, name: "改名" }] }));
      const after = yield* snapshot(c);
      assert.equal(after.profiles.length, 2);
      assert.equal(after.profiles[0]!.id, supervisorId);
      assert.equal(after.profiles[0]!.soul, "新主管规则");
      assert.deepEqual(after.profiles[0]!.model, manager.model);
      assert.equal(after.profiles[1]!.lead, false);
      assert.deepEqual(after.departments, ["开发"]);
      assert.deepEqual(after.members, initial.members);
      assert.deepEqual(after.permissions, initial.permissions);
      assert.isEmpty(after.messages);
      assert.isNull(after.checklist);
      yield* c.command({
        kind: "restore",
        person: supervisorId,
        base: after.profiles[0]!.ruleVersion!,
        version: manager.ruleVersion!,
      });
      assert.equal((yield* snapshot(c)).profiles[0]!.soul, manager.soul);
    }).pipe(Effect.provide(db)),
);

it.effect("pages messages by room and sequence and resumes with a fresh window", () =>
  Effect.gen(function* () {
    const c = yield* setup(() => Effect.succeed({ reply: "已回复", invitations: [] }));
    const sql = yield* SqlClient.SqlClient;
    yield* c.command({ kind: "create", room: other, projectId: "b" });
    yield* sql`WITH RECURSIVE numbers(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM numbers WHERE i<300)
      INSERT INTO collaboration_messages(room,author,name,at,body)
      SELECT CASE WHEN i%2=0 THEN ${room} ELSE ${other} END, 'user','我','2026-01-01','消息'||i FROM numbers`;
    yield* sql`UPDATE collaboration_messages SET quote=2 WHERE seq=300`;
    const pull = yield* Stream.toPull(c.subscribe(room, {}));
    const first = (yield* pull)[0];
    assert.equal(first.messages.length, 60);
    assert.equal(first.messages[0]?.seq, 182);
    assert.isTrue(first.hasOlderMessages);
    assert.deepEqual(
      first.relatedMessages?.map((m) => m.seq),
      [2],
    );
    const previous = yield* c
      .subscribe(room, { before: 182 })
      .pipe(Stream.runHead, Effect.flatMap(Effect.fromOption));
    assert.equal(previous.messages.length, 120);
    assert.equal(previous.messages[0]?.seq, 62);
    const old = yield* c
      .subscribe(room, { from: 2 })
      .pipe(Stream.runHead, Effect.flatMap(Effect.fromOption));
    assert.isFalse(old.hasOlderMessages);
    assert.deepEqual(old.messages, (yield* snapshot(c)).messages);
    yield* sql`INSERT INTO collaboration_messages(room,author,name,at,body) VALUES
      (${other},'user','我','2026-01-01','其他群'),(${room},'user','我','2026-01-01','补齐一'),(${room},'user','我','2026-01-01','补齐二')`;
    yield* c.command({ kind: "grant", enabled: true });
    const update = (yield* pull)[0];
    assert.isTrue(update.appendMessages);
    assert.deepEqual(
      update.messages.map((m) => m.seq),
      [302, 303],
    );
    assert.isTrue(update.unchangedRules);
    assert.isEmpty(update.rules);
    const merged = applyCollaborationUpdate(first, update);
    assert.equal(merged.messages.length, 62);
    assert.deepEqual(merged.relatedMessages, first.relatedMessages);
    assert.isTrue(merged.hasOlderMessages);
    assert.deepEqual(merged.rules, first.rules);
    yield* c.command({ kind: "save", profile: { ...merged.profiles[0]!, soul: "新的主管要求" } });
    const changed = (yield* pull)[0];
    assert.isFalse(changed.unchangedRules);
    assert.isEmpty(changed.messages);
    assert.isAbove(changed.rules.length, first.rules.length);
    const reconnected = yield* c
      .subscribe(room, {})
      .pipe(Stream.runHead, Effect.flatMap(Effect.fromOption));
    assert.deepEqual(
      applyCollaborationUpdate(merged, reconnected).messages,
      (yield* snapshot(c)).messages.slice(-60),
    );
    yield* c.command({ ...request, quote: 2 });
    const next = yield* snapshot(c);
    assert.equal(next.messages.at(-2)?.quote, 2);
    assert.equal(
      next.rooms.find((r) => r.id === room)?.title,
      first.rooms.find((r) => r.id === room)?.title,
    );
    assert.isTrue(yield* Effect.isFailure(c.command({ ...request, requestId: other, quote: 3 })));
  }).pipe(Effect.provide(db)),
);

it.effect(
  "persists room organization without losing newer replies or renaming a titled draft",
  () =>
    Effect.gen(function* () {
      const ask = () => Effect.succeed({ reply: "最新回复", invitations: [] });
      const c = yield* setup(ask);
      yield* c.command({ kind: "create", room: other, projectId: "b" });
      const one = { kind: "organize", rooms: [room] } as const;
      const both = { ...one, rooms: [other, room] };
      const row = (id = room) =>
        snapshot(c).pipe(Effect.map((s) => s.rooms.find((r) => r.id === id)!));
      const fresh = yield* row();
      assert.isTrue(fresh.empty);
      assert.isTrue(fresh.defaultTitle);
      yield* c.command({ ...one, action: "rename", value: fresh.title });
      assert.isUndefined((yield* row()).defaultTitle);
      yield* c.command({ ...one, action: "rename", value: "  自定义会话  " });
      assert.isFalse((yield* row()).empty);
      assert.isTrue(
        yield* Effect.isFailure(c.command({ ...both, action: "delete", emptyOnly: true })),
      );
      assert.isFalse((yield* row(other)).deleted);
      yield* c.command(request);
      const first = yield* row();
      assert.equal(first.title, "自定义会话");
      assert.isTrue(first.unread);
      yield* c.command({ ...one, action: "read", through: first.lastSeq! });
      assert.isFalse((yield* row()).unread);
      yield* c.command({ ...one, action: "unread" });
      assert.isTrue((yield* row()).unread);
      yield* c.command({ ...one, action: "done" });
      assert.isTrue((yield* row()).done);
      yield* c.command({ ...request, requestId: other });
      yield* c.command({ ...one, action: "read", through: first.lastSeq! });
      const latest = yield* row();
      assert.isTrue(latest.unread);
      assert.isFalse(latest.done);
      yield* c.command({ ...one, action: "read" });
      yield* c.command({ ...one, rooms: [other], action: "pin" });
      yield* c.command({ ...both, action: "group", value: "跟进" });
      const until = "2099-01-01T00:00:00.000Z";
      yield* c.command({ ...both, action: "snooze", value: until });
      const reopened = yield* makeCompany(ask);
      const saved = yield* snapshot(reopened);
      assert.deepEqual(
        saved.rooms.map((r) => r.id),
        [other, room],
      );
      assert.isTrue(
        saved.rooms.every((r) => r.snoozedUntil === until && r.group === "跟进" && !r.unread),
      );
      yield* reopened.command({ ...both, action: "group", value: "" });
      yield* reopened.command({ ...both, action: "snooze", value: "" });
      yield* reopened.command({ ...both, action: "unpin" });
      const reset = yield* snapshot(reopened);
      assert.isTrue(reset.rooms.every((r) => !r.snoozedUntil && !r.group && !r.pinned));
      assert.deepEqual(
        reset.rooms.map((r) => r.id),
        [room, other],
      );
      assert.isTrue(
        yield* Effect.isFailure(c.command({ ...one, action: "snooze", value: "invalid" })),
      );
      assert.isTrue(yield* Effect.isFailure(c.command({ ...one, action: "rename", value: " " })));
      yield* reopened.command({ ...both, action: "archive" });
      assert.isTrue((yield* snapshot(reopened)).rooms.every((r) => r.archived));
      assert.isTrue(yield* Effect.isFailure(c.command({ ...request, requestId: room })));
      yield* reopened.command({ ...both, action: "restore" });
      assert.deepEqual(yield* snapshot(reopened), reset);
    }).pipe(Effect.provide(db)),
);

it.effect("syncs only draft text, handles stale clients and never invokes an agent or sends", () =>
  Effect.gen(function* () {
    const c = yield* setup(() => Effect.die("unexpected provider call"));
    const pull = yield* Stream.toPull(c.drafts);
    assert.deepEqual((yield* pull)[0], []);
    const blank = yield* c.saveDraft({ room: "", text: "", revision: 0 });
    assert.deepEqual((yield* pull)[0], blank);
    const typed = yield* c.saveDraft({ ...blank, text: "  写到这里\n再续  " });
    assert.equal(typed.revision, 2);
    assert.deepEqual((yield* pull)[0], typed);
    const removed = yield* c.saveDraft({ ...typed, text: null });
    assert.deepEqual(yield* c.saveDraft({ ...typed, text: "离线旧稿" }), removed);
    const body = yield* c.saveDraft({ room, revision: 0, text: "项目对话" });
    const state = yield* snapshot(c);
    assert.isEmpty(state.messages);
    assert.lengthOf(state.rooms, 1);
    assert.isFalse(state.rooms[0]!.empty);
    assert.isTrue(state.rooms[0]!.defaultTitle);
    assert.notInclude(JSON.stringify(state), body.text!);
    const trash = { kind: "organize", rooms: [room], action: "delete" } as const;
    assert.isTrue(yield* Effect.isFailure(c.command({ ...trash, emptyOnly: true })));
    yield* c.command(trash);
    assert.isTrue(yield* Effect.isFailure(c.saveDraft({ ...body, text: "旧对话" })));
    const reload = c.drafts.pipe(Stream.runHead, Effect.flatMap(Effect.fromOption));
    assert.deepEqual(yield* reload, [removed]);
    yield* c.command({ ...trash, action: "restore" });
    assert.deepEqual(yield* reload, [removed, body]);
    yield* c.command(trash);
    yield* c.command({ ...trash, action: "purge" });
    assert.deepEqual(yield* reload, [removed]);
    const sql = yield* SqlClient.SqlClient;
    assert.isEmpty(yield* sql`SELECT 1 FROM collaboration_drafts WHERE room=${room}`);
    assert.isTrue(yield* Effect.isFailure(c.saveDraft(body)));
  }).pipe(Effect.provide(db)),
);

it.effect("purges only a fully trashed idle selection and never deletes native history", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const c = yield* setup(() => Effect.succeed({ reply: "完成", invitations: [] }));
    yield* c.command({ kind: "create", room: other, projectId: "b" });
    yield* c.command(request);
    const before = yield* snapshot(c);
    assert.isNotEmpty(before.messages);
    const trash = { kind: "organize", action: "delete", rooms: [room] } as const;
    const purge = { ...trash, action: "purge", rooms: [other, room] } as const;
    yield* c.command(trash);
    assert.isTrue(yield* Effect.isFailure(c.command(purge)));
    yield* c.command({ ...trash, action: "restore" });
    assert.deepEqual((yield* snapshot(c)).messages, before.messages);
    yield* c.command({ ...trash, rooms: [other, room] });
    yield* sql`INSERT INTO collaboration_threads(room,person,thread_id) VALUES(${room},${supervisorId},'saved-native')`;
    yield* sql`INSERT INTO orchestration_v2_projection_threads(thread_id,project_id,title,default_provider,runtime_mode,interaction_mode,created_at,updated_at,payload_json)
      VALUES('saved-native','a','work','codex','approval-required','default','now','now','{}')`;
    yield* sql`INSERT INTO orchestration_v2_projection_runs(run_id,thread_id,ordinal,provider,status,requested_at,payload_json,provider_instance_id)
      VALUES('busy','saved-native',1,'codex','running','now','{}','codex')`;
    assert.isTrue(yield* Effect.isFailure(c.command(purge)));
    assert.lengthOf((yield* snapshot(c)).rooms, 2);
    yield* sql`UPDATE orchestration_v2_projection_runs SET status='completed' WHERE run_id='busy'`;
    yield* c.command(purge);
    assert.isEmpty((yield* snapshot(c)).rooms);
    assert.isEmpty(yield* sql`SELECT seq FROM collaboration_messages`);
    assert.isEmpty(yield* sql`SELECT id FROM collaboration_executions`);
    assert.isEmpty(yield* sql`PRAGMA foreign_key_check`);
    assert.lengthOf(
      yield* sql`SELECT 1 FROM orchestration_v2_projection_threads WHERE thread_id='saved-native'`,
      1,
    );
    assert.isTrue(yield* Effect.isFailure(c.command({ ...trash, action: "restore" })));
  }).pipe(Effect.provide(db)),
);

it.effect(
  "rejects busy batches and stale cleanup, preserving native threads and worktrees on restore",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const pending = yield* Deferred.make<void>();
      const finish = yield* Deferred.make<void>();
      const c = yield* setup(() =>
        Deferred.succeed(pending, undefined).pipe(
          Effect.andThen(Deferred.await(finish)),
          Effect.as({ reply: "已完成", invitations: [] }),
        ),
      );
      const create = { kind: "create", room: other, projectId: "b" } as const;
      yield* sql`UPDATE projection_projects SET archived_at='now' WHERE project_id='b'`;
      assert.isTrue(yield* Effect.isFailure(c.command(create)));
      yield* sql`UPDATE projection_projects SET archived_at=NULL WHERE project_id='b'`;
      yield* c.command(create);
      const remove = { kind: "organize", rooms: [other, room], action: "delete" } as const;
      yield* c.command(request);
      yield* Deferred.await(pending);
      assert.isTrue(yield* Effect.isFailure(c.command(remove)));
      yield* Deferred.succeed(finish, undefined);
      const idle = yield* snapshot(c);
      assert.isTrue(idle.rooms.every((r) => !r.deleted));
      assert.isTrue(yield* Effect.isFailure(c.command({ ...remove, emptyOnly: true })));
      yield* sql`INSERT INTO collaboration_threads(room,person,thread_id) VALUES(${room},${supervisorId},'native')`;
      yield* sql`INSERT INTO orchestration_v2_projection_threads(thread_id,project_id,title,default_provider,runtime_mode,interaction_mode,created_at,updated_at,payload_json)
      VALUES('native','a','work','codex','approval-required','default','2026-12-01','2026-12-01','{}')`;
      yield* sql`INSERT INTO orchestration_v2_projection_runs(run_id,thread_id,ordinal,provider,status,requested_at,payload_json,provider_instance_id)
      VALUES('held','native',1,'codex','queued','2026-12-01','{}','codex')`;
      assert.isTrue(yield* Effect.isFailure(c.command(remove)));
      yield* sql`UPDATE orchestration_v2_projection_runs SET status='completed' WHERE run_id='held'`;
      yield* sql`UPDATE collaboration_rooms SET worktree_path='/feature-one',branch='feature/one' WHERE id=${room}`;
      yield* sql`INSERT INTO orchestration_v2_projection_runtime_requests(runtime_request_id,thread_id,node_id,kind,status,created_at,payload_json)
      VALUES('awaiting','native','node','approval','pending','now','{}')`;
      assert.isTrue(yield* Effect.isFailure(c.command(remove)));
      yield* sql`UPDATE orchestration_v2_projection_runtime_requests SET status='resolved' WHERE runtime_request_id='awaiting'`;
      assert.isTrue(yield* Effect.isFailure(c.command({ ...remove, rooms: [room, "missing"] })));
      const before = yield* snapshot(c);
      assert.isFalse(before.rooms.find((r) => r.id === room)?.deleted);
      yield* c.command(remove);
      const trash = yield* snapshot(c);
      assert.isTrue(trash.rooms.every((r) => r.deleted));
      assert.isEmpty(trash.workThreads);
      assert.isEmpty(trash.messages);
      assert.isTrue(yield* Effect.isFailure(c.command({ ...request, requestId: other })));
      assert.deepEqual(
        yield* sql`SELECT archived_at,deleted_at FROM orchestration_v2_projection_threads WHERE thread_id='native'`,
        [{ archived_at: null, deleted_at: null }],
      );
      yield* c.command({ ...remove, action: "restore" });
      assert.deepEqual(yield* snapshot(c), before);
    }).pipe(Effect.provide(db)),
);

it.effect(
  "delivers one direct group message once per named member without dispatching a manager",
  () =>
    Effect.gen(function* () {
      const reached: string[] = [];
      const c = yield* setup((_text, _model, _project, _attachments, ctx) => {
        reached.push(ctx.person.name);
        return Effect.succeed({ reply: ctx.person.name + "独立处理", invitations: [] });
      });
      yield* c.command({ kind: "grant", enabled: true });
      const model = createModelSelection(ProviderInstanceId.make("codex"), "daily");
      for (const [id, name] of [
        [other, "接口工程师"],
        [secondaryId, "测试工程师"],
      ] as const) {
        yield* c.command({ kind: "save", profile: { ...invite, id, name, model } });
        yield* c.command({ kind: "member", room, person: id, join: true });
      }
      const multi = { ...request, to: other, recipients: [other, secondaryId, other] };
      assert.isTrue(
        yield* Effect.isFailure(c.command({ ...multi, recipients: [other, "absent"] })),
      );
      assert.isTrue(
        yield* Effect.isFailure(c.command({ ...multi, recipients: [other, supervisorId] })),
      );
      yield* c.command(multi);
      yield* c.command(multi);
      const state = yield* snapshot(c);
      assert.sameMembers(reached, ["接口工程师", "测试工程师"]);
      assert.lengthOf(state.executions, 2);
      const lines = state.messages.filter((m) => m.author === "user");
      assert.lengthOf(lines, 1);
      assert.equal(lines[0]?.body, "@接口工程师 @测试工程师 内部资料");
      assert.deepEqual(lines[0]?.recipients, [other, secondaryId]);
      assert.isTrue(
        state.executions.every((x) => x.source === lines[0]?.seq && x.state === "ended"),
      );
    }).pipe(Effect.provide(db)),
);

it.effect(
  "edits the author's display only and refreshes old messages in a paged subscription",
  () =>
    Effect.gen(function* () {
      const prompts: string[] = [];
      const c = yield* setup((prompt) => {
        prompts.push(prompt);
        return Effect.succeed({ reply: "回报", invitations: [] });
      });
      yield* c.command(request, "session-one", "desktop-bootstrap");
      const original = yield* snapshot(c);
      const [first, reply] = original.messages;
      assert.isUndefined(first!.recipient);
      const pull = yield* Stream.toPull(c.subscribe(room, {}, "desktop-bootstrap"));
      const originalView = (yield* pull)[0];
      assert.equal(originalView.messages[0]?.recipient, supervisorId);
      const edit = {
        kind: "editMessage",
        room,
        seq: first!.seq,
        text: "更正内容",
        revision: 0,
      } as const;
      assert.isTrue(yield* Effect.isFailure(c.command(edit, "different-session")));
      assert.isTrue(
        yield* Effect.isFailure(
          c.command({ ...edit, seq: reply!.seq }, "session-two", "desktop-bootstrap"),
        ),
      );
      yield* c.command(edit, "session-two", "desktop-bootstrap");
      const changed = (yield* pull)[0];
      assert.isFalse(changed.appendMessages);
      assert.equal(changed.messages[0]?.edits?.[0]?.text, edit.text);
      assert.equal(changed.messages[0]?.body, request.text);
      assert.deepEqual(changed.executions, original.executions);
      assert.isTrue(yield* Effect.isFailure(c.command(edit, "session-two", "desktop-bootstrap")));
      assert.lengthOf(prompts, 1);
      yield* c.command({ ...request, text: "继续", quote: first!.seq, requestId: other });
      const after = yield* snapshot(c);
      assert.equal(after.messages.at(-2)?.quote, first!.seq);
      assert.include(prompts[1], request.text);
      assert.notInclude(prompts[1], edit.text);
    }).pipe(Effect.provide(db)),
);

it.effect(
  "prioritizes an edited queued request without interrupting work or leaking canceled or waiting messages",
  () =>
    Effect.gen(function* () {
      const pending = yield* Deferred.make<void>();
      const finish = yield* Deferred.make<void>();
      const prompts: string[] = [];
      const c = yield* setup((prompt) =>
        Effect.gen(function* () {
          prompts.push(prompt);
          if (prompts.length === 1) {
            yield* Deferred.succeed(pending, undefined);
            yield* Deferred.await(finish);
          }
          return { reply: "完成", invitations: [] };
        }),
      );
      const current = c.subscribe(room).pipe(Stream.runHead, Effect.flatMap(Effect.fromOption));
      yield* c.command(request);
      yield* Deferred.await(pending);
      const first = (yield* current).messages[0]!;
      yield* c.command({ ...request, text: "稍后处理甲", requestId: room });
      yield* c.command({
        ...request,
        text: "原始内容乙",
        requestId: other,
        files: ["运费.txt"],
        quote: first.seq,
      });
      yield* c.command({ ...request, text: "丙已取消", requestId: secondaryId });
      const inbox = (yield* current).inbox;
      assert.lengthOf(inbox, 3);
      const [a, b, d] = inbox;
      const edit = {
        kind: "queueMessage",
        room,
        seq: b!,
        action: "edit",
        revision: 0,
        text: "优先处理乙",
      } as const;
      assert.isTrue(
        yield* Effect.isFailure(c.command({ ...edit, seq: first.seq, action: "cancel" })),
      );
      assert.isTrue(yield* Effect.isFailure(c.command(edit, "another-author")));
      yield* c.command(edit);
      assert.isTrue(yield* Effect.isFailure(c.command(edit)));
      assert.isTrue(yield* Effect.isFailure(c.command({ ...edit, action: "cancel" })));
      yield* c.command({ kind: "queueMessage", room, seq: d!, action: "cancel" });
      yield* c.command({ kind: "queueMessage", room, seq: b!, action: "next" });
      const queued = yield* current;
      assert.deepEqual(queued.inbox, [b!, a!]);
      assert.isTrue(queued.messages.find((m) => m.seq === d)?.canceled);
      assert.lengthOf(prompts, 1);
      yield* Deferred.succeed(finish, undefined);
      const final = yield* snapshot(c);
      assert.isEmpty(final.inbox);
      assert.lengthOf(prompts, 3);
      assert.include(prompts[1], "优先处理乙");
      assert.include(prompts[1], "运费.txt");
      assert.include(prompts[1], "引用 我");
      assert.notInclude(prompts[1], "稍后处理甲");
      assert.include(prompts[2], "稍后处理甲");
      for (const prompt of prompts) {
        assert.notInclude(prompt, "原始内容乙");
        assert.notInclude(prompt, "丙已取消");
      }
      assert.isTrue(yield* Effect.isFailure(c.command({ ...edit, action: "cancel" })));
      assert.deepEqual(final.messages.find((m) => m.seq === b)?.files, ["运费.txt"]);
    }).pipe(Effect.provide(db)),
);

it.effect(
  "forks only the selected prefix and remaps quotes without copying work or granting project access",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      let calls = 0;
      const c = yield* setup(() => {
        calls++;
        return Effect.succeed({ reply: "回报", invitations: [] });
      });
      yield* c.command({
        kind: "save",
        profile: { id: secondaryId, name: "小析", role: "分析", soul: "核对资料", model: null },
      });
      yield* c.command({ kind: "member", room, person: secondaryId, join: true });
      yield* c.command({ ...request, files: ["测试.txt"] });
      const initial = yield* snapshot(c);
      const first = initial.messages.find((m) => m.author === "user")!;
      yield* c.command({ ...request, text: "这里分支", requestId: other, quote: first.seq });
      const original = yield* snapshot(c);
      const point = original.messages.at(-2)!;
      yield* sql`UPDATE collaboration_rooms SET worktree_path='/feature-one',branch='feature/one',workspace_version=3 WHERE id=${room}`;
      const fork = { kind: "forkRoom", room, seq: point.seq, id: other } as const;
      assert.isTrue(yield* Effect.isFailure(c.command({ ...fork, seq: 9999 })));
      yield* c.command(fork);
      assert.isTrue(yield* Effect.isFailure(c.command(fork)));
      const branch = yield* snapshot(c, other);
      const details = branch.rooms.find((r) => r.id === other)!;
      assert.equal(details.manager, supervisorId);
      assert.equal(details.projectId, "a");
      assert.equal(details.branch, "feature/one");
      assert.equal(details.worktreePath, "/feature-one");
      assert.equal(details.workspaceVersion, 3);
      assert.isNull(details.origin);
      assert.equal(branch.messages.length, original.messages.length - 1);
      assert.isTrue(branch.messages.every((m) => m.copied && !m.recipient));
      const copied = branch.messages.find((m) => m.body === first.body)!;
      assert.notEqual(copied.seq, first.seq);
      assert.equal(copied.originalText, first.originalText);
      assert.deepEqual(copied.files, ["测试.txt"]);
      assert.equal(branch.messages.at(-1)?.quote, copied.seq);
      assert.equal(branch.scopes[0]?.access, "brief");
      assert.isFalse(branch.scopes[0]?.messages);
      assert.isFalse(branch.scopes[0]?.images);
      assert.isEmpty(branch.plans);
      assert.isEmpty(branch.inbox);
      assert.isEmpty(branch.workThreads);
      assert.isEmpty(branch.executions);
      assert.equal(calls, 2);
      assert.isTrue(
        yield* Effect.isFailure(
          c.command({
            kind: "editMessage",
            room: other,
            seq: copied.seq,
            revision: 0,
            text: "不能修改副本",
          }),
        ),
      );
    }).pipe(Effect.provide(db)),
);

it.effect(
  "rechecks all named members before releasing a queued quote after its permissions change",
  () =>
    Effect.gen(function* () {
      const entered = yield* Deferred.make<void>();
      const finish = yield* Deferred.make<void>();
      let delivered = 0;
      const c = yield* setup((_text, _model, _project, _attachments, ctx) =>
        Effect.gen(function* () {
          if (ctx.manager) {
            yield* Deferred.succeed(entered, undefined);
            yield* Deferred.await(finish);
          } else delivered++;
          return { reply: "完成", invitations: [] };
        }),
      );
      yield* c.command({ kind: "grant", enabled: true });
      for (const [id, name] of [
        [other, "前端"],
        [secondaryId, "后端"],
      ] as const) {
        yield* c.command({ kind: "save", profile: { ...invite, name, id, model: null } });
        yield* c.command({ kind: "member", room, person: id, join: true });
      }
      yield* c.command(request);
      yield* Deferred.await(entered);
      const current = c.subscribe(room).pipe(Stream.runHead, Effect.flatMap(Effect.fromOption));
      const state = yield* current;
      yield* c.command({
        ...request,
        to: other,
        requestId: room,
        recipients: [other, secondaryId],
        quote: state.messages.at(-1)!.seq,
      });
      const queued = yield* current;
      const seq = queued.inbox[0]!;
      yield* c.command({
        kind: "queueMessage",
        room,
        seq,
        action: "edit",
        revision: 0,
        text: "请一起核对",
      });
      yield* c.command({
        kind: "scope",
        room,
        scope: { ...state.scopes.find((s) => s.person === secondaryId)!, messages: false },
      });
      yield* Deferred.succeed(finish, undefined);
      const result = yield* snapshot(c);
      assert.equal(delivered, 0);
      assert.isEmpty(result.inbox);
      assert.include(result.messages.at(-1)?.body, "权限已变化");
      assert.deepEqual(result.messages.find((line) => line.seq === seq)?.recipients, [
        other,
        secondaryId,
      ]);
    }).pipe(Effect.provide(db)),
);
