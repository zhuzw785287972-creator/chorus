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
import { CollaborationError, supervisorId } from "@t3tools/contracts/collaboration";
import * as Sqlite from "../persistence/Sqlite.ts";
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
const setup = Effect.fn("setup")(function* (ask: Parameters<typeof makeCompany>[0]) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT OR IGNORE INTO projection_projects (project_id,title,workspace_root,scripts_json,created_at,updated_at)
  VALUES ('a','alpha','/a','[]','2026-12-01','2026-12-01'),('b','beta','/b','[]','2026-12-01','2026-12-01')`;
  const company = yield* makeCompany(ask);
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
    const c = yield* setup(() => Effect.succeed(steps.shift()!));
    const manager = (yield* snapshot(c)).profiles[0]!;
    yield* c.command({ kind: "save", profile: { ...manager, name: "研发 主管" } });
    yield* c.command({ kind: "grant", enabled: true });
    yield* c.command(request);
    const s = yield* snapshot(c);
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
      let managers = 0;
      const c = yield* setup((prompt, model, _project, _images, ctx) =>
        Effect.gen(function* () {
          if (ctx.manager)
            return ++managers === 1 ? decision : { reply: "主管回应", invitations: [] };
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
      assert.equal(managers, 3);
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
it.effect("binds grant, roster, plan authors and membership to the chosen supervisor", () =>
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
    const original = (yield* snapshot(c)).profiles[0]!;
    yield* c.command({ kind: "grant", enabled: true });
    const second = { ...original, id: secondaryId, name: "第二主管", lead: true };
    yield* c.command({ kind: "save", profile: second });
    yield* c.command({ kind: "create", projectId: "b", room: other, manager: secondaryId });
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
        makeCompany((prompt, _model, _project, _files, ctx) => {
          calls.push(ctx.manager ? "manager" : "employee");
          assert.include(prompt, "蓝色凭证739");
          return Effect.succeed({ reply: "已收到", invitations: [] });
        });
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
