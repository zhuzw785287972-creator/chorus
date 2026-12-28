import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "~/index.css";
import { render } from "../../../test/render";
import { RoomList } from "./RoomList";
import { projectRemovalBlock, roomSections, unusedRoom, type Room } from "./roomSections";

const base: Room = {
  id: "one",
  manager: "lead",
  projectId: "scratch",
  global: true,
  title: "第一条对话",
  worktreePath: "/scratch/one",
  branch: null,
  model: null,
  workspaceVersion: 0,
  lastAt: null,
  lastSeq: 2,
};
const rooms: Room[] = [
  base,
  { ...base, id: "two", title: "第二条对话", lastSeq: 3, unread: true },
  { ...base, id: "three", title: "历史对话", archived: true },
  { ...base, id: "four", title: "删除对话", deleted: true },
  { ...base, id: "empty", title: "空白对话", empty: true, lastSeq: 0 },
  { ...base, id: "draft", title: "草稿对话", empty: true, lastSeq: 0 },
];
function fixture(list = rooms) {
  const send = vi.fn(async () => true);
  const select = vi.fn();
  const sidebar = (
    <RoomList
      state={{
        data: { rooms: list, active: [] },
        room: "one",
        projects: [],
        connected: true,
        operate: true,
        environmentId: EnvironmentId.make("local"),
        collapsed: [],
        setCollapsed: () => {},
        addProject: () => {},
        open: () => {},
        create: async () => {},
        send,
        selectRoom: select,
        draftRef: { current: { draft: { text: "草稿", files: [] } } },
      }}
    />
  );
  return { sidebar, send, select };
}

const button = (name: string) => page.getByRole("button", { name, exact: true });
const item = (name: string) => page.getByRole("menuitem", { name, exact: true });

it("offers one entry per pending plan and jumps to the linked global message or the local original", async () => {
  const { sidebar, select } = fixture([
    { ...base, pending: 1 },
    {
      ...base,
      id: "project",
      global: false,
      origin: base.id,
      pending: 2,
      approvals: [
        { title: "运费", seq: 19, mirror: 21 },
        { title: "结算", seq: 26, mirror: null },
      ],
    },
  ]);
  await using _screen = await render(sidebar);
  await button("待我确认 (2)").click();
  await page.getByRole("menuitem", { name: /运费/ }).click();
  expect(select).toHaveBeenLastCalledWith("one", 21);
  await button("待我确认 (2)").click();
  await page.getByRole("menuitem", { name: /结算/ }).click();
  expect(select).toHaveBeenLastCalledWith("project", 26);
});

it("opens the same native action menu from the row, its button and the keyboard", async () => {
  const { sidebar, send } = fixture();
  await using _screen = await render(sidebar);
  await button("第一条对话").click({ button: "right" });
  await item("重命名…").click();
  await page.getByRole("textbox", { name: "会话名称" }).fill("新名称");
  await userEvent.keyboard("{Enter}");
  expect(send).toHaveBeenCalledExactlyOnceWith({
    kind: "organize",
    rooms: ["one"],
    action: "rename",
    value: "新名称",
  });
  await button("会话操作 · 第二条对话").click();
  await item("标为已读").click();
  expect(send).toHaveBeenLastCalledWith({
    kind: "organize",
    rooms: ["two"],
    action: "read",
    through: 3,
  });
  button("第一条对话").element().focus();
  await userEvent.keyboard("{Shift>}{F10}{/Shift}");
  await item("置顶").click();
  expect(send).toHaveBeenLastCalledWith({ kind: "organize", rooms: ["one"], action: "pin" });
});

it("keeps deletion cancelable, restores a deleted room and limits cleanup to rooms with no draft", async () => {
  const { sidebar, send, select } = fixture();
  await using _screen = await render(sidebar);
  await button("会话操作 · 第一条对话").click();
  await item("移至回收站…").click();
  await button("取消").click();
  expect(send).not.toHaveBeenCalled();
  await button("管理会话").click();
  await item("清理空白会话…").click();
  await button("移至回收站").click();
  expect(send).toHaveBeenCalledExactlyOnceWith({
    kind: "organize",
    rooms: ["empty"],
    action: "delete",
    emptyOnly: true,
  });
  await button("管理会话").click();
  await item("回收站 (1)").click();
  await button("恢复会话 · 删除对话").click();
  expect(send).toHaveBeenLastCalledWith({ kind: "organize", rooms: ["four"], action: "restore" });
  expect(select).not.toHaveBeenCalled();
});

