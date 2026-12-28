import { describe, expect, it } from "@effect/vitest";
import { grokResult, localModels } from "./localGrok.ts";
import { localCapabilities } from "./capabilities.ts";

describe("local Grok Build", () => {
  it("only offers explicit loopback models and does not expose their credentials", () => {
    const models = localModels(`[model."relay/a"]
base_url="http://127.0.0.1:9000/v1"
api_key="not-a-real-key"
[model."relay/b"]
base_url="https://localhost:9400/api"
[model.remote]
base_url="https://example.org/v1"
[model.deceptive]
base_url="http://localhost.example.org:8000/api"
[model.file]
base_url="file:///tmp"
[model."unsafe value"]
base_url="http://localhost:9999"`);
    expect(Array.from(models)).toEqual([
      ["relay/a", "localhost:9000"],
      ["relay/b", "localhost:9400"],
    ]);
    expect(localCapabilities.turns.supportsInterrupt).toBe(true);
    expect(localCapabilities.turns.supportsActiveSteering).toBe(false);
    expect(localCapabilities.turns.supportsSteeringByInterruptRestart).toBe(false);
    expect(localCapabilities.tools.supportsMcpTools).toBe(false);
  });
  const session = "one",
    model = "relay/a";
  const start = {
    type: "system",
    session_id: session,
    model,
    tools: [],
    skills: [],
    mcp_servers: [{ status: "pending" }],
  };
  const end = {
    type: "result",
    session_id: session,
    result: "交付",
    is_error: false,
    usage: {
      input_tokens: 7,
      cache_read_input_tokens: 4,
      cache_creation_input_tokens: 2,
      output_tokens: 5,
    },
    modelUsage: { a: {} },
  };
  const result = (first = {}, last = {}, events: Array<unknown> = []) =>
    grokResult(
      [{ ...start, ...first }, ...events, { ...end, ...last }]
        .map((v) => JSON.stringify(v))
        .join("\n"),
      session,
      model,
      "run-1",
    );

  it("retains only the reported model, final text and actual usage including cached input", () => {
    const receipt = result({}, {}, [{ type: "assistant", message: "not a receipt" }]);
    expect(receipt.result).toBe("交付");
    expect(receipt.model?.id).toBe("a");
    expect(receipt.usage).toEqual({
      inputTokens: 13,
      outputTokens: 5,
      cacheReadTokens: 4,
      cacheWriteTokens: 2,
      totalTokens: 18,
    });
    expect(result({}, { modelUsage: {} }).model).toBeUndefined();
    expect(result({}, { modelUsage: { a: {}, b: {} } }).model).toBeUndefined();
    expect(result({}, { usage: undefined }).usage).toBeUndefined();
  });
  it("only accepts a zero-token native status reply for the offline preflight", () => {
    const check = (last: object) =>
      grokResult(
        [start, { ...end, modelUsage: {}, ...last }].map((v) => JSON.stringify(v)).join("\n"),
        session,
        model,
        "pilot",
        true,
      );
    const zero = { input_tokens: 0, output_tokens: 0 };
    expect(check({ usage: zero }).usage?.totalTokens).toBe(0);
    expect(() => check({ usage: undefined })).toThrow();
    expect(() => check({ usage: end.usage })).toThrow();
    expect(() => check({ usage: { ...zero, cache_read_input_tokens: 5 } })).toThrow();
    expect(() => check({ usage: zero, modelUsage: { other: {} } })).toThrow();
  });
  it("rejects wrong sessions, substituted requests, tool access, invalid receipts and partial results", () => {
    for (const first of [
      { session_id: "two" },
      { model: "other" },
      { tools: ["read_file"] },
      { skills: ["write"] },
      { mcp_servers: [{ status: "connected" }] },
    ])
      expect(() => result(first)).toThrow();
    for (const last of [
      { session_id: "other" },
      { is_error: true },
      { usage: { input_tokens: -1 } },
      { result: " " },
    ])
      expect(() => result({}, last)).toThrow();
    expect(() => result({}, {}, [{ type: "tool_use" }])).toThrow();
    expect(() => grokResult(JSON.stringify(end), session, model, "r")).toThrow();
  });
});
