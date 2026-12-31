// oxlint-disable effecttsgo/node-builtin-import -- Run the installed CLI in a private macOS sandbox with a bounded output and a killable process.
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeReadline from "node:readline";
import { parse, stringify } from "smol-toml";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { McpProviderSessions } from "@t3tools/provider-core/server/McpProviderSessions";
import {
  collaborationReader,
  type CollaborationReader,
} from "@t3tools/provider-core/server/mcpSession";
import type { RunResult } from "@cursor/sdk";
import { localGrokId, workThreadPrefix } from "@t3tools/contracts/collaboration";
import {
  AUTH_PROBE_TIMEOUT_MS,
  resolveProviderProbeTimeoutMs,
} from "@t3tools/provider-core/server/snapshotProbe";
import * as Effect from "effect/Effect";
import type * as SecureRandom from "effect/crypto/SecureRandom";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import {
  CursorAgentSdkRunnerError,
  type CursorAgentSdkSession,
  type CursorAgentSdkRunner,
} from "./CursorAgentSdk.ts";

import { cursorSdkReasoningEffort } from "./sdkModel.ts";

const id = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const modelName = /^[a-z0-9][a-z0-9_./:+-]{0,160}$/i;
const offlinePolicy = `(version 1)
(deny default)
(import "dyld-support.sb")
(allow process-info* sysctl-read)
(allow signal (target self))
(allow file-read-metadata)
(allow file-read* file-map-executable (subpath "/usr/lib") (subpath "/System") (subpath "/Library/Apple") (literal "/dev/null") (literal "/dev/random") (literal "/dev/urandom") (subpath "/private/var/db/timezone") (literal "/private/etc/localtime") (literal (param "EXECUTABLE")) (literal (param "CONFIG")) (subpath (param "WORK")))
(allow file-write* (subpath (param "WORK")) (literal "/dev/null"))
(allow process-exec (literal (param "EXECUTABLE")))`;
const policy = offlinePolicy + '\n(allow network-outbound (remote tcp (param "BACKEND")))';
const CLI = "/usr/bin/sandbox-exec";
const unsupportedPartial = new Error("当前 Grok Build 仅支持完整输出。");
const fail = (message: string) =>
  new CursorAgentSdkRunnerError({ method: "grok-local", cause: new Error(message) });

export function localModels(source: string) {
  const config = parse(source);
  const targets = new Map<string, { backend: string; efforts: string[] }>();
  if (typeof config.model !== "object" || !config.model) return targets;
  for (const [slug, value] of Object.entries(config.model)) {
    if (
      !modelName.test(slug) ||
      typeof value !== "object" ||
      !value ||
      !("base_url" in value) ||
      typeof value.base_url !== "string"
    )
      continue;
    const url = URL.parse(value.base_url);
    if (
      url &&
      ["127.0.0.1", "localhost"].includes(url.hostname) &&
      ["http:", "https:"].includes(url.protocol) &&
      url.port
    ) {
      const efforts: string[] =
        "reasoning_efforts" in value && Array.isArray(value.reasoning_efforts)
          ? value.reasoning_efforts.filter(
              (level: unknown): level is string =>
                typeof level === "string" && /^[a-z][a-z0-9_-]{0,31}$/.test(level),
            )
          : [];
      targets.set(slug, { backend: "localhost:" + url.port, efforts: [...new Set(efforts)] });
    }
  }
  return targets;
}

// 未选择时由 CLI 采用本机默认档位，旧会话的请求和缓存键保持不变。
export function grokEffortArgs(allowed: readonly string[], effort: string | undefined) {
  if (effort === undefined) return [];
  if (!allowed.includes(effort)) throw new Error("Grok Build 当前模型不支持该推理等级。");
  return ["--reasoning-effort", effort];
}

