import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { CollaborationState, Profile } from "@t3tools/contracts/collaboration";
import { parseMarkdownWithMath } from "@t3tools/shared/markdownMath";
import { mSource } from "gt-i18n";
import { expect, it, vi } from "vite-plus/test";
import type { EnvironmentProject } from "./state/models.ts";
import {
  chatMembers,
  chatSystemNotice,
  routedChatMessage,
  createChatDraftSync,
  planExamples,
  parseDeliveryRows,
  resultSummary,
  createRoomAlerts,
  workReplyThread,
  validateChatSnapshotFiles,
  conversationList,
  defaultFace,
  recentGlobalChat,
} from "./collaborationChat.ts";

it("debounces edits, serializes an in-flight clear, and never echoes a remote draft", async () => {
  vi.useFakeTimers();
  try {
    const sync = createChatDraftSync();
    const apply = vi.fn(),
      warn = vi.fn();
    const original = { room: "", text: "原文", revision: 3 };
    const gate = Promise.withResolvers<void>();
    const save = vi.fn(
      async (row: import("@t3tools/contracts/collaboration").CollaborationDraft) => {
        await gate.promise;
        return { ...row, revision: row.revision + 1 };
      },
    );
    sync.connect(new Map([["", original]]), { apply, save, warn });
    sync.edit("", original.text);
    expect(apply).toHaveBeenCalledExactlyOnceWith(original);
    sync.edit("", "草");
    sync.edit("", "草稿 ");
    await vi.advanceTimersByTimeAsync(399);
    expect(save).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    sync.edit("", null);
    expect(save).toHaveBeenCalledExactlyOnceWith({ ...original, text: "草稿 " });
    gate.resolve();
    await vi.runAllTimersAsync();
    expect(save).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenLastCalledWith({ room: "", text: null, revision: 4 });
    expect(warn).not.toHaveBeenCalled();
    expect(apply).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
});

it("cancels purged edits, preserving trash, new, global and separate work drafts", () => {
  const sync = createChatDraftSync();
  const save = vi.fn();
  const cached = ["", "work:one", "live", "trash", "gone"];
  const live = { id: "live" };
  const trash = { id: "trash", deleted: true };
  const purge = vi.fn();
  sync.reconcile([live, trash], cached, purge);
  expect(purge).toHaveBeenCalledExactlyOnceWith(["gone"]);
  sync.connect(new Map(), { apply: vi.fn(), warn: vi.fn(), save });
  sync.edit("trash", "删除前还未发出");
  sync.reconcile([live], [...cached, "just-created"], purge);
  expect(purge).toHaveBeenLastCalledWith(["trash"]);
  sync.flushAll();
  expect(save).not.toHaveBeenCalled();
});

it("keeps conflicting offline text local and never discards a newer remote draft", async () => {
  const sync = createChatDraftSync();
  const original = { room: "one", text: "旧稿", revision: 1 };
  const fresh = { ...original, text: "异地编辑", revision: 2 };
  const apply = vi.fn(),
    warn = vi.fn(),
    save = vi.fn(async () => fresh);
  sync.connect(new Map([["one", original]]), { apply, save, warn });
  sync.disconnect();
  sync.edit("one", "本机输入");
  sync.connect(new Map([["one", fresh]]), { apply, save, warn });
  await vi.waitFor(() => expect(warn).toHaveBeenCalledWith("conflict"));
  expect(apply).toHaveBeenCalledExactlyOnceWith(original);
  expect(save).toHaveBeenCalledExactlyOnceWith({ ...original, text: "本机输入" });
  sync.edit("one", null);
  await vi.waitFor(() => expect(apply).toHaveBeenLastCalledWith(fresh));
});

it("only summarizes explicit outcomes and keeps the surrounding report intact", () => {
  const table = "| 金额 | 结果 |\n|---|---|\n| ¥99.99 | 6 元 ✓ |\n| ¥100 | 未免运费 ❌ |";
  const parse = (text: string) => parseDeliveryRows(text, parseMarkdownWithMath);
  const report = parse("验收\n\n" + table + "\n\n仍有失败");
  expect(report).toMatchObject({ before: "验收", after: "仍有失败" });
  expect(resultSummary(report)).toEqual({
    columns: "金额 · 结果",
    passed: 1,
    items: [
      { label: "¥99.99", description: "6 元", passed: true },
      { label: "¥100", description: "未免运费", passed: false },
    ],
  });
  for (const other of [
    "~~~\n" + table + "\n~~~",
    table.replace("❌", "未运行"),
    table.replace("金额", "包含抵扣后的实际支付金额（单位为元）"),
    table.replace("¥99.99", "[链接](url)"),
    table + "\n\n" + table,
    table + "\n| 3 | 0 ✓ |\n| 4 | 0 ✓ |",
  ]) {
    expect(resultSummary(parse(other))).toBeUndefined();
  }
});

it("only previews short pairs without interpreting or losing acceptance criteria", () => {
  expect(planExamples("99.99 | 6\r\n100 | 0")).toEqual([
    { label: "99.99", expected: "6" },
    { label: "100", expected: "0" },
  ]);
  for (const text of [
    "check all",
    "a | b\na | d",
    "a | b\nc | d | e",
    "a | b\nc",
    "a | b\nc | d\ne | f\ng | h",
  ]) {
    expect(planExamples(text)).toBeUndefined();
  }
});

it("follows the work reply from this composer only after the addressee has a thread", () => {
  const messages = [{ workRequest: "mine", seq: 2, recipient: "reader" }];
  const executions = [
    { source: 1, person: "reader", threadId: "earlier" },
    { source: 2, person: "assistant", threadId: "other" },
    { source: 2, person: "reader", threadId: null },
  ];
  const data = { messages, executions };
  expect(workReplyThread(data, "mine")).toBeUndefined();
  executions.push({ source: 2, person: "reader", threadId: "new" });
  expect(workReplyThread(data, "mine")).toBe("new");
  expect(workReplyThread(data, "other")).toBeNull();
  expect(workReplyThread(data, undefined)).toBeNull();
});

const date = "2026-12-29T00:00:00.000Z";
const shop: EnvironmentProject = {
  id: ProjectId.make("shop"),
  environmentId: EnvironmentId.make("local"),
  title: "Distribution",
  workspaceRoot: "/shop",
  scripts: [],
  createdAt: date,
  updatedAt: date,
  defaultModelSelection: null,
};
const global: CollaborationState["rooms"][number] = {
  id: "one",
  manager: "assistant",
  projectId: "scratch",
  global: true,
  title: "发版",
  worktreePath: null,
  branch: null,
  model: null,
  workspaceVersion: 0,
  lastAt: null,
};
const shipping = {
  ...global,
  id: "shipping",
  global: false,
  projectId: shop.id,
  title: "运费",
  lastAt: date,
};
const latest = { ...global, id: "two", lastAt: date, title: "运费计算" };
const hidden = [
  { ...global, id: "hidden", archived: true },
  { ...global, id: "gone", deleted: true },
];

it("restores only an active global chat, otherwise the most recent global or a blank composer", () => {
  const rooms = [global, shipping, latest, ...hidden];
  expect(recentGlobalChat(rooms, "one")).toBe(global);
  for (const id of [undefined, "gone", "hidden", "shipping", "unknown"]) {
    expect(recentGlobalChat(rooms, id)).toBe(latest);
  }
  expect(recentGlobalChat([shipping, ...hidden])).toBeUndefined();
});

it("keeps pinned conversations first and searches project and chat titles without exposing the scratch project", () => {
  const projects = [
    shop,
    { ...shop, id: ProjectId.make("scratch"), isScratch: true as const },
    { ...shop, id: ProjectId.make("archived"), archivedAt: date },
  ];
  const pinned = { ...global, pinned: true };
  const rooms = [latest, pinned, ...hidden, shipping];
  const list = (q: string) => conversationList(rooms, projects, q);
  expect(list("").global).toEqual([pinned, latest]);
  expect(list("").groups).toEqual([
    ["shop", { title: shop.title, rooms: [shipping], canCreate: true }],
  ]);
  expect(list(" DiSt ").groups).toEqual(list("").groups);
  expect(list("运费").global).toEqual([latest]);
  expect(list("发版").groups).toEqual([]);
  expect(list("未找到")).toEqual({ global: [], groups: [] });
});

it("includes the assistant once and only the current chat's known agents, respecting custom faces", () => {
  const assistant: Profile = {
    id: global.manager,
    lead: true,
    name: "助理",
    role: "助理",
    model: null,
    soul: "",
  };
  const designer = { ...assistant, lead: false, id: "designer", name: "方案设计师" };
  const developer = { ...assistant, lead: false, id: "developer", name: "Java 后端" };
  const members = [
    { room: shipping.id, person: designer.id },
    { room: shipping.id, person: assistant.id },
    { room: global.id, person: developer.id },
    { room: shipping.id, person: "missing" },
  ];
  const people = chatMembers({ members, profiles: [developer, assistant, designer] }, shipping);
  expect(people).toEqual([assistant, designer]);
  expect(people.map(defaultFace)).toEqual([1, 2]);
  expect(defaultFace(developer)).toBe(5);
  expect(defaultFace({ ...developer, avatar: 8 })).toBe(8);
});

it("localizes generated chat notices without changing names or unrecognized text", () => {
  const notice = (body: string) => chatSystemNotice(body, mSource);
  expect(notice("小七 邀请 Java 后端 加入群聊")).toEqual({
    invited: "Java 后端",
    text: "小七 invited Java 后端 to the group chat",
  });
  expect(notice("你邀请 QA 加入群聊").text).toBe("You invited QA to the group chat");
  expect(notice("你将 QA 移出群聊").text).toBe("You removed QA from the group chat");
  expect(notice("你更新了 QA 的资料范围，下次使用新会话。").text).toContain(
    "updated access for QA",
  );
  expect(notice("会话已移除，不能同步草稿。").text).toBe(
    "This chat was removed. Its draft can’t sync.",
  );
  expect(notice("小七未能交付：会话已移除，不能同步草稿。").text).toBe(
    "小七 couldn’t deliver: This chat was removed. Its draft can’t sync.",
  );
  expect(notice("小七未能交付：第三方诊断").text).toBe("小七 couldn’t deliver: 第三方诊断");
  expect(notice("保留原文").text).toBe("保留原文");
  expect(routedChatMessage("已新建项目会话「a / 运费」并转交需求。", mSource)).toBe(
    "Created project chat “a / 运费” and forwarded your request.",
  );
  expect(routedChatMessage("已将补充要求转交原会话「a / 运费」。", mSource)).toBe(
    "Forwarded your follow-up to “a / 运费”.",
  );
  expect(routedChatMessage("项目原文", mSource)).toBe("项目原文");
});

it("preflights text snapshots before either client uploads the files", async () => {
  const files = [{ name: "price.json" }];
  const check = (bytes: Uint8Array) => validateChatSnapshotFiles(files, "A", async () => bytes);
  expect(await check(new TextEncoder().encode("运费"))).toBeNull();
  expect(await check(Uint8Array.of(0xff))).toContain("UTF-8");
  expect(await check(Uint8Array.of(65, 0, 66))).toContain("UTF-8");
  expect(await check(new Uint8Array(2097152).fill(97))).toContain("input limit");
});

it("only raises new public chat alerts, once after a batch settles, never on hydration or undo", () => {
  const observe = createRoomAlerts();
  const r = { ...shipping, unread: true, lastAlert: "reply" as const, lastSeq: 3 };
  const next = { ...r, lastSeq: 4 };
  const show = (rooms: CollaborationState["rooms"], active: string[] = []) =>
    observe({ rooms, active });
  expect(show([r])).toEqual([]);
  expect(show([next], [r.id])).toEqual([]);
  expect(show([next])).toEqual([next]);
  expect(show([r])).toEqual([]);
  expect(show([next], [r.id])).toEqual([]);
  expect(show([next])).toEqual([]);
  const approval = { ...next, lastAlert: "approval" as const, lastSeq: 5 };
  expect(show([approval])).toEqual([approval]);
  const later = { ...r, lastSeq: 6, lastAt: "2026-01-01T00:00:04.000Z" };
  expect(show([{ ...later, snoozedUntil: "2026-01-01T00:00:04.500Z" }])).toEqual([]);
  expect(show([later])).toEqual([]);
  for (const override of [
    { archived: true },
    { deleted: true },
    { unread: false },
    { lastAlert: null },
    { done: true },
  ]) {
    later.lastSeq++;
    expect(show([{ ...later, ...override }])).toEqual([]);
    expect(show([later])).toEqual([]);
  }
  const other = { ...r, id: "new", lastAlert: "error" as const, lastSeq: 16 };
  expect(show([other])).toEqual([other]);
  expect(show([other, r])).toEqual([]);
});
