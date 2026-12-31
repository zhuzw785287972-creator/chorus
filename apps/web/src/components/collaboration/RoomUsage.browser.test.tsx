import type { UsageEntry } from "@t3tools/contracts/collaboration";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "~/index.css";
import { render } from "../../../test/render";
import { UsageControl } from "./RoomUsage";

const receipt = {
  id: "turn",
  instanceId: "codex",
  model: "model-1",
  usage: {
    usageStatus: "complete",
    usageScope: "main_agent",
    hasSubagents: false,
    inputTokens: 2000,
    outputTokens: 0,
    cachedInputTokens: 1500,
  },
} as const;
const entry: UsageEntry = {
  id: "one",
  room: "project",
  projectId: "alpha",
  project: "运费",
  global: false,
  person: "a",
  name: "开发",
  title: "调整运费",
  created: "2026-12-26T01:00:00.000Z",
  state: "ended",
  source: 23,
  mode: "edit",
  receipts: [receipt],
};
type Request = Parameters<typeof UsageControl>[0]["request"];
const button = (name: string) => page.getByRole("button", { name, exact: true });
async function select(label: string, name: string) {
  await page.getByRole("combobox", { name: label }).click();
  await page.getByRole("option", { name, exact: true }).click();
}

it("loads only on demand, keeps earlier pages on failure and regroups without extra RPCs", async () => {
  const request = vi
    .fn<Request>()
    .mockResolvedValueOnce({ entries: [entry], next: 19 })
    .mockResolvedValueOnce("未能读取")
    .mockResolvedValueOnce({
      entries: [{ ...entry, id: "older", source: 22, person: "b", name: "评审", receipts: [] }],
      next: null,
    });
  await using _screen = await render(<UsageControl room="root" global request={request} />, {
    locale: "zh",
  });
  expect(request).not.toHaveBeenCalled();
  await button("用量统计").click();
  expect(request.mock.calls[0]?.[0]).toEqual({ room: "root", scope: "linked" });
  const dialog = page.getByRole("dialog");
  await expect.element(page.getByText(/统计未完成/)).toBeVisible();
  expect(dialog.element().textContent).toContain("未缓存输入500总输入2K缓存命中率75.0%输出0");
  await button("加载更早记录").click();
  await expect.element(page.getByRole("alert")).toHaveTextContent("未能读取");
  expect(dialog.element().textContent).toContain("总输入2K");
  await button("加载更早记录").click();
  expect(request.mock.calls[2]?.[0]).toEqual({ room: "root", scope: "linked", before: 19 });
  await expect.element(page.getByText(/1 条用量不完整/)).toBeVisible();
  expect(dialog.element().textContent).toContain("总输入未知");
  await select("分组方式", "按项目");
  await expect.element(page.getByText(/运费/)).toBeVisible();
  await select("分组方式", "按模型");
  await expect.element(page.getByText("model-1", { exact: true })).toBeVisible();
  await select("分组方式", "按日期");
  await expect.element(page.getByText(/2026-12-2[56]/)).toBeVisible();
  const grouping = page.getByRole("combobox", { name: "分组方式" });
  grouping.element().focus();
  await userEvent.keyboard("{Enter}");
  await expect
    .element(page.getByRole("option", { name: "按日期" }))
    .toHaveAttribute("data-highlighted");
  await userEvent.keyboard("{ArrowDown}");
  await expect
    .element(page.getByRole("option", { name: "每轮详情" }))
    .toHaveAttribute("data-highlighted");
  await userEvent.keyboard("{Enter}");
  await expect.element(grouping).toHaveTextContent("每轮详情");
  await expect.element(page.getByText(/调整运费 #23/)).toBeVisible();
  expect(request).toHaveBeenCalledTimes(3);
  await userEvent.keyboard("{Escape}");
  await expect.element(dialog).not.toBeInTheDocument();
});

it("isolates scope changes, aborts obsolete responses and keeps long details in a narrow dialog", async () => {
  const viewport = [window.innerWidth, window.innerHeight] as const;
  const theme = document.documentElement.classList;
  const dark = theme.contains("dark");
  theme.add("dark");
  using _theme = { [Symbol.dispose]: () => theme.toggle("dark", dark) };
  await page.viewport(360, 740);
  await using _viewport = { [Symbol.asyncDispose]: () => page.viewport(...viewport) };
  const delayed = Promise.withResolvers<Awaited<ReturnType<Request>>>();
  const request = vi
    .fn<Request>()
    .mockReturnValueOnce(delayed.promise)
    .mockResolvedValueOnce({
      entries: [
        { ...entry, title: "x".repeat(180), receipts: [{ ...receipt, model: "model".repeat(40) }] },
      ],
      next: null,
    });
  await using _screen = await render(
    <UsageControl room="project" global={false} request={request} />,
  );
  await button("Usage statistics").click();
  expect(request.mock.calls[0]?.[0]).toEqual({ room: "project", scope: "current" });
  await select("Usage scope", "All chats");
  expect(request.mock.calls[0]?.[1].aborted).toBe(true);
  expect(request.mock.calls[1]?.[0]).toEqual({ room: "project", scope: "all" });
  delayed.resolve({ entries: [{ ...entry, name: "过期数据" }], next: null });
  await select("Group by", "Turn details");
  const dialog = page.getByRole("dialog");
  await expect.element(page.getByText(/x{180}/)).toBeVisible();
  expect(dialog.element().textContent).not.toContain("过期数据");
  expect(dialog.element().getBoundingClientRect().width).toBeLessThanOrEqual(window.innerWidth);
  expect(dialog.element().scrollWidth).toBeLessThanOrEqual(dialog.element().clientWidth);
  await button("Close").click();
  await expect.element(dialog).not.toBeInTheDocument();
});

it("allows only the all-rooms scope before the first message and reads fresh results on refresh", async () => {
  const request = vi
    .fn<Request>()
    .mockResolvedValueOnce({ entries: [], next: null })
    .mockResolvedValueOnce({ entries: [entry], next: null });
  await using _screen = await render(<UsageControl room="" global={false} request={request} />);
  await button("Usage statistics").click();
  await expect.element(page.getByText("No runs yet")).toBeVisible();
  expect(request.mock.calls[0]?.[0]).toEqual({ room: "", scope: "all" });
  await page.getByRole("combobox", { name: "Usage scope" }).click();
  await expect.element(page.getByRole("option", { name: "All chats" })).toBeVisible();
  expect(page.getByRole("option").elements()).toHaveLength(1);
  await userEvent.keyboard("{Escape}");
  await button("Refresh usage").click();
  await expect.element(page.getByText("开发", { exact: true })).toBeVisible();
  expect(request).toHaveBeenCalledTimes(2);
});