export async function readGrok(home: string, binaryPath?: string) {
  if (!NodePath.isAbsolute(home)) return;
  try {
    await NodeFSP.access(CLI, NodeFSP.constants.X_OK);
    const cli = binaryPath || NodePath.join(home, ".grok/bin/grok");
    if (!NodePath.isAbsolute(cli)) return;
    const exe = await NodeFSP.realpath(cli);
    const config = await NodeFSP.realpath(NodePath.join(home, ".grok/config.toml"));
    await NodeFSP.access(exe, NodeFSP.constants.X_OK);
    const [binary, settings] = await Promise.all([NodeFSP.stat(exe), NodeFSP.stat(config)]);
    if (!binary.isFile() || !settings.isFile() || settings.size > 2_097_152) return;
    const models = localModels(await NodeFSP.readFile(config, "utf8"));
    return {
      exe,
      config,
      models,
      stamp: [binary.ino, binary.mtimeMs, settings.ino, settings.mtimeMs].join("-"),
    };
  } catch {
    // TOML 解析错误可能带原文，不向日志或客户端转发。
    return;
  }
}

const readerTools = ["chorus__collaboration_files", "chorus__collaboration_read"];
const allowedTools = ["use_tool", ...readerTools];

// 项目会话只转交所选模型的连接参数。本机密钥与本轮凭证由原生 CLI 在进程内展开。
export function grokProjectConfig(source: string, slug: string, reader: CollaborationReader) {
  const { model, models } = parse(source);
  const chosen =
    typeof model === "object" && model && !Array.isArray(model)
      ? Object.entries(model).find(([key]) => key === slug)?.[1]
      : undefined;
  if (
    !chosen ||
    typeof chosen !== "object" ||
    Array.isArray(chosen) ||
    !("base_url" in chosen) ||
    typeof chosen.base_url !== "string" ||
    !localModels(source).has(slug)
  )
    throw new Error("模型配置不可用。");
  const apiKey = "api_key" in chosen && typeof chosen.api_key === "string" ? chosen.api_key : "";
  const defaults =
    typeof models === "object" &&
    models &&
    "default_reasoning_effort" in models &&
    typeof models.default_reasoning_effort === "string"
      ? { default_reasoning_effort: models.default_reasoning_effort }
      : {};
  const settings = Object.fromEntries(
    Object.entries(chosen).filter(([key]) =>
      [
        "model",
        "name",
        "api_backend",
        "base_url",
        "context_window",
        "reasoning_efforts",
        "max_completion_tokens",
      ].includes(key),
    ),
  );
  return {
    config: stringify({
      models: { default: slug, ...defaults },
      model: { [slug]: { ...settings, ...(apiKey ? { api_key: "${CHORUS_MODEL_KEY}" } : {}) } },
      mcp_servers: {
        chorus: {
          url: reader.endpoint,
          enabled: true,
          headers: { Authorization: "${CHORUS_MCP_TOKEN}" },
        },
      },
    }),
    env: { CHORUS_MODEL_KEY: apiKey, CHORUS_MCP_TOKEN: reader.authorizationHeader },
  };
}

const number = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const status = Schema.Struct({
  type: Schema.Literal("system"),
  session_id: Schema.String,
  model: Schema.String,
  tools: Schema.Array(Schema.String),
  skills: Schema.Array(Schema.Unknown),
  mcp_servers: Schema.Array(
    Schema.Struct({ status: Schema.String, name: Schema.optional(Schema.String) }),
  ),
});
const reply = Schema.Struct({
  type: Schema.Literal("result"),
  session_id: Schema.String,
  is_error: Schema.Boolean,
  result: Schema.String,
  modelUsage: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
  usage: Schema.optional(
    Schema.Struct({
      input_tokens: number,
      output_tokens: number,
      cache_read_input_tokens: Schema.optional(number),
      cache_creation_input_tokens: Schema.optional(number),
    }),
  ),
});
const parseLine = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ type: Schema.String })),
);
const parseStart = Schema.decodeUnknownSync(Schema.fromJsonString(status));
const parseReply = Schema.decodeUnknownSync(Schema.fromJsonString(reply));

