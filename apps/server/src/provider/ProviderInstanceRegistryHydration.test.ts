import * as NodeServices from "@effect/platform-node/NodeServices";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { discoverLocalAgents } from "./localAgentDiscovery.ts";
import { ProjectId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { SecretProviderId } from "@t3tools/contracts/secretReference";
import {
  DEFAULT_SERVER_SETTINGS,
  SecretProviderKind,
  type ServerSettings,
} from "@t3tools/contracts/settings";
import { it as effectIt } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { describe, expect, it } from "vite-plus/test";
import { ServerSettingsService } from "../serverSettings.ts";
import {
  deriveProviderInstanceConfigMap,
  layerSettingsWatcher,
} from "./ProviderInstanceRegistryHydration.ts";
import { ProviderInstanceRegistryMutator } from "./ProviderInstanceRegistryMutator.ts";

const projectId = ProjectId.make("project-a");
const instanceId = ProviderInstanceId.make("codex_work");

function settingsWith(overrides: Partial<ServerSettings>): ServerSettings {
  return { ...DEFAULT_SERVER_SETTINGS, ...overrides };
}

describe("deriveProviderInstanceConfigMap", () => {
  it("turns a machine-disabled instance on when a project enables it", () => {
    const settings = settingsWith({
      providerInstances: {
        [instanceId]: { driver: ProviderDriverKind.make("codex"), enabled: false },
      },
      projectSettingsOverrides: {
        [projectId]: { providerInstances: { [instanceId]: { enabled: true } } },
      },
    });

    const merged = deriveProviderInstanceConfigMap(settings);

    expect(merged[instanceId]).toEqual({ driver: ProviderDriverKind.make("codex"), enabled: true });
  });

  it("ignores a project override that disables an instance, leaving the machine's config in charge", () => {
    const settings = settingsWith({
      providerInstances: {
        [instanceId]: { driver: ProviderDriverKind.make("codex"), enabled: true },
      },
      projectSettingsOverrides: {
        [projectId]: { providerInstances: { [instanceId]: { enabled: false } } },
      },
    });

    const merged = deriveProviderInstanceConfigMap(settings);

    expect(merged[instanceId]).toBe(settings.providerInstances[instanceId]);
  });
});

describe("layerSettingsWatcher", () => {
  const provider = (label: string) => ({
    [SecretProviderId.make("personal")]: {
      kind: SecretProviderKind.make("one_password"),
      label,
      config: { account: "my" },
    },
  });

  const watch = (initial: ServerSettings | undefined) =>
    Effect.gen(function* () {
      const changes = yield* Queue.unbounded<ServerSettings>();
      const reconciled = yield* Queue.unbounded<void>();
      let reloads = 0;
      const mutator = Layer.succeed(ProviderInstanceRegistryMutator, {
        reconcile: () => Queue.offer(reconciled, undefined),
        reloadSecrets: () => Effect.sync(() => void reloads++),
        rebuild: () => Effect.void,
        applySecret: () => Effect.succeed([]),
      });
      yield* Layer.build(
        layerSettingsWatcher(Stream.fromQueue(changes), initial).pipe(Layer.provide(mutator)),
      );
      return {
        reloads: () => reloads,
        // Changes run one at a time, so the repeat's reconcile means the first one's reload decision is done.
        change: (settings: ServerSettings) =>
          Queue.offerAll(changes, [settings, settings]).pipe(
            Effect.andThen(Queue.take(reconciled)),
            Effect.andThen(Queue.take(reconciled)),
          ),
      };
    });

  effectIt.effect(
    "retries unreadable secrets when a secret provider changes, not when it is renamed",
    () =>
      Effect.gen(function* () {
        const settings = yield* ServerSettingsService;
        const { reloads, change } = yield* watch(yield* settings.getSettings);

        yield* change(yield* settings.updateSettings({ secretProviders: provider("Personal") }));
        expect(reloads()).toBe(1);

        // A label is not read by any vault, so renaming a provider retries nothing.
        yield* change(yield* settings.updateSettings({ secretProviders: provider("Renamed") }));
        expect(reloads()).toBe(1);
      }).pipe(Effect.scoped, Effect.provide(ServerSettingsService.layerTest())),
  );
});

effectIt.layer(NodeServices.layer)("collaboration desktop CLI discovery", (it) => {
  it.effect(
    "uses login PATH, preserves opt-outs and manual settings, and follows moved auto paths",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const home = yield* fs.makeTempDirectoryScoped();
        const bin = path.join(home, "bin");
        const local = path.join(home, ".local/bin");
        yield* fs.makeDirectory(bin);
        yield* fs.makeDirectory(local, { recursive: true });
        for (const name of ["codex", "grok", "omp", "claude", "kiro-cli", "opencode"]) {
          const command = path.join(bin, name);
          yield* fs.writeFileString(command, "#!/bin/sh\nexit 1\n");
          yield* fs.chmod(command, 0o755);
        }
        const fallback = path.join(local, "codex");
        yield* fs.copyFile(path.join(bin, "codex"), fallback);
        yield* fs.chmod(fallback, 0o755);
        const custom = {
          driver: ProviderDriverKind.make("opencode"),
          config: { binaryPath: "/custom/cli" },
        };
        const disabled = { driver: ProviderDriverKind.make("kiro"), enabled: false };
        const manualOmp = {
          driver: ProviderDriverKind.make("acpRegistry"),
          enabled: true,
          config: { source: "local", commandPath: "/custom/omp", commandArgs: ["acp"] },
        };
        const manualGrok = {
          driver: ProviderDriverKind.make("cursor"),
          enabled: true,
          config: { binaryPath: "/custom/grok" },
        };
        const settings = yield* ServerSettingsService;
        yield* settings.updateSettings({
          providerInstances: {
            [ProviderInstanceId.make("office")]: custom,
            [ProviderInstanceId.make("manual-omp")]: manualOmp,
            [ProviderInstanceId.make("cursor")]: manualGrok,
            [ProviderInstanceId.make("kiro")]: disabled,
          },
        });
        const scan = discoverLocalAgents().pipe(
          Effect.provideService(HostProcess.HomeDirectory, home),
          Effect.provideService(HostProcess.Platform, "darwin"),
          Effect.provideService(HostProcess.Environment, {
            T3CODE_COLLABORATION_DESKTOP: "1",
            PATH: bin,
          }),
        );
        yield* scan;
        const first = (yield* settings.getSettings).providerInstances;
        expect(first).toMatchObject({
          codex: { config: { binaryPath: path.join(bin, "codex"), setupMode: "existing" } },
          "grok-local": { driver: "cursor", config: { binaryPath: path.join(bin, "grok") } },
          "omp-local": {
            driver: "acpRegistry",
            config: {
              source: "local",
              commandPath: path.join(bin, "omp"),
              commandArgs: expect.arrayContaining(["acp", "--no-tools"]),
            },
          },
          claudeAgent: { enabled: true },
          office: custom,
          "manual-omp": manualOmp,
          cursor: manualGrok,
          kiro: disabled,
        });
        expect(first).not.toHaveProperty("opencode");
        yield* scan;
        expect((yield* settings.getSettings).providerInstances).toEqual(first);
        const grok = ProviderInstanceId.make("grok-local");
        const entry = first[grok]!;
        yield* settings.updateProviderInstance({
          operation: "upsert",
          instanceId: grok,
          instance: {
            ...entry,
            config: { ...(entry.config as object), binaryPath: "/custom/grok" },
          },
        });
        yield* fs.remove(path.join(bin, "codex"));
        yield* scan;
        expect((yield* settings.getSettings).providerInstances).toMatchObject({
          codex: { config: { binaryPath: fallback } },
          "grok-local": { config: { binaryPath: "/custom/grok" } },
          office: custom,
          "manual-omp": manualOmp,
          cursor: manualGrok,
          kiro: disabled,
        });
        yield* settings.updateSettings({
          providerInstances: {
            [ProviderInstanceId.make("manual-omp")]: { ...manualOmp, enabled: false },
            [ProviderInstanceId.make("cursor")]: { ...manualGrok, enabled: false },
          },
        });
        yield* scan;
        const optedOut = (yield* settings.getSettings).providerInstances;
        expect(optedOut).not.toHaveProperty("omp-local");
        expect(optedOut).not.toHaveProperty("grok-local");
      }).pipe(Effect.provide(ServerSettingsService.layerTest())),
  );
  it.effect("does not modify provider settings on managed machines", () =>
    Effect.gen(function* () {
      const settings = yield* ServerSettingsService;
      const before = yield* settings.getSettings;
      yield* discoverLocalAgents();
      expect(yield* settings.getSettings).toBe(before);
    }).pipe(
      Effect.provideService(HostProcess.Environment, { T3CODE_COLLABORATION_DESKTOP: "1" }),
      Effect.provideService(HostProcess.Platform, "darwin"),
      Effect.provide(
        ServerSettingsService.layerTest({}, { organization: "managed", lockedSettings: [] }),
      ),
    ),
  );
});
