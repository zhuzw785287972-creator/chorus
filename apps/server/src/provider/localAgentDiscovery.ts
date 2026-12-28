import { localGrokId } from "@t3tools/contracts/collaboration";
import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ProviderInstanceConfig,
} from "@t3tools/contracts/providerInstance";
import { resolveProviderInstanceEnabled } from "@t3tools/contracts/settings";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { resolveCommandPaths } from "@t3tools/shared/shell";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";
import * as NodeUtil from "node:util";
import { ServerSettingsService } from "../serverSettings.ts";

const commands = [
  ["codex", "codex"],
  [localGrokId, "grok", "cursor", "Grok Build · 本机"],
  ["omp-local", "omp", "acpRegistry", "OMP"],
  ["claudeAgent", "claude"],
  ["opencode", "opencode"],
  ["githubCopilot", "copilot"],
  ["kiro", "kiro-cli"],
  ["pi", "pi"],
  ["muse", "muse"],
  ["fx", "fx"],
  ["antigravity", "agy"],
] as const;

const ompArgs = [
  "acp",
  "--no-tools",
  "--no-extensions",
  "--no-skills",
  "--no-rules",
  "--no-lsp",
  "--no-context-files",
  "--no-title",
  "--offline",
];

function configOf(instance: ProviderInstanceConfig | undefined) {
  return (instance?.config ?? {}) as Record<string, unknown>;
}

export const discoverLocalAgents = Effect.fn("ProviderRegistry.discoverLocalAgents")(
  function* () {
    const env = yield* HostProcess.Environment;
    if (env.T3CODE_COLLABORATION_DESKTOP !== "1" || (yield* HostProcess.Platform) !== "darwin")
      return;
    const settings = yield* ServerSettingsService;
    if (settings.managedPolicy) return;
    const { providerInstances } = yield* settings.getSettings;
    const home = yield* HostProcess.HomeDirectory;
    const path = yield* Path.Path;
    const dirs = [
      ...(env.PATH ?? "").split(":").filter((dir) => path.isAbsolute(dir)),
      path.join(home, ".local/bin"),
      "/opt/homebrew/bin",
      "/usr/local/bin",
      path.join(home, ".bun/bin"),
      path.join(home, ".grok/bin"),
      path.join(home, ".opencode/bin"),
    ];
    const codexDirs = ["/Applications", path.join(home, "Applications")].flatMap((root) => [
      path.join(root, "ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS"),
      path.join(root, "ChatGPT.app/Contents/Resources/codex-cli/bin"),
      path.join(root, "Codex.app/Contents/Resources"),
    ]);
    const additions: Record<string, ProviderInstanceConfig> = {};
    yield* Effect.forEach(
      commands,
      ([id, command, kind = id, displayName]) =>
        Effect.gen(function* () {
          const instanceId = ProviderInstanceId.make(id);
          const driver = ProviderDriverKind.make(kind);
          const current = providerInstances[instanceId];
          const key = command === "omp" ? "commandPath" : "binaryPath";
          const config = configOf(current);
          if (current) {
            if (current.driver !== driver || !resolveProviderInstanceEnabled(current)) return;
            // 首次配置的空 Grok 路径可补齐。用户改过路径后不再跟随检测结果。
            const automatic = config.discoveredPath && config[key] === config.discoveredPath;
            if (!automatic && !(id === localGrokId && !config.binaryPath)) return;
          } else if (
            Object.values(providerInstances).some((entry) => {
              const existing = configOf(entry);
              // 普通实例不提供本机协作能力。允许两种模式共存，但保留同名工具的禁用选择。
              if (id !== kind && entry.enabled !== false && existing.enabled !== false)
                return false;
              if (entry.driver === "acpRegistry") {
                return (
                  existing.agentId === command ||
                  (typeof existing.commandPath === "string" &&
                    path.basename(existing.commandPath) === command)
                );
              }
              return entry.driver === driver && (id !== localGrokId || !!existing.binaryPath);
            })
          )
            return;
          const search = command === "codex" ? [...dirs, ...codexDirs] : dirs;
          const [binary] = yield* resolveCommandPaths(command, {
            env: { PATH: search.join(":") },
            until: () => true,
          });
          if (!binary || config[key] === binary) return;
          additions[id] = {
            driver,
            enabled: true,
            ...(displayName ? { displayName } : {}),
            ...current,
            config: {
              ...(command === "codex" ? { setupMode: "existing" } : {}),
              ...(command === "omp" ? { source: "local", commandArgs: ompArgs } : {}),
              ...config,
              [key]: binary,
              discoveredPath: binary,
            },
          };
        }),
      { concurrency: 4, discard: true },
    );
    if (Object.keys(additions).length === 0) return;
    // providerInstances 是整表替换。校验写锁内的最新快照，避免覆盖扫描期间的手动修改。
    yield* settings.updateSettings(
      { providerInstances: { ...providerInstances, ...additions } },
      (latest) => NodeUtil.isDeepStrictEqual(latest.providerInstances, providerInstances),
    );
  },
  Effect.catch(() => Effect.logWarning("Local agent discovery could not update settings.")),
);
