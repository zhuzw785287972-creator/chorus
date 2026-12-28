import type { UsageEntry } from "@t3tools/contracts/collaboration";
import { expect, it } from "vite-plus/test";
import { collaborationUsage } from "./collaborationUsage.ts";

const complete = {
  usageScope: "main_agent",
  usageStatus: "complete",
  hasSubagents: false,
  inputTokens: 100,
  cachedInputTokens: 80,
  outputTokens: 21,
  reasoningTokens: 7,
} as const;
const receipt = { id: "first", instanceId: "codex", model: "model-a", usage: complete };
const entry: UsageEntry = {
  id: "run",
  room: "room",
  title: "首轮",
  projectId: "project",
  project: "项目",
  global: false,
  person: "one",
  name: "开发",
  mode: "edit",
  created: "2026-12-26T00:00:00.000Z",
  state: "ended",
  source: 3,
  receipts: [receipt],
};

it("counts each receipt once, including retries, without adding reasoning or averaging hit rates", () => {
  const second = {
    ...receipt,
    id: "second",
    model: null,
    usage: { ...complete, inputTokens: 300, cachedInputTokens: 0, models: ["model-b"] },
  };
  const entries = [
    { ...entry, receipts: [receipt, second] },
    { ...entry, id: "overlap" },
    {
      ...entry,
      id: "local",
      receipts: [{ ...receipt, id: "cmd", usage: { ...complete, localCommand: true } }],
    },
  ];
  const result = collaborationUsage(entries, "model");
  expect(result.total).toEqual({
    input: 400,
    output: 42,
    uncached: 320,
    hitRate: 0.2,
    incomplete: 0,
  });
  expect(result.rows.map((row) => row.key)).toEqual(["model-a", "model-b"]);
  expect(collaborationUsage(entries, "turn").rows).toHaveLength(2);
});

it("keeps missing, partial and zero usage distinct and suppresses rates when cache data is absent", () => {
  const entries: UsageEntry[] = [
    entry,
    { ...entry, id: "empty", receipts: [] },
    {
      ...entry,
      id: "partial",
      receipts: [
        {
          ...receipt,
          id: "p",
          usage: {
            usageScope: "main_agent",
            usageStatus: "partial",
            hasSubagents: false,
            outputTokens: 0,
          },
        },
      ],
    },
    {
      ...entry,
      id: "unknown",
      receipts: [{ ...receipt, id: "u", usage: { ...complete, cachedInputTokens: undefined } }],
    },
    {
      ...entry,
      id: "zero",
      receipts: [
        { ...receipt, id: "z", usage: { ...complete, inputTokens: 0, cachedInputTokens: 0 } },
      ],
    },
  ];
  const { total, rows } = collaborationUsage(entries, "turn");
  expect(total).toEqual({ input: 200, output: 63, uncached: null, hitRate: null, incomplete: 3 });
  expect(rows[1]?.stats).toEqual({
    input: null,
    output: null,
    uncached: null,
    hitRate: null,
    incomplete: 1,
  });
  expect(rows[2]?.stats).toMatchObject({ input: null, output: 0 });
  expect(rows[4]?.stats).toMatchObject({ input: 0, uncached: 0, hitRate: null, incomplete: 0 });
});

it("uses stable agent and project ids, local execution dates and one bucket for a multi-model turn", () => {
  const entries = [
    entry,
    {
      ...entry,
      id: "2",
      person: "two",
      projectId: "other",
      created: "2026-12-29T00:00:00.000Z",
      receipts: [{ ...receipt, id: "2", model: null, usage: { ...complete, models: ["a", "b"] } }],
    },
  ];
  expect(collaborationUsage(entries, "agent").rows.map((row) => row.key)).toEqual(["one", "two"]);
  expect(collaborationUsage(entries, "project").rows.map((row) => row.key)).toEqual([
    "project",
    "other",
  ]);
  expect(collaborationUsage(entries, "day").rows).toHaveLength(2);
  expect(collaborationUsage(entries, "model").rows[1]).toMatchObject({
    key: "a、b",
    stats: { input: 100 },
  });
});