function verifyGrokStart(
  line: string | undefined,
  session: string,
  model: string,
  project: boolean,
) {
  const init = parseStart(line);
  // 加载较慢时 CLI 先发布动态分发工具。后续每个 use_tool 仍按实际目标校验。
  const pendingReader =
    init.mcp_servers[0]?.status === "pending" &&
    init.tools.length === 1 &&
    init.tools[0] === "use_tool";
  if (
    init.session_id !== session ||
    init.model !== model ||
    init.skills.length ||
    (project
      ? init.tools.some((name) => !allowedTools.includes(name)) ||
        (!pendingReader && !readerTools.every((name) => init.tools.includes(name))) ||
        init.mcp_servers.length !== 1 ||
        init.mcp_servers[0]?.name !== "chorus" ||
        !["pending", "connected", "ready"].includes(init.mcp_servers[0].status)
      : init.tools.length ||
        init.mcp_servers.some(
          (server) => !["failed", "disabled", "pending"].includes(server.status),
        ))
  )
    throw new Error("Grok Build 未确认受限会话。");
}

const projectMessage = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      session_id: Schema.String,
      parent_tool_use_id: Schema.Null,
      message: Schema.Struct({
        content: Schema.Array(
          Schema.Union([
            Schema.Struct({ type: Schema.Literals(["text", "thinking", "redacted_thinking"]) }),
            Schema.Struct({
              type: Schema.Literal("tool_use"),
              name: Schema.String,
              id: Schema.String,
              input: Schema.Struct({ tool_name: Schema.optional(Schema.String) }),
            }),
            Schema.Struct({ type: Schema.Literal("tool_result"), tool_use_id: Schema.String }),
          ]),
        ),
      }),
    }),
  ),
);
function checkProjectMessage(line: string, session: string, pending: Set<string>) {
  const { session_id, message } = projectMessage(line);
  const type = parseLine(line).type;
  if (session_id !== session || (type !== "user" && type !== "assistant"))
    throw new Error("Grok Build 会话不匹配。");
  for (const item of message.content) {
    if (item.type === "tool_result") {
      if (type !== "user" || !pending.delete(item.tool_use_id))
        throw new Error("Grok Build 未匹配只读工具响应。");
    } else if (type !== "assistant") throw new Error("Grok Build 收到额外输入。");
    else if (item.type === "tool_use") {
      if (
        !allowedTools.includes(item.name) ||
        (item.name === "use_tool" && !readerTools.includes(item.input.tool_name ?? "")) ||
        pending.has(item.id)
      )
        throw new Error("Grok Build 返回了未授权工具。");
      pending.add(item.id);
    }
  }
}

const parsePartial = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      session_id: Schema.String,
      parent_tool_use_id: Schema.Null,
      event: Schema.Union([
        Schema.Struct({
          type: Schema.Literals([
            "message_start",
            "message_delta",
            "message_stop",
            "content_block_stop",
          ]),
        }),
        Schema.Struct({
          type: Schema.Literal("content_block_start"),
          content_block: Schema.Struct({ type: Schema.Literals(["text", "thinking", "tool_use"]) }),
        }),
        Schema.Struct({
          type: Schema.Literal("content_block_delta"),
          delta: Schema.Union([
            Schema.Struct({ type: Schema.Literal("text_delta"), text: Schema.String }),
            Schema.Struct({
              type: Schema.Literals(["thinking_delta", "signature_delta", "input_json_delta"]),
            }),
          ]),
        }),
      ]),
    }),
  ),
);
type OnText = (text: string) => Promise<void>;

// 保留完整回执走原校验。仅转发受限会话的顶层正文，不将思考、工具或子会话送入聊天。
export async function grokTranscript(
  lines: AsyncIterable<string>,
  session: string,
  model: string,
  onText: OnText,
  project = false,
) {
  const receipt: string[] = [];
  for await (const line of lines) {
    if (!line.trim()) continue;
    if (!receipt.length) verifyGrokStart(line, session, model, project);
    const type = parseLine(line).type;
    if (type !== "stream_event") {
      if (
        receipt.length &&
        type !== "assistant" &&
        type !== "result" &&
        !(project && type === "user")
      )
        throw new Error("Grok Build 返回非文本事件。");
      receipt.push(line);
      continue;
    }
    const frame = parsePartial(line);
    if (frame.session_id !== session) throw new Error("Grok Build 会话不匹配。");
    const event = frame.event;
    if (
      !project &&
      ((event.type === "content_block_start" && event.content_block.type === "tool_use") ||
        (event.type === "content_block_delta" && event.delta.type === "input_json_delta"))
    )
      throw new Error("Grok Build 返回非文本事件。");
    if (
      event.type === "content_block_delta" &&
      event.delta.type === "text_delta" &&
      event.delta.text
    )
      await onText(event.delta.text);
  }
  return receipt.join("\n");
}

