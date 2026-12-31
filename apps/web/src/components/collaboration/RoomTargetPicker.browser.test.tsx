import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import "~/index.css";
import { render } from "../../../test/render";
import { RoomTargetPicker, projectTargets, type TargetChoice } from "./RoomTargetPicker";
import type { Room } from "./roomSections";

const now = "2026-01-01T00:00:00.000Z";
function project(title: string): EnvironmentProject {
  return {
    environmentId: EnvironmentId.make("local"),
    id: ProjectId.make(title),
    title,
    workspaceRoot: "/work/" + title,
    scripts: [],
    createdAt: now,
    updatedAt: now,
    defaultModelSelection: null,
  };
}
const alpha = project("alpha");
const beta = project("beta");
const base: Room = {
  id: "one",
  manager: "lead",
  projectId: alpha.id,
  global: false,
  title: "已有会话",
  worktreePath: null,
  branch: "main",
  model: null,
  workspaceVersion: 0,
  lastAt: null,
  lastSeq: 2,
};
const linked: Room = {
  ...base,
  id: "two",
  origin: "source",
  title: "运费调整",
  worktreePath: "/work/alpha.worktrees/feature",
};

const button = (name: string) => page.getByRole("button", { name, exact: true });
function fixture(authorized = true, destination?: string) {
  const choose = vi.fn(async (_choice: TargetChoice) => true);
  const grant = vi.fn();
  const catalog = projectTargets([alpha, beta], [base, linked], "source", "lead", destination);
  const picker = (
    <RoomTargetPicker
      catalog={catalog}
      destination={destination}
      authorized={authorized}
      disabled={false}
      choose={choose}
      grant={grant}
      addProject={() => {}}
    />
  );
  return { choose, grant, picker };
}

it("limits links to live project chats owned by this assistant, keeping archived links for removal only", () => {
  const catalog = projectTargets(
    [alpha, { ...beta, archivedAt: now }],
    [
      base,
      linked,
      { ...base, id: "three", manager: "another" },
      { ...base, id: "four", origin: "different" },
      { ...base, id: "five", archived: true },
      { ...linked, id: "six", deleted: true },
      { ...base, id: "seven", global: true },
      { ...linked, id: "eight", projectId: beta.id },
      { ...linked, id: "nine", archived: true },
    ],
    "source",
    "lead",
    "eight",
  );
  expect(catalog.target).toBeUndefined();
  expect(catalog.available).toEqual([alpha]);
  expect(catalog.choices.get(alpha.id)).toEqual([base]);
  expect(catalog.linked.map(({ room }) => room.id)).toEqual(["two", "eight", "nine"]);
});

it("chooses an unlinked room, switches project for creation, and targets the current worktree", async () => {
  const { picker, choose } = fixture();
  await using _screen = await render(picker);
  await button("Linked projects").click();
  await button("Link chat · 已有会话").click();
  expect(choose).toHaveBeenCalledExactlyOnceWith({ kind: "link", id: base.id });
  await button("Linked projects").click();
  await page.getByRole("combobox").click();
  await page.getByRole("option", { name: /beta/ }).click();
  await expect.element(button("Link chat · 已有会话")).not.toBeInTheDocument();
  await button("Create and link").click();
  expect(choose).toHaveBeenLastCalledWith({ kind: "create", projectId: beta.id });
  await button("Linked projects").click();
  const use = button("Target chat · alpha / 运费调整");
  await expect.element(page.getByText(linked.worktreePath!, { exact: true })).toBeVisible();
  await use.click();
  expect(choose).toHaveBeenLastCalledWith({ kind: "use", id: linked.id });
});

it("returns to automatic routing without removing the link", async () => {
  const { picker, choose } = fixture(true, linked.id);
  await using _screen = await render(picker);
  await expect.element(button("Linked projects")).toHaveTextContent("alpha / 运费调整");
  await button("Linked projects").click();
  await button("Auto-detect projects").click();
  expect(choose).toHaveBeenCalledExactlyOnceWith({ kind: "auto" });
});

it("permits unlink after revocation, blocking creation, binding, and targeted dispatch", async () => {
  const { picker, choose, grant } = fixture(false);
  await using _screen = await render(picker);
  await button("Linked projects").click();
  for (const name of [
    "Create and link",
    "Link chat · 已有会话",
    "Target chat · alpha / 运费调整",
  ]) {
    await expect.element(button(name)).toBeDisabled();
  }
  await button("Unlink · alpha / 运费调整").click();
  expect(choose).toHaveBeenCalledExactlyOnceWith({ kind: "unlink", id: linked.id });
  await button("Linked projects").click();
  await button("Manage permissions").click();
  expect(grant).toHaveBeenCalledOnce();
});
