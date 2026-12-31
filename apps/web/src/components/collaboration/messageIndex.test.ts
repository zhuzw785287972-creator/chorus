import { type CollaborationState, type Execution } from "@t3tools/contracts/collaboration";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { createModelSelection } from "@t3tools/shared/model";
import { expect, it } from "vite-plus/test";
import { mSource } from "gt-react";
import { indexGroupMessages } from "./messageIndex";
import { workReports } from "./WorkThreadContext";

const run: Execution = {
  id: "first",
  name: "分析",
  person: "a",
  source: 3,
  parent: null,
  replaces: null,
  rationale: null,
  threadId: "worktree-a",
  runId: "one",
  mode: "read",
  plan: null,
  capture: null,
  instruction: "",
  access: "selected",
  materials: [],
  ruleVersion: null,
  requested: createModelSelection(ProviderInstanceId.make("local"), "sample"),
  sent: null,
  actual: null,
  state: "ended",
  created: "",
  updated: "",
  result: 5,
  reason: null,
  files: [],
  workspace: "",
  evidence: null,
  revision: null,
  receipts: [],
};
const before = {
  seq: 1,
  at: "",
  author: "user",
  name: "我",
  body: "之前的决定",
  quote: null,
  files: [],
};
const state: CollaborationState = {
  enabled: true,
  checklist: null,
  plans: [],
  executions: [run],
  updates: [],
  inbox: [],
  company: "研发",
  departments: [],
  workThreads: [
    { person: "a", threadId: "worktree-a", current: false },
    { person: "a", threadId: "worktree-b", current: true },
  ],
  responders: [],
  profiles: [],
  permissions: [],
  rules: [],
  scopes: [],
  rooms: [],
  members: [],
  active: [],
  room: "room",
  messages: [{ ...before, seq: 100, body: "引用", quote: 1 }],
  relatedMessages: [before],
};

it("keeps quote previews separate from visible positions until history arrives", () => {
  const latest = indexGroupMessages(state);
  expect(latest.messages.get(1)).toBe(before);
  expect(latest.positions.has(1)).toBe(false);
  expect(latest.positions.get(100)).toBe(0);
  const expanded = indexGroupMessages({ ...state, messages: [before, ...state.messages] });
  expect(expanded.positions.get(1)).toBe(0);
  expect(expanded.positions.get(100)).toBe(1);
});

it("matches reports to their original checkout and keeps current and pending member links distinct", () => {
  const next = { ...run, id: "second", runId: "two", threadId: "worktree-b", result: 9 };
  const supervisor = { ...run, id: "lead", person: "lead", mode: "supervisor", result: 3 };
  const executions = [supervisor, run, next];
  const index = indexGroupMessages({ ...state, executions });
  expect(index.jobs.get(3)).toEqual([run, next]);
  expect(index.currentThreads.has("worktree-a")).toBe(false);
  expect(index.currentThreads.has("worktree-b")).toBe(true);
  expect(index.workThread("a", 5)).toBe("worktree-a");
  expect(index.workThread("a", 9)).toBe("worktree-b");
  expect(index.workThread("a", 2)).toBe("worktree-a");
  expect(index.workThread("a")).toBe("worktree-b");
  const queued = indexGroupMessages({
    ...state,
    executions: [
      ...executions,
      { ...run, id: "pending", state: "queued", threadId: null, result: null },
    ],
  });
  expect(queued.workThread("a")).toBeNull();
  expect(queued.workThread("a", 9)).toBe("worktree-b");
});

const plan = {
  seq: 45,
  version: 1,
  room: "project",
  manager: "lead",
  project: "distribution",
  root: "/distribution",
  target: "/delivery",
  baseline: "baseline",
  head: "revision",
  digest: "digest",
  title: "运费规则",
  body: "报价保持一致",
  files: ["freight.ts"],
  acceptance: "下单正确",
  sources: [41],
  approval: null,
  approvedAt: null,
  revoked: null,
  replacedBy: null,
} as const;
const relay = {
  origin: "room",
  room: plan.room,
  seq: 100,
  target: plan.seq,
  kind: "reply",
  plan,
} as const;

it("localizes linked approval records, never a matching typed message or an Agent reply", () => {
  const approved = { ...plan, approval: 46, revoked: 47 };
  const action = {
    ...before,
    seq: 46,
    quote: plan.seq,
    body: "确认《运费规则》v1，仅按本版范围开始开发。",
  };
  const project = indexGroupMessages({ ...state, room: "project", plans: [approved] });
  const expected =
    "Approved “运费规则” v1. Start development within the scope of this version only.";
  expect(project.messageText(action, mSource)).toBe(expected);
  expect(project.messageText({ ...action, seq: 98 }, mSource)).toBe(action.body);
  expect(project.messageText({ ...action, author: "qa" }, mSource)).toBe(action.body);
  expect(project.messageText({ ...action, edits: [{ text: "手动修改", at: "" }] }, mSource)).toBe(
    "手动修改",
  );
  expect(
    project.messageText({ ...action, seq: 47, body: "撤销《运费规则》v1 的开发授权。" }, mSource),
  ).toBe("Revoked development approval for “运费规则” v1.");
  const global = indexGroupMessages({
    ...state,
    relays: [
      { ...relay, plan: approved },
      { origin: "room", room: plan.room, seq: 103, target: 46, kind: "approval" },
    ],
  });
  expect(global.messageText({ ...action, seq: 103, quote: relay.seq }, mSource)).toBe(expected);
});

