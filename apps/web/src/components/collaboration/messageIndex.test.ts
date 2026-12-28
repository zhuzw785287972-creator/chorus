import { type CollaborationState, type Execution } from "@t3tools/contracts/collaboration";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { createModelSelection } from "@t3tools/shared/model";
import { expect, it } from "vite-plus/test";
import { indexGroupMessages } from "./messageIndex";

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
