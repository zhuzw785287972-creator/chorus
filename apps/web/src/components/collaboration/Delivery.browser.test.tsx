import type { DeliveryPreview, DeliveryRequest } from "@t3tools/contracts/collaboration";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import "~/index.css";
import { render } from "../../../test/render";
import { getClientSettings, __setClientSettingsForTests } from "../../hooks/useSettings";
import { RoomPanel } from "./ReviewPanel";
import { DeliveryControl } from "./Delivery";

const subject = { room: "actual-project", seq: 37, digest: "snapshot" };
const plan = { ...subject, title: "调整运费", version: 2 };
const source: DeliveryPreview = {
  root: "/work/alpha.worktrees/freight",
  branch: "feature/freight",
  revision: "r1",
  files: [
    {
      path: "freight.ts",
      before: "const rate = 5;\n",
      after: "const rate = 6;\n",
      state: "available",
    },
    { path: "new.txt", before: null, after: "", state: "available" },
    { path: "conflict.ts", before: "a", after: "b", state: "conflict", reason: "本地文件已修改" },
    { path: "previous.txt", before: "old", after: null, state: "applied" },
  ],
  warning: "本次验收有失败项",
  checks: [{ argv: ["bun", "test"], exit: 1, output: "failed case 1" }],
};
const button = (name: string) => page.getByRole("button", { name, exact: true });
const checkbox = (path: string) =>
  page.getByRole("checkbox", { name: "选择 " + path, exact: true });
const open = () => expect.element(checkbox("freight.ts")).toBeVisible();
const request = () =>
  vi.fn(async (input: DeliveryRequest): Promise<DeliveryPreview | string> =>
    input.action === "apply"
      ? {
          ...source,
          revision: "r2",
          files: source.files.map((file) =>
            input.paths?.includes(file.path) ? { ...file, state: "applied" } : file,
          ),
        }
      : source,
  );
const fixture = (
  send: ReturnType<typeof request>,
  props: { canWrite?: boolean; busy?: boolean; inactive?: boolean } = {},
) => (
  <DeliveryControl
    compact
    close={() => {}}
    plan={plan}
    request={send}
    canWrite
    busy={false}
    inactive={false}
    {...props}
  />
);

it("translates known delivery warnings and conflicts while preserving file names and logs", async () => {
  const send = request();
  send.mockResolvedValueOnce({
    ...source,
    warning:
      "原开发授权已失效，只能撤销本人已应用且未被修改的文件。 本版没有可核实的自动验收记录。",
    files: [
      {
        path: "运费.ts",
        before: "old",
        after: "new",
        state: "conflict",
        reason: "原文件已有其他改动。",
      },
    ],
    checks: [{ argv: ["bun", "test"], exit: 1, output: "原始测试日志" }],
  });
  await using _screen = await render(fixture(send), { locale: "en" });
  await expect
    .element(
      page.getByText(/Development permission expired.*no verifiable automated acceptance results/u),
    )
    .toBeVisible();
  await expect.element(page.getByText("The original file has other changes.")).toBeVisible();
  await expect.element(page.getByText("运费.ts", { exact: true })).toBeVisible();
  await expect.element(page.getByText("原始测试日志")).toBeVisible();
  expect(send).toHaveBeenCalledExactlyOnceWith({ ...subject, action: "preview" });
});

