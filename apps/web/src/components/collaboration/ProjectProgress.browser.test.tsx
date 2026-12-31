import type { CollaborationState, Plan } from "@t3tools/contracts/collaboration";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import "~/index.css";
import { render } from "../../../test/render";
import { linkedProgress, ProgressButton } from "./ProjectProgress";
import { PendingPlans } from "./Proposals";
import type { Room } from "./roomSections";

const room: Room = {
  id: "a",
  title: "需求评估",
  manager: "lead",
  origin: "global",
  projectId: "project",
  worktreePath: null,
  branch: "main",
  workspaceVersion: 0,
  lastAt: null,
  model: null,
};
const run: NonNullable<CollaborationState["linkedExecutions"]>[number] = {
  room: "a",
  queueOnly: false,
  stopping: false,
  execution: {
    id: "first",
    person: "one",
    name: "开发",
    source: 8,
    mode: "edit",
    state: "running",
    runId: "handle",
    created: "",
    updated: "",
  },
};
const plan: Plan = {
  seq: 45,
  version: 1,
  room: "b",
  manager: "lead",
  project: "other",
  root: "/src",
  target: "/dev",
  baseline: "initial",
  head: "baseline",
  digest: "signature",
  title: "运费规则",
  body: "报价保持一致",
  files: ["freight.ts"],
  acceptance: "下单正确",
  sources: [41],
  approval: null,
  approvedAt: null,
  revoked: null,
  replacedBy: null,
};
const source = {
  room: "global",
  enabled: true,
  active: ["a", "remote"],
  rooms: [
    { ...room, id: "global", global: true, origin: null },
    { ...room, id: "other", global: true, origin: null },
    { ...room, id: "unrelated", origin: "other" },
    { ...room, id: "old", deleted: true },
    { ...room, id: "idle" },
    room,
    { ...room, id: "b", title: "运费确认", pending: 1 },
  ],
  linkedExecutions: [run, { ...run, room: "unrelated" }, { ...run, room: "old" }],
  linkedInboxes: [
    { room: "a", source: 20 },
    { room: "old", source: 21 },
  ],
};
const progress = linkedProgress(source, [{ seq: 90, plan }], true);

it("counts pending items once, promotes active rooms and isolates the current global conversation", () => {
  expect(progress.map((p) => [p.room.id, p.count, p.runs.length, p.inbox.length, p.busy])).toEqual([
    ["b", 1, 0, 0, false],
    ["a", 0, 1, 1, true],
    ["idle", 0, 0, 0, false],
  ]);
  expect(linkedProgress({ ...source, room: "other" }, [], true).map((p) => p.room.id)).toEqual([
    "unrelated",
  ]);
});

it("opens the global pending list and follows its local mirror instead of the project message", async () => {
  const open = vi.fn();
  const jump = vi.fn();
  await using _screen = await render(
    <>
      <ProgressButton progress={progress} onClick={open} expanded={true} />
      <PendingPlans pending={progress[0]!.plans} jump={jump} />
    </>,
  );
  const button = page.getByRole("button", { name: "Project progress" });
  await expect.element(button).toHaveTextContent("Project progressPending approval 1");
  await button.click();
  expect(open).toHaveBeenCalledOnce();
  await page.getByRole("button", { name: /运费规则/ }).click();
  expect(jump).toHaveBeenCalledWith(90);
});

it("hides controls when access is revoked, the room changed manager or is archived", () => {
  const view = (changes: Partial<Room>, enabled = true, operate = true) =>
    linkedProgress(
      { ...source, enabled, rooms: [source.rooms[0]!, { ...room, ...changes }] },
      [],
      operate,
    )[0];
  expect(view({})?.canAdjust).toBe(true);
  expect(view({ manager: "other" })?.canAdjust).toBe(false);
  expect(view({ archived: true })?.canAdjust).toBe(false);
  expect(view({ deleted: true })).toBeUndefined();
  expect(view({ origin: null })).toBeUndefined();
  expect(view({}, false)?.canAdjust).toBe(false);
  expect(view({}, true, false)?.canAdjust).toBe(false);
});

it("only offers live executions and retains server queue and stopping restrictions", () => {
  const active = linkedProgress(
    {
      ...source,
      linkedExecutions: [
        { ...run, queueOnly: true, stopping: true },
        { ...run, execution: { ...run.execution, id: "done", state: "ended" } },
      ],
    },
    [],
    true,
  );
  const project = active.find((p) => p.room.id === "a")!;
  expect(project.runs).toHaveLength(1);
  expect(project.runs[0]).toMatchObject({
    room: "a",
    execution: { id: "first", source: 8 },
    stopping: true,
    queueOnly: true,
  });
  expect(project.inbox).toEqual([{ room: "a", source: 20 }]);
});
