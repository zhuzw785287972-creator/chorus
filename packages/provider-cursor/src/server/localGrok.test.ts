import { describe, expect, it } from "@effect/vitest";
import {
  grokProjectConfig,
  grokTranscript,
  grokResult,
  localModels,
  grokEffortArgs,
} from "./localGrok.ts";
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
      ["relay/a", { backend: "localhost:9000", efforts: [] }],
      ["relay/b", { backend: "localhost:9400", efforts: [] }],
    ]);
    expect(localCapabilities.turns.supportsInterrupt).toBe(true);
    expect(localCapabilities.turns.supportsActiveSteering).toBe(false);
    expect(localCapabilities.turns.supportsSteeringByInterruptRestart).toBe(false);
    expect(localCapabilities.tools.supportsMcpTools).toBe(true);
  });
  it("uses only the selected Grok model's declared efforts and leaves the CLI default untouched", () => {
    const models = localModels(`[model.a]
base_url="http://localhost:9000/v1"
reasoning_efforts=["none","low","high","max","high","--unsafe",""]
[model.b]
base_url="http://localhost:9000/v1"
reasoning_efforts=["high"]
[model.c]
base_url="http://localhost:9000/v1"
reasoning_efforts="low"`);
    const a = models.get("a")!.efforts;
    expect(a).toEqual(["none", "low", "high", "max"]);
    expect(models.get("b")!.efforts).toEqual(["high"]);
    expect(models.get("c")!.efforts).toEqual([]);
    expect(grokEffortArgs(a, undefined)).toEqual([]);
    expect(grokEffortArgs(a, "none")).toEqual(["--reasoning-effort", "none"]);
    expect(grokEffortArgs(a, "max")).toEqual(["--reasoning-effort", "max"]);
    expect(() => grokEffortArgs(a, "xhigh")).toThrow();
    expect(() => grokEffortArgs(models.get("b")!.efforts, "max")).toThrow();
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
  it("streams only verified root text and keeps the original final receipt", async () => {
    const received: string[] = [];
    const frame = (type: string, data: object = {}) => ({
      type: "stream_event",
      session_id: session,
      parent_tool_use_id: null,
      event: { type: "content_block_delta", delta: { type, ...data } },
    });
    const delta = frame("text_delta", { text: "正文" });
    async function* lines(first: object, partial: object) {
      for (const value of [
        first,
        frame("thinking_delta", { thinking: "隐藏" }),
        partial,
        { type: "assistant" },
        end,
      ])
        yield JSON.stringify(value);
    }
    const read = (first: object, partial: object) =>
      grokTranscript(lines(first, partial), session, model, async (text) => {
        received.push(text);
      });
    for (const [first, partial] of [
      [{ ...start, tools: ["read"] }, delta],
      [start, { ...delta, session_id: "other" }],
      [start, { ...delta, parent_tool_use_id: "nested" }],
      [start, frame("input_json_delta")],
      [start, { type: "tool_use" }],
    ] as const) {
      await expect(read(first, partial)).rejects.toThrow();
    }
    expect(received).toEqual([]);
    const transcript = await read(start, delta);
    expect(received).toEqual(["正文"]);
    expect(grokResult(transcript, session, model, "run-1")).toEqual(result());
  });
  it("只向项目会话注入本次只读入口，不复制用户凭据、其他服务或模型", () => {
    const reader = {
      endpoint: "http://127.0.0.1:9099/mcp",
      authorizationHeader: "Bearer example-test",
      port: 9099,
    };
    const isolated = grokProjectConfig(
      `[models]
default_reasoning_effort="medium"
[model."relay/a"]
base_url="http://localhost:9000/v1"
api_key="fixture-key"
model="a"
[model.other]
api_key="another-key"
[mcp_servers.extra]
command="do-not-start"`,
      model,
      reader,
    );
    expect(isolated.config).toContain("localhost:9000");
    expect(isolated.config).toContain("127.0.0.1:9099/mcp");
    expect(isolated.config).toContain("medium");
    expect(isolated.config).not.toMatch(/fixture-key|another-key|example-test|do-not-start/);
    expect(isolated.env).toMatchObject({
      CHORUS_MODEL_KEY: "fixture-key",
      CHORUS_MCP_TOKEN: reader.authorizationHeader,
    });
  });
  it("只读工具往返不作为回复，拒绝共享错误会话或其他工具", async () => {
    const first = {
      ...start,
      tools: ["use_tool", "chorus__collaboration_files", "chorus__collaboration_read"],
      mcp_servers: [{ name: "chorus", status: "pending" }],
    };
    const tool = {
      type: "assistant",
      session_id: session,
      parent_tool_use_id: null,
      message: {
        content: [
          {
            type: "tool_use",
            id: "1",
            name: "use_tool",
            input: { tool_name: "chorus__collaboration_read" },
          },
        ],
      },
    };
    const output = {
      ...tool,
      type: "user",
      message: { content: [{ type: "tool_result", tool_use_id: "1", content: "私有内容" }] },
    };
    const delta = (value: object) => ({
      type: "stream_event",
      session_id: session,
      parent_tool_use_id: null,
      event: { type: "content_block_delta", delta: value },
    });
    async function* lines() {
      for (const e of [
        first,
        delta({ type: "input_json_delta" }),
        tool,
        output,
        delta({ type: "text_delta", text: "交付" }),
        end,
      ])
        yield JSON.stringify(e);
    }
    const got: string[] = [];
    const record = await grokTranscript(
      lines(),
      session,
      model,
      async (t) => {
        got.push(t);
      },
      true,
    );
    expect(got).toEqual(["交付"]);
    expect(grokResult(record, session, model, "r", false, true).result).toBe("交付");
    const pendingOnly = record.replace(JSON.stringify(first.tools), JSON.stringify(["use_tool"]));
    expect(grokResult(pendingOnly, session, model, "r", false, true).result).toBe("交付");
    expect(() => grokResult(record, session, model, "r")).toThrow();
    for (const invalid of [
      pendingOnly.replace("pending", "connected"),
      pendingOnly.replace("use_tool", "Edit"),
      pendingOnly.replace('"tool_name":"chorus__collaboration_read"', '"tool_name":"other"'),
      record.replace("use_tool", "read_file"),
      record.replace("use_tool", "search_tool"),
      record.replace("pending", "failed"),
      record.replace('"name":"chorus"', '"name":"extra"'),
      record.replace('"tool_name":"chorus__collaboration_read"', '"tool_name":"Bash"'),
      record.replace('"tool_use_id":"1"', '"tool_use_id":"2"'),
    ]) {
      expect(() => grokResult(invalid, session, model, "r", false, true)).toThrow();
    }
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