export function grokResult(
  output: string,
  session: string,
  model: string,
  run: string,
  statusOnly = false,
  project = false,
): RunResult {
  const lines = output
    .trim()
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  verifyGrokStart(lines[0], session, model, project);
  const pending = new Set<string>();
  for (const line of lines.slice(1, -1))
    if (project) checkProjectMessage(line, session, pending);
    else if (parseLine(line).type !== "assistant") throw new Error("Grok Build 返回非文本事件。");
  if (pending.size) throw new Error("Grok Build 只读工具回执不完整。");
  const end = parseReply(lines.at(-1));
  if (end.is_error || end.session_id !== session || !end.result.trim())
    throw new Error("Grok Build 未返回有效交付。");
  const actual = Object.keys(end.modelUsage ?? {});
  const usage = end.usage;
  const cacheReadTokens = usage?.cache_read_input_tokens ?? 0;
  const cacheWriteTokens = usage?.cache_creation_input_tokens ?? 0;
  const inputTokens = (usage?.input_tokens ?? 0) + cacheReadTokens + cacheWriteTokens;
  if (statusOnly && (actual.length || inputTokens || usage?.output_tokens !== 0))
    throw new Error("Grok Build 未确认离线状态。");
  return {
    id: run,
    status: "finished",
    result: end.result,
    ...(actual.length === 1 && modelName.test(actual[0]!) ? { model: { id: actual[0]! } } : {}),
    ...(usage
      ? {
          usage: {
            inputTokens,
            outputTokens: usage.output_tokens,
            cacheReadTokens,
            cacheWriteTokens,
            totalTokens: inputTokens + usage.output_tokens,
          },
        }
      : {}),
  };
}

type Install = NonNullable<Awaited<ReturnType<typeof readGrok>>>;
const parseContext = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      turnCount: number,
      contextTokensUsed: number,
      contextWindowTokens: number,
      compactionCount: Schema.Literal(0),
      hasReverted: Schema.Literal(false),
    }),
  ),
);

async function grokCheckpoint(history: string) {
  try {
    const signals = NodePath.join(history, "signals.json");
    const [meta, chat] = await Promise.all([
      NodeFSP.lstat(signals),
      NodeFSP.lstat(NodePath.join(history, "chat_history.jsonl")),
    ]);
    if (!meta.isFile() || meta.size > 128 * 1024 || !chat.isFile() || !chat.size) return;
    const {
      turnCount,
      contextTokensUsed: usedTokens,
      contextWindowTokens: maxTokens,
    } = parseContext(await NodeFSP.readFile(signals, "utf8"));
    if (!turnCount || !usedTokens || !maxTokens || usedTokens > maxTokens) return;
    return {
      turnCount,
      usage: { usedTokens, maxTokens },
      stamp: [meta.ino, meta.mtimeMs, chat.ino, chat.mtimeMs, chat.size].join(":"),
    };
  } catch {
    // 旧版、压缩、回退或记录不完整时重新提供全文。
    return;
  }
}