it("reviews actual file contents and checks, then explicitly applies and reverts one selected project file", async () => {
  const send = request();
  await using _screen = await render(fixture(send), { locale: "zh" });
  await open();
  expect(send).toHaveBeenCalledExactlyOnceWith({ ...subject, action: "preview" });
  await expect.element(page.getByText(source.root, { exact: true })).toBeVisible();
  await expect.element(page.getByText("本地文件已修改")).toBeVisible();
  await expect.element(page.getByText("failed case 1")).toBeVisible();
  await expect.element(button("应用到工作树")).toBeDisabled();
  await expect.element(checkbox("conflict.ts")).toBeDisabled();
  await expect
    .poll(
      () =>
        document.querySelector("diffs-container")?.shadowRoot?.querySelector("[data-diff]")
          ?.textContent,
    )
    .toMatch(/const rate = 5;.*const rate = 6;/s);
  await button("查看差异 · new.txt").click();
  await expect.element(page.getByText("新增空文件")).toBeVisible();
  await checkbox("freight.ts").click();
  await expect.element(checkbox("previous.txt")).toBeDisabled();
  await button("应用到工作树").click();
  await expect.element(page.getByText("freight.ts", { exact: true })).toBeVisible();
  await button("返回检查").click();
  expect(send).toHaveBeenCalledTimes(1);
  await button("应用到工作树").click();
  await button("确认应用").click();
  expect(send).toHaveBeenNthCalledWith(2, {
    ...subject,
    action: "apply",
    revision: "r1",
    paths: ["freight.ts"],
  });
  await expect.element(page.getByText("已应用 1 个文件到会话工作树。")).toBeVisible();
  await expect.element(checkbox("freight.ts")).not.toBeChecked();
  await checkbox("freight.ts").click();
  await expect.element(checkbox("new.txt")).toBeDisabled();
  await button("撤销已选变更").click();
  expect(send).toHaveBeenCalledTimes(2);
  await button("确认撤销").click();
  expect(send).toHaveBeenNthCalledWith(3, {
    ...subject,
    action: "rollback",
    revision: "r2",
    paths: ["freight.ts"],
  });
  await expect.element(page.getByText("已撤销 1 个文件的变更。")).toBeVisible();
});

it("keeps the conflict disabled without repeating the same access warning", async () => {
  const warning = "原开发授权已失效。";
  const send = request().mockResolvedValue({
    ...source,
    warning,
    files: source.files.map((file) =>
      file.state === "conflict" ? { ...file, reason: warning } : file,
    ),
  });
  await using _screen = await render(fixture(send), { locale: "zh" });
  await open();
  await expect.element(checkbox("conflict.ts")).toBeDisabled();
  expect(page.getByText(warning, { exact: true }).elements()).toHaveLength(1);
});

it("confirms all selected files together and never applies a conflicting file", async () => {
  const send = request();
  await using _screen = await render(fixture(send), { locale: "zh" });
  await open();
  await checkbox("freight.ts").click();
  await checkbox("new.txt").click();
  await expect.element(page.getByText("已选 2 个文件")).toBeVisible();
  await button("应用到工作树").click();
  await expect.element(page.getByText("新增 · new.txt")).toBeVisible();
  await button("确认应用").click();
  expect(send).toHaveBeenNthCalledWith(2, {
    ...subject,
    action: "apply",
    revision: "r1",
    paths: ["freight.ts", "new.txt"],
  });
});

it("clears stale files on a rejected apply and requires new selection after refresh", async () => {
  const send = request();
  send.mockResolvedValueOnce(source).mockResolvedValueOnce("工作树已变化，请重新预览。");
  await using _screen = await render(fixture(send), { locale: "zh" });
  await open();
  await checkbox("freight.ts").click();
  await button("应用到工作树").click();
  await button("确认应用").click();
  await expect.element(page.getByText("工作树已变化，请重新预览。")).toBeVisible();
  await expect.element(button("确认应用")).not.toBeInTheDocument();
  await button("刷新差异").click();
  expect(send).toHaveBeenNthCalledWith(3, { ...subject, action: "preview" });
  await expect.element(checkbox("freight.ts")).not.toBeChecked();
  await expect.element(button("应用到工作树")).toBeDisabled();
});

it("blocks changes without write access or while busy, and permits only rollback after revocation", async () => {
  const send = request();
  await using screen = await render(fixture(send, { canWrite: false }), { locale: "zh" });
  await open();
  await expect.element(checkbox("freight.ts")).toBeDisabled();
  await expect.element(checkbox("previous.txt")).toBeDisabled();
  await screen.rerender(fixture(send, { busy: true }));
  await expect.element(checkbox("previous.txt")).toBeDisabled();
  await screen.rerender(fixture(send, { inactive: true }));
  await expect.element(checkbox("freight.ts")).toBeDisabled();
  await checkbox("previous.txt").click();
  await button("撤销已选变更").click();
  await button("确认撤销").click();
  expect(send).toHaveBeenLastCalledWith({
    ...subject,
    action: "rollback",
    revision: "r1",
    paths: ["previous.txt"],
  });
});