it("anchors a relayed proposal to the global message but approves its original project version", () => {
  const data = { ...state, relays: [relay] };
  const global = indexGroupMessages(data);
  expect(global.plans.get(100)).toBe(plan);
  expect(global.plans.has(45)).toBe(false);
  expect(global.pending).toEqual([{ seq: 100, plan }]);
  expect(global.approvalTarget()).toBe(plan);
  expect(global.approvalTarget(45)).toBeUndefined();
  expect(global.approvalTarget(100)).toBe(plan);
  const project = indexGroupMessages({ ...data, room: "project", plans: [plan] });
  expect(project.pending).toEqual([{ seq: 45, plan }]);
  expect(project.plans.has(100)).toBe(false);
  expect(project.approvalTarget()).toBe(plan);
});

it("requires a specific reply when projects overlap or the global conversation has moved on", () => {
  const another = { ...plan, room: "project-2", seq: 88 };
  const global = indexGroupMessages({
    ...state,
    relays: [relay, { ...relay, seq: 93, room: another.room, target: 88, plan: another }],
  });
  expect(global.approvalTarget()).toBeUndefined();
  expect(global.approvalTarget(93)).toBe(another);
  const later = indexGroupMessages({
    ...state,
    relays: [relay],
    messages: [...state.messages, { ...before, seq: 101 }],
  });
  expect(later.approvalTarget()).toBeUndefined();
  expect(later.approvalTarget(100)).toBe(plan);
  for (const change of [{ approval: 110 }, { revoked: 110 }, { replacedBy: 110 }]) {
    const updated = indexGroupMessages({
      ...state,
      relays: [{ ...relay, plan: { ...plan, ...change } }],
    });
    expect(updated.pending).toHaveLength(0);
    expect(updated.approvalTarget(100)).toBeUndefined();
  }
});

it("places the delivery button on its own final report, with a proposal fallback for older servers", () => {
  const approved = { ...plan, approval: 110 };
  const result = {
    origin: "room",
    room: "project",
    seq: 120,
    target: 119,
    kind: "reply" as const,
    resultOf: plan.seq,
  };
  const relays = [{ ...relay, plan: approved }, result];
  const messages = [...state.messages, { ...before, seq: 120, author: "lead" }];
  const global = indexGroupMessages({ ...state, messages, relays });
  expect([...global.deliveries]).toEqual([[120, 100]]);
  expect([...indexGroupMessages({ ...state, relays }).deliveries]).toEqual([[100, 100]]);
  expect([
    ...indexGroupMessages({
      ...state,
      messages,
      relays: [relays[0]!, { ...result, room: "another" }],
    }).deliveries,
  ]).toEqual([[100, 100]]);
  const project = indexGroupMessages({
    ...state,
    room: plan.room,
    messages,
    plans: [approved],
    executions: [{ ...run, mode: "supervisor", plan: plan.seq, result: 120 }],
  });
  expect([...project.deliveries]).toEqual([[120, plan.seq]]);
});

it("attributes a supervisor continuation to the matching agents without replaying the user request", () => {
  const first = {
    ...run,
    mode: "supervisor" as const,
    id: "super1",
    source: 1,
    result: 3,
    person: "lead",
    threadId: "super",
  };
  const second = { ...first, id: "super2", result: 7 };
  const other = { ...first, id: "another", source: 2, result: 11 };
  const a = { ...run, parent: first.id };
  const b = { ...a, id: "second", person: "b", name: "测试", result: 6 };
  const group = indexGroupMessages({
    ...state,
    executions: [first, a, b, other, second],
    messages: [
      { ...before, author: "a", seq: 5, body: "分析结果" },
      { ...before, author: "b", seq: 6, body: "测试结果" },
    ],
  });
  const reports = workReports([first, other, second], group);
  expect([...reports.keys()]).toEqual([second.id]);
  expect(reports.get(second.id)?.map((r) => r.body)).toEqual(["分析结果", "测试结果"]);
  expect(
    workReports(
      [first, second],
      indexGroupMessages({ ...state, executions: [first, a, b, second] }),
    ).size,
  ).toBe(0);
  expect(workReports([first, { ...second, replaces: first.id }], group).size).toBe(0);
});

it("ties live replies and the next suggestion to the active worktree and last published run", () => {
  const room = {
    id: "room",
    manager: "a",
    title: "对话",
    projectId: "project",
    worktreePath: null,
    branch: null,
    workspaceVersion: 1,
    lastAt: null,
    model: run.requested,
  };
  const reply: Execution = { ...run, mode: "supervisor", threadId: "worktree-b" };
  const data: CollaborationState = {
    ...state,
    liveReplies: true,
    rooms: [room],
    messages: [{ ...before, seq: 5, author: "a" }],
    executions: [reply],
  };
  expect(indexGroupMessages(data).suggestionThread?.latestRun.runId).toBe("one");
  expect(indexGroupMessages({ ...data, active: ["room"] }).suggestionThread).toBeUndefined();
  expect(
    indexGroupMessages({ ...data, messages: [...data.messages, { ...before, seq: 6 }] })
      .suggestionThread,
  ).toBeUndefined();
  expect(
    indexGroupMessages({
      ...data,
      rooms: [{ ...room, model: { ...run.requested, model: "other" } }],
    }).suggestionThread,
  ).toBeUndefined();
  expect(
    indexGroupMessages({ ...data, executions: [{ ...reply, threadId: "worktree-a" }] })
      .suggestionThread,
  ).toBeUndefined();
  const active = {
    ...data,
    executions: [
      { ...reply, state: "running" as const },
      { ...run, state: "running" as const, id: "old" },
    ],
  };
  expect(indexGroupMessages(active).suggestionThread).toBeUndefined();
  expect(indexGroupMessages(active).liveReplies.map((r) => r.input)).toEqual([
    { room: "room", execution: "first", runId: "one" },
  ]);
  expect(indexGroupMessages({ ...active, liveReplies: false }).liveReplies).toEqual([]);
});