type NativeContext = {
  checkpoint?: NonNullable<Awaited<ReturnType<typeof grokCheckpoint>>> & { install: string };
};
type Request = {
  install: Install;
  root: string;
  session: string;
  model: string;
  run: string;
  text?: string;
  effort?: string | undefined;
  fullPrompt?: string;
  context?: NativeContext;
  reader?: CollaborationReader | undefined;
  signal: AbortSignal;
  onText?: OnText;
};
async function invoke({
  install,
  root,
  session,
  model,
  effort,
  run,
  text,
  fullPrompt,
  context,
  reader,
  signal,
  onText,
}: Request) {
  const target = install.models.get(model);
  if (!target || !id.test(session) || signal.aborted) throw new Error("Grok Build 模型不可用。");
  const effortArgs = grokEffortArgs(target.efforts, effort);
  const directory = NodePath.join(root, session);
  await NodeFSP.mkdir(directory, { recursive: true, mode: 0o700 });
  const work = await NodeFSP.realpath(directory);
  const home = NodePath.join(work, "home");
  const grok = NodePath.join(home, ".grok");
  const cwd = NodePath.join(work, "empty");
  const tmp = NodePath.join(work, "tmp");
  const prompt = NodePath.join(work, "input");
  const link = NodePath.join(grok, "config.toml");
  const history = NodePath.join(grok, "sessions", encodeURIComponent(cwd), session);
  await Promise.all(
    [grok, cwd, tmp].map((dir) => NodeFSP.mkdir(dir, { recursive: true, mode: 0o700 })),
  );
  const resume = await NodeFSP.stat(history).then(
    (stat) => stat.isDirectory(),
    () => false,
  );
  // 只清理隔离目录里的本轮配置，不能写回本机配置。
  await NodeFSP.rm(link, { force: true });
  const isolated = reader
    ? grokProjectConfig(await NodeFSP.readFile(install.config, "utf8"), model, reader)
    : undefined;
  if (isolated) await NodeFSP.writeFile(link, isolated.config, { flag: "wx", mode: 0o600 });
  else await NodeFSP.symlink(install.config, link);
  try {
    await NodeFSP.rm(prompt, { force: true });
    // /status 只检查 CLI 实际启用的能力。即使旧版把它当普通消息，也不能联网。
    const statusOnly = text === undefined;
    // CLI 每轮重启，发送前再确认磁盘历史仍与上次交付一致。
    const previous = resume && context ? await grokCheckpoint(history) : undefined;
    const saved = context?.checkpoint;
    if (context) delete context.checkpoint;
    const body =
      fullPrompt !== undefined &&
      (!previous || !saved || saved.install !== install.stamp || saved.stamp !== previous.stamp)
        ? fullPrompt
        : text;
    await NodeFSP.writeFile(prompt, body ?? "/status", { flag: "wx", mode: 0o600 });
    // 空的 --tools 会开放全部工具。Read 禁令也会拒绝 search_tool，直接提供受限 MCP 参数。
    const args = [
      "-D",
      "WORK=" + work,
      "-D",
      "EXECUTABLE=" + install.exe,
      "-D",
      "CONFIG=" + (reader ? link : install.config),
      "-D",
      "BACKEND=" + target.backend,
      ...(reader ? ["-D", "READER=localhost:" + reader.port] : []),
      "-p",
      statusOnly
        ? offlinePolicy
        : reader
          ? policy + '\n(allow network-outbound (remote tcp (param "READER")))'
          : policy,
      install.exe,
      "--system-prompt-override",
      reader
        ? "按当前会话要求回复。只用 use_tool，tool_name 为 chorus__collaboration_files（列路径，可选 contains、offset）或 chorus__collaboration_read（必填 file 相对路径，可选 contains 筛选文本、startLine 起始行）。参数放在 tool_input 里。只报告实际查到的结果。"
        : "按当前会话的要求回复。仅处理收到的文字，不使用工具，不声称做过没有做的操作。",
      "--cwd",
      cwd,
      "--verbatim",
      "--tools",
      "read_file",
      "--disallowed-tools",
      reader ? "read_file,search_tool,Agent" : "read_file,search_tool,use_tool,Agent",
      "--deny",
      "Read",
      "--deny",
      "Edit",
      "--deny",
      "Bash",
      "--permission-mode",
      "dontAsk",
      "--no-memory",
      "--no-plan",
      "--no-subagents",
      "--disable-web-search",
      ...(reader ? readerTools.flatMap((name) => ["--allow", name]) : ["--max-turns", "1"]),
      "--model",
      model,
      ...effortArgs,
      resume ? "--resume" : "--session-id",
      session,
      "--output-format",
      "streaming-messages-json",
      ...(onText ? ["--include-partial-messages"] : []),
      "--prompt-file",
      prompt,
    ];
    const output = await new Promise<string>((resolve, reject) => {
      let transcript: Promise<string> | undefined;
      const child = NodeChildProcess.execFile(
        CLI,
        args,
        {
          cwd,
          env: {
            ...isolated?.env,
            HOME: home,
            GROK_HOME: grok,
            GROK_WORKFLOWS: "0",
            // 协作窗口直接显示原生回复，不需要 CLI 另请模型生成仪表盘摘要。
            GROK_TURN_SUMMARY: "0",
            PATH: "/usr/bin:/bin",
            TMPDIR: tmp + "/",
            LANG: "en_US.UTF-8",
          },
          timeout: statusOnly
            ? resolveProviderProbeTimeoutMs("grok", AUTH_PROBE_TIMEOUT_MS)
            : 300_000,
          maxBuffer: 8 * 1024 * 1024,
          killSignal: "SIGKILL",
          encoding: "utf8",
        },
        (error, out, stderr) => {
          signal.removeEventListener("abort", stop);
          if (
            statusOnly &&
            onText &&
            !out &&
            error?.code === 2 &&
            /unexpected argument .--include-partial-messages/u.test(stderr)
          )
            reject(unsupportedPartial);
          else if (error || signal.aborted) reject(new Error("Grok Build 运行未成功。"));
          else resolve(transcript ?? out);
        },
      );
      function stop() {
        child.kill("SIGKILL");
      }
      if (onText && child.stdout) {
        transcript = grokTranscript(
          NodeReadline.createInterface({ input: child.stdout }),
          session,
          model,
          onText,
          !!reader,
        ).catch((cause) => {
          stop();
          reject(cause);
          return "";
        });
      }
      signal.addEventListener("abort", stop, { once: true });
      if (signal.aborted) stop();
    });
    const result = grokResult(output, session, model, run, statusOnly, !!reader);
    if (context) {
      const next = await grokCheckpoint(history);
      if (next && next.turnCount === (previous?.turnCount ?? 0) + 1)
        context.checkpoint = { ...next, install: install.stamp };
    }
    return result;
  } finally {
    await Promise.all([NodeFSP.unlink(link), NodeFSP.rm(prompt, { force: true })]);
  }
}