it("keeps long paths, file content and confirmation within a mobile dialog", async () => {
  const viewport = [window.innerWidth, window.innerHeight] as const;
  await page.viewport(390, 740);
  await using _viewport = { [Symbol.asyncDispose]: () => page.viewport(...viewport) };
  const send = request();
  const path = "nested/".repeat(28) + "file.ts";
  send.mockResolvedValueOnce({
    ...source,
    root: "/work/" + path,
    checks: [{ argv: ["bun", "test"], exit: 1, output: "failed line\n".repeat(100) }],
    files: [{ ...source.files[0]!, path }, ...source.files],
  });
  await using _screen = await render(fixture(send), { locale: "zh" });
  await open();
  const dialog = page.getByRole("dialog");
  await checkbox(path).click();
  const diff = page.getByLabelText("文件差异 · " + path);
  await expect.element(diff).toBeVisible();
  await expect
    .poll(() => diff.element().getBoundingClientRect().height, { timeout: 3000 })
    .toBeGreaterThan(30);
  const fits = () =>
    dialog.element().scrollWidth <= dialog.element().clientWidth &&
    dialog.element().getBoundingClientRect().width <= window.innerWidth;
  expect(fits()).toBe(true);
  await button("应用到工作树").click();
  await expect.element(button("确认应用")).toBeVisible();
  expect(fits()).toBe(true);
});

it("reveals whitespace in a delivery locally with no additional preview or apply request", async () => {
  const send = request();
  send.mockResolvedValueOnce({
    ...source,
    files: [{ path: "freight.ts", before: "rate();\n", after: "  rate();\n", state: "available" }],
  });
  await using _screen = await render(fixture(send), { locale: "zh" });
  await open();
  await button("查看全部改动").click();
  await expect.element(button("隐藏空白差异")).toBeVisible();
  await expect
    .poll(
      () =>
        document.querySelector("diffs-container")?.shadowRoot?.querySelector("[data-diff]")
          ?.textContent,
    )
    .toMatch(/rate\(\);.*rate\(\);/su);
  await button("隐藏空白差异").click();
  await expect.element(button("查看全部改动")).toBeVisible();
  expect(send).toHaveBeenCalledExactlyOnceWith({ ...subject, action: "preview" });
});

it("remembers panel widths per chat and uses the native common width when requested", async () => {
  const viewport = [window.innerWidth, window.innerHeight] as const;
  await page.viewport(1200, 800);
  await using _viewport = { [Symbol.asyncDispose]: () => page.viewport(...viewport) };
  const original = getClientSettings();
  const saved = {
    "chorus:review-width": "373",
    "chorus:room-panel-width:one": "380",
    "t3code:preview-panel-width": "394",
  };
  const before = Object.keys(saved).map((key) => [key, localStorage.getItem(key)] as const);
  try {
    __setClientSettingsForTests({ ...original, sharedPanelWidth: false });
    for (const [k, v] of Object.entries(saved)) localStorage.setItem(k, v);
    const panel = (id: string) => (
      <div className="flex w-screen">
        <RoomPanel room={id} title="Review">
          Preview
        </RoomPanel>
      </div>
    );
    const width = () =>
      document
        .querySelector<HTMLElement>('[data-preview-panel-mode="inline"]')
        ?.style.getPropertyValue("--resizable-width");
    await using screen = await render(panel("one"), { locale: "zh" });
    await expect.poll(width).toBe("380px");
    await screen.rerender(panel("two"));
    await expect.poll(width).toBe("373px");
    __setClientSettingsForTests({ ...original, sharedPanelWidth: true });
    await screen.rerender(panel("one"));
    await expect.poll(width).toBe("394px");
    expect(localStorage.getItem("chorus:room-panel-width:one")).toBe("380");
  } finally {
    __setClientSettingsForTests(original);
    for (const [key, value] of before) {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    }
  }
});
