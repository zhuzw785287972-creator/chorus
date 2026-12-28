// oxlint-disable effecttsgo/node-builtin-import -- Run the installed CLI in a private macOS sandbox with a bounded output and a killable process.
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import { parse } from "smol-toml";
import type { RunResult } from "@cursor/sdk";
import { workThreadPrefix } from "@t3tools/contracts/collaboration";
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
const fail = (message: string) =>
  new CursorAgentSdkRunnerError({ method: "grok-local", cause: new Error(message) });

export function localModels(source: string) {
  const config = parse(source);
  const targets = new Map<string, string>();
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
    )
      targets.set(slug, "localhost:" + url.port);
  }
  return targets;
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

const number = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const status = Schema.Struct({
  type: Schema.Literal("system"),
  session_id: Schema.String,
  model: Schema.String,
  tools: Schema.Array(Schema.String),
  skills: Schema.Array(Schema.Unknown),
  mcp_servers: Schema.Array(Schema.Struct({ status: Schema.String })),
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

export function grokResult(
  output: string,
  session: string,
  model: string,
  run: string,
  statusOnly = false,
): RunResult {
  const lines = output
    .trim()
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const init = parseStart(lines[0]);
  if (
    init.session_id !== session ||
    init.model !== model ||
    init.tools.length ||
    init.skills.length ||
    init.mcp_servers.some((server) => !["failed", "disabled", "pending"].includes(server.status))
  )
    throw new Error("Grok Build 未确认受限会话。");
  for (const line of lines.slice(1, -1))
    if (parseLine(line).type !== "assistant") throw new Error("Grok Build 返回非文本事件。");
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
  fullPrompt?: string;
  context?: NativeContext;
  signal: AbortSignal;
};
async function invoke({
  install,
  root,
  session,
  model,
  run,
  text,
  fullPrompt,
  context,
  signal,
}: Request) {
  const backend = install.models.get(model);
  if (!backend || !id.test(session) || signal.aborted) throw new Error("Grok Build 模型不可用。");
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
  // 进程异常退出后只清理本会话的临时链接，不写入用户的 Grok 目录。
  if ((await NodeFSP.lstat(link).catch(() => undefined))?.isSymbolicLink())
    await NodeFSP.unlink(link);
  await NodeFSP.symlink(install.config, link);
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
    // 空的 --tools 在 CLI 中代表开放全部工具。先设白名单，再禁用白名单和工具发现入口。
    const args = [
      "-D",
      "WORK=" + work,
      "-D",
      "EXECUTABLE=" + install.exe,
      "-D",
      "CONFIG=" + install.config,
      "-D",
      "BACKEND=" + backend,
      "-p",
      statusOnly ? offlinePolicy : policy,
      install.exe,
      "--system-prompt-override",
      "按当前会话的要求回复。仅处理收到的文字，不使用工具，不声称做过没有做的操作。",
      "--cwd",
      cwd,
      "--verbatim",
      "--tools",
      "read_file",
      "--disallowed-tools",
      "read_file,search_tool,use_tool,Agent",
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
      "--max-turns",
      "1",
      "--model",
      model,
      resume ? "--resume" : "--session-id",
      session,
      "--output-format",
      "streaming-messages-json",
      "--prompt-file",
      prompt,
    ];
    const output = await new Promise<string>((resolve, reject) => {
      const child = NodeChildProcess.execFile(
        CLI,
        args,
        {
          cwd,
          env: {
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
        (error, out) => {
          signal.removeEventListener("abort", stop);
          if (error || signal.aborted) reject(new Error("Grok Build 运行未成功。"));
          else resolve(out);
        },
      );
      function stop() {
        child.kill("SIGKILL");
      }
      signal.addEventListener("abort", stop, { once: true });
      if (signal.aborted) stop();
    });
    const result = grokResult(output, session, model, run, statusOnly);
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

// 异常退出可能来不及清理本轮输入和临时配置链接。只碰私有目录中这两个文件，保留原生会话历史。
const initialized = new Set<string>();
export async function clearGrokInputs(root: string) {
  if (initialized.has(root)) return;
  initialized.add(root);
  for (const entry of await NodeFSP.readdir(root, { withFileTypes: true }).catch(() => [])) {
    if (!entry.isDirectory() || !id.test(entry.name)) continue;
    const dir = NodePath.join(root, entry.name);
    await NodeFSP.rm(NodePath.join(dir, "input"), { force: true });
    const config = NodePath.join(dir, "home", ".grok", "config.toml");
    if ((await NodeFSP.lstat(config).catch(() => undefined))?.isSymbolicLink())
      await NodeFSP.unlink(config);
  }
}
export function makeGrokRunner(
  home: string,
  root: string,
  random: SecureRandom.SecureRandom["Service"],
  binaryPath?: string,
): CursorAgentSdkRunner["Service"] {
  const check = Semaphore.makeUnsafe(1);
  let verified: string | undefined;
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
            if (verified !== key) {
              const pilot = yield* random.uuidV4();
              yield* run(async (signal) => {
                try {
                  await invoke({
                    install,
                    root,
                    session: pilot,
                    run: pilot,
                    model,
                    signal,
                  });
                } finally {
                  await NodeFSP.rm(NodePath.join(root, pilot), { recursive: true, force: true });
                }
              });
              verified = key;
            }
            return install;
          }),
        );
        const wait = ready.pipe(
          Effect.flatMap((install) =>
            run((signal) =>
              invoke({
                install,
                root,
                session,
                run: runId,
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