// 异常退出可能来不及清理本轮输入和临时配置。只碰私有目录中这两个文件，保留原生会话历史。
const initialized = new Set<string>();
export async function clearGrokInputs(root: string) {
  if (initialized.has(root)) return;
  initialized.add(root);
  for (const entry of await NodeFSP.readdir(root, { withFileTypes: true }).catch(() => [])) {
    if (!entry.isDirectory() || !id.test(entry.name)) continue;
    const dir = NodePath.join(root, entry.name);
    await NodeFSP.rm(NodePath.join(dir, "input"), { force: true });
    const config = NodePath.join(dir, "home", ".grok", "config.toml");
    await NodeFSP.rm(config, { force: true });
  }
}
export function makeGrokRunner(
  home: string,
  root: string,
  random: SecureRandom.SecureRandom["Service"],
  readSession: McpProviderSessions["Service"]["read"],
  binaryPath?: string,
): CursorAgentSdkRunner["Service"] {
  const check = Semaphore.makeUnsafe(1);
  let verified: { key: string; streaming: boolean } | undefined;
  return {
    assertComplete: Effect.void,
    open: Effect.fn("LocalGrok.open")(function* (input) {
      if (!input.threadId.startsWith(workThreadPrefix))
        return yield* fail("本机 Grok Build 只用于协作工作会话。");
      const session = input.agentId ?? (yield* random.uuidV4());
      if (!id.test(session)) return yield* fail("无效的 Grok Build 会话。");
      const context: NativeContext = {};
      let active: AbortController | undefined;
      const close = Effect.sync(() => active?.abort());
      const send: CursorAgentSdkSession["send"] = Effect.fn("LocalGrok.send")(function* (request) {
        const text = request.message;
        const model = request.options?.model?.id;
        if (
          !model ||
          typeof text !== "string" ||
          !text.trim() ||
          request.summarize ||
          request.resume ||
          request.options?.mcpServers
        )
          return yield* fail("本机 Grok Build 只接受明确指定模型的文本请求。");
        const reader = collaborationReader(
          yield* readSession(input.threadId),
          input.threadId,
          ProviderInstanceId.make(localGrokId),
        );
        if (!reader && !input.threadId.includes("-limited-"))
          return yield* fail("未取得当前工作会话的只读工具授权。");
        if (request.onPromptReady)
          yield* request.onPromptReady.pipe(
            Effect.mapError(
              (cause) => new CursorAgentSdkRunnerError({ method: "run.start", cause }),
            ),
          );
        const runId = yield* random.uuidV4();
        // oxlint-disable-next-line effecttsgo/abort-controller-in-effect -- SDK cancel and close must stop just this run and wait for process exit.
        const ctrl = new AbortController();
        active = ctrl;
        const run = <A>(task: (signal: AbortSignal) => Promise<A>) =>
          Effect.tryPromise({
            try: (signal) =>
              task(
                AbortSignal.any([
                  signal,
                  ctrl.signal,
                  ...(request.startSignal ? [request.startSignal] : []),
                ]),
              ),
            catch: () =>
              fail(
                "未取得本机 Grok Build 的有效回执，请检查本机模型、连接和工具限制。未切换模型。",
              ),
          });
        // 只串行化首次检查。不同原生会话的正文仍可并行发送。
        const ready = check.withPermits(1)(
          Effect.gen(function* () {
            const install = yield* Effect.promise(() => readGrok(home, binaryPath));
            if (!install?.models.has(model)) return yield* fail("Grok Build 模型不可用。");
            const key = install.stamp + ":" + model;
            if (verified?.key !== key) {
              const pilot = yield* random.uuidV4();
              const streaming = yield* run(async (signal) => {
                const probe = { install, root, session: pilot, run: pilot, model, signal };
                try {
                  await invoke({ ...probe, onText: async () => {} });
                  return true;
                } catch (cause) {
                  // 仅离线 /status 可降级，真实会话从不重发。
                  if (cause !== unsupportedPartial) throw cause;
                  await invoke(probe);
                  return false;
                } finally {
                  await NodeFSP.rm(NodePath.join(root, pilot), { recursive: true, force: true });
                }
              });
              verified = { key, streaming };
            }
            return { install, streaming: verified.streaming };
          }),
        );
        const onDelta = request.onDelta;
        const runtime = yield* Effect.context();
        const wait = ready.pipe(
          Effect.flatMap(({ install, streaming }) =>
            run((signal) =>
              invoke({
                install,
                root,
                session,
                run: runId,
                reader,
                ...(streaming && onDelta
                  ? {
                      onText: (body: string) =>
                        Effect.runPromiseWith(runtime)(onDelta({ type: "text-delta", text: body })),
                    }
                  : {}),
                effort: request.options?.model && cursorSdkReasoningEffort(request.options.model),
                text,
                ...(request.fullPrompt === undefined ? {} : { fullPrompt: request.fullPrompt }),
                context,
                model,
                signal,
              }),
            ),
          ),
          Effect.catchIf(
            () => ctrl.signal.aborted || request.startSignal?.aborted === true,
            () => Effect.succeed<RunResult>({ id: runId, status: "cancelled" }),
          ),
          Effect.ensuring(
            Effect.sync(() => {
              if (active === ctrl) active = undefined;
            }),
          ),
        );
        return { agentId: session, runId, wait, cancel: Effect.sync(() => ctrl.abort()) };
      });
      return {
        agentId: session,
        send,
        listMessages: Effect.succeed([]),
        close,
        readContextUsage: Effect.sync(() => context.checkpoint?.usage),
      };
    }),
  };
}