it("keeps archived and deleted rooms out of batch operations", async () => {
  const { sidebar, send } = fixture();
  await using _screen = await render(sidebar);
  await button("管理会话").click();
  await item("多选会话").click();
  await page.getByRole("checkbox", { name: "全选" }).click();
  await button("批量操作 (4)").click();
  await item("移至分组…").click();
  await page.getByRole("combobox", { name: "分组名称" }).fill("待整理");
  await button("保存").click();
  expect(send).toHaveBeenCalledExactlyOnceWith({
    kind: "organize",
    rooms: ["one", "two", "empty", "draft"],
    action: "group",
    value: "待整理",
  });
});

it("preserves activity order within each section and only reuses pristine drafts", () => {
  const waiting = { ...base, id: "later", snoozedUntil: "2026-12-29T10:00:00Z" };
  const ordered = [base, waiting, { ...base, id: "working" }, { ...base, id: "pin", pinned: true }];
  const active = new Set(["working"]);
  const before = roomSections(ordered, active, true, Date.parse("2026-12-29T09:00:00Z"));
  expect(before.working.map((r) => r.id)).toEqual(["working"]);
  expect(before.snoozed).toEqual([waiting]);
  expect(before.pinned.map((r) => r.id)).toEqual(["pin"]);
  const after = roomSections(ordered, active, false, Date.parse("2026-12-29T10:00:00Z"));
  expect(after.active.map((r) => r.id)).toEqual(["one", "later", "working"]);
  const empty = { ...base, global: false, empty: true, worktreePath: null };
  expect(unusedRoom(empty, [])).toBe(true);
  expect(unusedRoom(empty, [], { text: "", files: [new File(["x"], "pending.png")] })).toBe(false);
  expect(unusedRoom(empty, ["one"])).toBe(false);
  expect(unusedRoom({ ...empty, worktreePath: "/other" }, [])).toBe(false);
});

it("skips only discarded, unused rooms when checking a project for removal", () => {
  const room = {
    ...base,
    global: false,
    worktreePath: null,
    lastSeq: 0,
    empty: true,
    deleted: true,
  };
  const check = (other: Partial<Room>, draft = "") =>
    projectRemovalBlock(
      room.projectId,
      {
        rooms: [{ ...base, projectId: "elsewhere" }, room, { ...room, id: "last", ...other }],
        active: [],
      },
      { last: { text: draft, files: [] } },
    );
  expect(check({})).toBeUndefined();
  expect(check({ deleted: false })).toBe("live");
  expect(check({ deleted: false, archived: true })).toBe("archive");
  expect(check({ empty: false })).toBe("trash");
  expect(check({ worktreePath: "/checkout" })).toBe("trash");
  expect(check({}, "未发送")).toBe("trash");
});

it("keeps a group together while working and respects snooze and settle over pins", () => {
  const rooms = [
    { ...base, group: "审批", pinned: true },
    { ...base, id: "two", group: "审批" },
    { ...base, id: "three", group: "审批", done: true, pinned: true },
    { ...base, id: "four", snoozedUntil: "2026-12-29T10:00:00Z", pinned: true },
  ];
  const sections = roomSections(rooms, new Set(["two"]), true, Date.parse("2026-12-29T09:00:00Z"));
  expect(sections.groups.get("审批")?.map((r) => r.id)).toEqual(["one", "two"]);
  expect(sections.pinned.map((r) => r.id)).toEqual(["one"]);
  expect(sections.working).toEqual([]);
  expect(sections.settled.map((r) => r.id)).toEqual(["three"]);
  expect(sections.snoozed.map((r) => r.id)).toEqual(["four"]);
});
