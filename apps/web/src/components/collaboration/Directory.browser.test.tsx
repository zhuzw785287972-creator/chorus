import {
  supervisorId,
  type CollaborationState,
  type CollaborationCommand,
} from "@t3tools/contracts/collaboration";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { createModelSelection } from "@t3tools/shared/model";
import { it, expect, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { Directory } from "./Directory";

const data: CollaborationState = {
  enabled: false,
  checklist: null,
  plans: [],
  executions: [],
  updates: [],
  inbox: [],
  company: "原有名称",
  departments: ["后端", "质量保障"],
  workThreads: [],
  responders: [],
  permissions: [{ manager: supervisorId, enabled: false }],
  profiles: [
    {
      id: supervisorId,
      name: "小和",
      role: "业务分析",
      lead: true,
      soul: "助理的规则",
      model: createModelSelection(ProviderInstanceId.make("codex"), "test"),
      tags: [],
    },
    {
      id: "agent",
      name: "工程师",
      role: "开发",
      soul: "负责开发",
      model: null,
      department: "后端",
    },
  ],
  scopes: [],
  rules: [],
  rooms: [],
  members: [],
  active: [],
  room: "",
  messages: [],
};
const directory = (
  initial: "company" | "directory",
  send: (action: CollaborationCommand) => Promise<boolean>,
) => (
  <Directory data={data} initial={initial} close={() => {}} send={send} clear={() => {}} error="" />
);
const button = (name: string) => page.getByRole("button", { name, exact: true });

it("filters tags and assigns multiple tags through the native select", async () => {
  const send = vi.fn(async () => true);
  await using _screen = await render(directory("directory", send), { locale: "zh" });
  const search = page.getByRole("searchbox");
  await search.fill("助理");
  await expect.element(button("编辑 小和")).toBeVisible();
  await expect.element(page.getByText("助理 · 业务分析", { exact: true })).toBeVisible();
  await expect.element(button("编辑 工程师")).not.toBeInTheDocument();
  await search.fill("");
  await expect.element(button("新增助理")).not.toBeInTheDocument();
  await expect.element(button("新增 Agent")).toBeVisible();
  await button("筛选与管理标签").click();
  await page.getByRole("button", { name: /^未打标签/ }).click();
  await expect.element(button("编辑 工程师")).not.toBeInTheDocument();
  await expect.element(button("编辑 小和")).toBeVisible();
  await page.getByRole("button", { name: /^后端/ }).click();
  await expect.element(button("编辑 小和")).not.toBeInTheDocument();
  await button("编辑 工程师").click();
  await page.getByRole("combobox", { name: "标签" }).click();
  await page.getByRole("option", { name: "质量保障" }).click();
  await expect
    .element(page.getByRole("option", { name: "后端" }))
    .toHaveAttribute("aria-selected", "true");
  await userEvent.keyboard("{Escape}");
  await button("保存设置").click();
  expect(send).toHaveBeenCalledExactlyOnceWith({
    kind: "save",
    profile: { ...data.profiles[1], tags: ["后端", "质量保障"] },
  });
});

it("clears the last tag and keeps the Agent", async () => {
  const send = vi.fn(async () => true);
  await using _screen = await render(directory("directory", send), { locale: "zh" });
  await button("编辑 工程师").click();
  await page.getByRole("combobox", { name: "标签" }).click();
  await page.getByRole("option", { name: "后端" }).click();
  await userEvent.keyboard("{Escape}");
  await expect.element(page.getByRole("combobox", { name: "标签" })).toHaveTextContent("未打标签");
  await button("保存设置").click();
  expect(send).toHaveBeenCalledExactlyOnceWith({
    kind: "save",
    profile: { ...data.profiles[1], tags: [], department: null },
  });
});

it("authorizes the only assistant without a selector", async () => {
  const send = vi.fn(async () => true);
  await using _screen = await render(directory("company", send), { locale: "zh" });
  await expect.element(page.getByText("调度授权")).toBeVisible();
  await expect.element(page.getByText("原有名称")).not.toBeInTheDocument();
  await expect.element(page.getByText("授权对象")).not.toBeInTheDocument();
  await page.getByRole("checkbox").click();
  await button("保存").click();
  expect(send).toHaveBeenCalledExactlyOnceWith({
    kind: "grant",
    manager: supervisorId,
    enabled: true,
  });
});
