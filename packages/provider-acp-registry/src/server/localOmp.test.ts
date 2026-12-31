import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { ompPromptUsage, steerOmp } from "./ompCollaboration.ts";
import { localOmpModels } from "./localOmp.ts";

describe("本机 OMP 模型配置", () => {
  it("只保留 ACP 模型键和去重的回环端口", () => {
    expect(
      localOmpModels(`providers:
  relay:
    baseUrl: http://127.0.0.1:9300/v1
    apiKey: not-a-real-key
    models:
      - id: vendor/chat
      - id: code-v2
        baseUrl: https://localhost:9500/api
`),
    ).toEqual({ models: new Set(["relay/vendor/chat", "relay/code-v2"]), ports: [9300, 9500] });
  });

  it("配置中存在外网、动态发现或缺少端口时整份拒绝", () => {
    for (const line of [
      "discovery: {type: remote}",
      "modelOverrides: {code: {baseUrl: https://example.org}}",
      "models: [{id: code}, {id: bad, baseUrl: 'https://example.org:9000'}]",
      "models: [{id: bad, baseUrl: 'https://localhost.example.org:9000'}]",
      "models: [{id: bad, baseUrl: 'http://localhost'}]",
      "models: [{id: bad, baseUrl: 'http://localhost:0'}]",
    ]) {
      const models = line.startsWith("models:") ? "" : "models: [{id: code}]\n    ";
      expect(
        localOmpModels(
          "providers:\n  relay:\n    baseUrl: http://localhost:9300\n    " + models + line,
        ),
      ).toBeUndefined();
    }
  });

  it("解析错误不泄露原文", () => {
    expect(localOmpModels("providers: [apiKey: not-a-real-key")).toBeUndefined();
  });
});

it.effect("只有同一轮已接收才确认 OMP 追加成功，不重启也不自动发起新轮次", () =>
  Effect.gen(function* () {
    const calls: unknown[] = [];
    for (const outcome of ["promptRequired", "injected"]) {
      const target = {
        request: (method: string, params: unknown) => {
          calls.push({ method, params });
          return Effect.succeed({ outcome, queue: "steering" });
        },
      };
      expect(yield* Effect.isSuccess(steerOmp(target, "s-1", "补充"))).toBe(outcome === "injected");
    }
    expect(calls).toEqual(
      Array.from({ length: 2 }, () => ({
        method: "_session/steering",
        params: {
          sessionId: "s-1",
          prompt: [{ type: "text", text: "补充" }],
          _meta: { steering: { queue: "steering" } },
        },
      })),
    );
  }),
);

describe("本机 OMP 用量", () => {
  it("把独立上报的缓存读写纳入总输入，保留真实输出", () => {
    const usage = {
      inputTokens: 2036,
      cachedReadTokens: 5120,
      outputTokens: 84,
      totalTokens: 7240,
    };
    expect(ompPromptUsage(usage)).toEqual({ ...usage, inputTokens: 7156, cachedWriteTokens: 0 });
    expect(ompPromptUsage({ ...usage, cachedWriteTokens: 8, totalTokens: 7248 })).toEqual({
      ...usage,
      cachedWriteTokens: 8,
      inputTokens: 7164,
      totalTokens: 7248,
    });
  });
  it("总数吻合时零缓存省略值按零处理，已经含缓存或不确定时不重复累加", () => {
    const usage = { inputTokens: 3398, outputTokens: 85, totalTokens: 3483 };
    expect(ompPromptUsage(usage)).toEqual({ ...usage, cachedReadTokens: 0, cachedWriteTokens: 0 });
    for (const totalTokens of [3483, 5483]) {
      const sample = { ...usage, cachedReadTokens: 100, totalTokens };
      expect(ompPromptUsage(sample)).toEqual(sample);
    }
  });
});
