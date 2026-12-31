import { mSource } from "gt-i18n";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { describe, expect, it } from "vite-plus/test";

import { resolveProviderInstanceDisplayName } from "./state/providerInstanceDisplay.ts";
import { getProviderSummary, localProviderText } from "./providerStatus.ts";

const provider: ServerProvider = {
  instanceId: ProviderInstanceId.make("codex"),
  driver: ProviderDriverKind.make("codex"),
  enabled: true,
  installed: true,
  version: "1.0.0",
  status: "ready",
  auth: { status: "authenticated", label: "ChatGPT" },
  checkedAt: "2026-08-23T00:00:00.000Z",
  models: [],
  slashCommands: [],
  skills: [],
};

it("keeps the local Grok product name and user-defined instance names", () => {
  const grok = {
    driver: ProviderDriverKind.make("cursor"),
    instanceId: ProviderInstanceId.make("grok-local"),
  };
  expect(resolveProviderInstanceDisplayName({ ...grok, displayName: "Grok Build · 本机" })).toBe(
    "Grok Build",
  );
  expect(resolveProviderInstanceDisplayName({ ...grok, displayName: "我的 Grok" })).toBe(
    "我的 Grok",
  );
});

describe("getProviderSummary", () => {
  it("localizes only built-in notices for the matching local provider", () => {
    const message = "未检测到 OMP。";
    expect(getProviderSummary({ ...provider, message }).detail).toBe(message);
    const local = { ...provider, instanceId: ProviderInstanceId.make("omp-local") };
    expect(getProviderSummary({ ...local, message }).detail).toBe("OMP was not detected.");
    expect(getProviderSummary({ ...local, message: "自定义诊断" }).detail).toBe("自定义诊断");
    expect(
      localProviderText(
        "grok-local",
        "推理强度固定为 高。协作会话使用本机 Grok 配置。可按授权只读项目，附件限文本，补充要求排在下一轮。",
        mSource,
      ),
    ).toMatch(/^Reasoning effort is fixed at High\. Group chats/);
  });

  it("does not hide a provider error behind a previous authenticated state", () => {
    expect(
      getProviderSummary({
        ...provider,
        status: "error",
        message: "The provider process failed to start.",
      }),
    ).toEqual({
      headline: "Unavailable",
      detail: "The provider process failed to start.",
    });
  });

  it("keeps authentication failures actionable when their provider status is error", () => {
    expect(
      getProviderSummary({
        ...provider,
        status: "error",
        auth: { status: "unauthenticated" },
        message: "Run codex login.",
      }),
    ).toEqual({
      headline: "Not signed in",
      detail: "Run codex login.",
    });
  });
});
