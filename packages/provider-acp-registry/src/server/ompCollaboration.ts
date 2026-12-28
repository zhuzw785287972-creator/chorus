import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import { workThreadPrefix } from "@t3tools/contracts/collaboration";
import { resolveSelfInvocation } from "@t3tools/shared/nodeRuntime";
import * as Cache from "effect/Cache";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type { Usage } from "effect-acp/compat";
import * as Errors from "effect-acp/errors";
import {
  AcpProviderCapabilities,
  makeAcpAdapter,
  type AcpAdapterRuntimeInput,
} from "@t3tools/provider-acp/server/adapter";
import * as Runtime from "@t3tools/provider-acp/server/AcpSessionRuntime";
import { McpProviderSessions } from "@t3tools/provider-core/server/McpProviderSessions";
import {
  ProviderAdapterProtocolError,
  type ProviderAdapterOpenSessionInput,
} from "@t3tools/provider-core/server/ProviderAdapter";
import { acpRegistryProbeFailure, acpRegistryProbeResult } from "./probe.ts";
import { detectLocalOmp, prepareLocalOmp, type LocalOmp } from "./localOmp.ts";

const driver = ProviderDriverKind.make("acpRegistry");
const readOnly = Schema.is(
  Schema.Struct({ type: Schema.Literal("readOnly"), networkAccess: Schema.Literal(false) }),
);

// OMP 省略零缓存，输入与缓存分开上报。只有合计与回执一致时才转换为 T3 的总输入。
export function ompPromptUsage(usage: Usage): Usage {
  const cachedReadTokens = usage.cachedReadTokens ?? 0;
  const cachedWriteTokens = usage.cachedWriteTokens ?? 0;
  const inputTokens = usage.inputTokens + cachedReadTokens + cachedWriteTokens;
  return inputTokens + usage.outputTokens === usage.totalTokens
    ? { ...usage, inputTokens, cachedReadTokens, cachedWriteTokens }
    : usage;
}

export const makeOmpCollaboration = Effect.fn("OmpCollaboration.make")(function* (
  instanceId: ProviderInstanceId,
  commandPath: string,
  home: string,
  environment: NodeJS.ProcessEnv,
) {
  const fs = yield* FileSystem.FileSystem;
  const unavailable = () =>
    new Errors.AcpSpawnError({ command: "omp", cause: new Error("OMP 本机隔离环境不可用。") });
  const detect = Effect.promise(() => detectLocalOmp(commandPath, home, environment));
  // 探测与执行都只向原生 ACP 传递隔离进程，宿主目录、环境、MCP 和文件桥不进入会话。
  const start = Effect.fn("OmpCollaboration.start")(function* (
    install: LocalOmp,
    input?: AcpAdapterRuntimeInput,
  ) {
    const work = yield* fs.makeTempDirectoryScoped({ prefix: "t3-omp-" });
    const spawn = yield* Effect.tryPromise({
      try: () => prepareLocalOmp(install, work),
      catch: unavailable,
    });
    const context = yield* Layer.build(
      Runtime.layer({
        ...input,
        spawn: { ...spawn, extendEnv: false, shell: false },
        cwd: spawn.cwd,
        clientInfo: input?.clientInfo ?? { name: "t3-code-provider-test", version: "0.0.0" },
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
        mcpServers: [],
        acpMcpServers: [],
        httpMcpServers: [],
        extraRoots: [],
        authenticateOnAuthRequired: false,
      }),
    );
    return yield* Runtime.AcpSessionRuntime.pipe(Effect.provide(context));
  });

  // 桌面端补齐 PATH 后会再刷新一次。只复用同一安装与配置的成功目录，工作会话仍独立启动。
  const catalog = yield* Cache.makeWith(
    (install: LocalOmp) =>
      Effect.gen(function* () {
        const runtime = yield* start(install);
        const started = yield* runtime.start();
        if (started.initializeResult.agentInfo?.name.toLowerCase() !== "omp") return;
        const result = acpRegistryProbeResult(instanceId, started);
        return { ...result, models: result.models.filter((m) => install.models.has(m.id)) };
      }).pipe(
        Effect.scoped,
        Effect.catch((error) =>
          Effect.succeed(
            error._tag !== "PlatformError" &&
              acpRegistryProbeFailure(error).reason === "authentication_failed"
              ? ("login" as const)
              : undefined,
          ),
        ),
        Effect.timeout("12 seconds"),
        Effect.orElseSucceed(() => undefined),
      ),
    {
      capacity: 1,
      requireServicesAt: "lookup",
      timeToLive: (exit) =>
        Exit.isSuccess(exit) && exit.value && exit.value !== "login" && exit.value.models.length
          ? Duration.seconds(10)
          : Duration.zero,
    },
  );
  const probe = detect.pipe(
    Effect.flatMap((install) => (install ? Cache.get(catalog, install) : Effect.undefined)),
  );

  const makeAdapter = Effect.gen(function* () {
    const sessions = yield* McpProviderSessions;
    const adapter = yield* makeAcpAdapter({
      instanceId,
      environment: {},
      selfInvocation: yield* resolveSelfInvocation(),
      flavor: {
        driver,
        alwaysSetModel: true,
        reportsPromptContext: true,
        capabilities: {
          ...AcpProviderCapabilities,
          turns: { ...AcpProviderCapabilities.turns, supportsSteeringByInterruptRestart: false },
        },
        makeRuntime: (input) =>
          detect.pipe(
            Effect.flatMap((install) =>
              install ? start(install, input) : Effect.fail(unavailable()),
            ),
            Effect.map((runtime): Runtime.AcpSessionRuntime["Service"] => ({
              ...runtime,
              prompt: (...args) =>
                runtime
                  .prompt(...args)
                  .pipe(
                    Effect.map((response) =>
                      response.usage
                        ? { ...response, usage: ompPromptUsage(response.usage) }
                        : response,
                    ),
                  ),
            })),
            Effect.mapError(
              () =>
                new Errors.AcpSpawnError({
                  command: "omp",
                  cause: new Error("未能启动 OMP 隔离会话。"),
                }),
            ),
          ),
      },
    }).pipe(
      Effect.provideService(McpProviderSessions, {
        ...sessions,
        read: () => Effect.undefined,
      }),
    );
    return {
      ...adapter,
      openSession: (input: ProviderAdapterOpenSessionInput) => {
        if (
          !input.threadId.startsWith(workThreadPrefix) ||
          !input.threadId.includes("-limited-") ||
          input.runtimePolicy.approvalPolicy !== "never" ||
          !readOnly(input.runtimePolicy.sandboxPolicy)
        )
          return Effect.fail(
            new ProviderAdapterProtocolError({
              driver,
              detail: "本机 OMP 只支持文字和指定文件的协作会话。",
            }),
          );
        return adapter.openSession(input);
      },
    };
  });
  return { probe, makeAdapter, invalidateCaches: Cache.invalidateAll(catalog) };
});
