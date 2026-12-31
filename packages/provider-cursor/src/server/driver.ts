import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import { ProviderSetupError } from "@t3tools/contracts/providerSetup";
import type { ServerProviderModel } from "@t3tools/contracts/server";
import { CursorSettings } from "../settings.ts";
import type { SDKModel } from "@cursor/sdk";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import { cursorRateModel } from "./accountUsage.ts";
import { readCursorUsageLimits } from "./usageLimits.ts";

import {
  makeLazyProviderAdapter,
  makeLazyProviderTextGeneration,
} from "@t3tools/provider-core/server/lazyAdapter";
import { turnScopedSelectionTransition } from "@t3tools/provider-core/server/selectionTransition";
import * as ProviderHost from "@t3tools/provider-core/server/ProviderHost";
import type { CursorAdapterDriverEnv } from "./adapter.ts";
import { CursorProviderCapabilities, localCapabilities } from "./capabilities.ts";
import { McpProviderSessions } from "@t3tools/provider-core/server/McpProviderSessions";
import { localGrokId } from "@t3tools/contracts/collaboration";
import { TextGenerationError } from "@t3tools/contracts/git";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { createModelCapabilities } from "@t3tools/shared/model";
import { buildServerProvider } from "@t3tools/provider-core/server/snapshotProbe";
import * as DateTime from "effect/DateTime";
import { clearGrokInputs, makeGrokRunner, readGrok } from "./localGrok.ts";
import { ProviderDriverError } from "@t3tools/provider-core/server/errors";
import { buildInitialCursorProviderSnapshot, checkCursorProviderStatus } from "./status.ts";
import * as CursorSdkCatalog from "./CursorSdkCatalog.ts";
import { makeManagedServerProvider } from "@t3tools/provider-core/server/managedProvider";
import {
  defaultProviderContinuationIdentity,
  type ProviderDriver,
  type ProviderInstance,
} from "@t3tools/provider-core/server/driver";
import { withInstanceIdentity } from "@t3tools/provider-core/server/instanceIdentity";
import { mergeProviderInstanceEnvironment } from "@t3tools/provider-core/server/instanceEnvironment";
import { makeManualOnlyProviderMaintenanceCapabilities } from "@t3tools/provider-core/server/maintenanceResolver";
import {
  haveProviderSnapshotSettingsChanged,
  makeProviderSnapshotSettingsSource,
  type ProviderSnapshotSettings,
} from "@t3tools/provider-core/server/snapshotSettings";
import { DEFAULT_CURSOR_API_ENDPOINT } from "./apiKey.ts";
import { readCursorEnabledPlugins } from "./enabledPlugins.ts";
import { probeCursorSkills } from "./skills.ts";
import { makeCursorAuth } from "./auth.ts";
import * as CursorCredentialStore from "./credentialStore.ts";
import * as CursorAgentSdk from "./CursorAgentSdk.ts";
import * as CursorSdk from "./CursorSdk.ts";
import * as CursorUsageAccounts from "./CursorUsageAccounts.ts";

const decodeCursorSettings = Schema.decodeSync(CursorSettings);
const isSdkRunnerError = Schema.is(CursorAgentSdk.CursorAgentSdkRunnerError);

const DRIVER_KIND = ProviderDriverKind.make("cursor");
const grokEffortLabels = new Map([
  ["none", "关闭"],
  ["low", "低"],
  ["medium", "中"],
  ["high", "高"],
  ["xhigh", "超高"],
  ["max", "最高"],
]);

const MAINTENANCE_CAPABILITIES = makeManualOnlyProviderMaintenanceCapabilities({
  provider: DRIVER_KIND,
  packageName: null,
});

export type CursorDriverEnv =
  | CursorAdapterDriverEnv
  | SecureRandom.SecureRandom
  | FileSystem.FileSystem
  | Path.Path
  | HttpClient.HttpClient
  | CursorSdk.CursorSdk
  | ProviderHost.ProviderHost;

export const CursorDriver: ProviderDriver<
  CursorSettings,
  CursorDriverEnv,
  CursorUsageAccounts.CursorUsageAccounts
> = {
  driverKind: DRIVER_KIND,
  metadata: {
    displayName: "Grok Build",
    supportsMultipleInstances: true,
  },
  configSchema: CursorSettings,
  defaultConfig: (): CursorSettings => decodeCursorSettings({}),
  usage: {
    kind: "scan",
    provider: "cursor",
    rateModel: cursorRateModel,
    scan: ({ instances, windowStartMs, retentionCutoffMs, awaitRefresh }) =>
      CursorUsageAccounts.CursorUsageAccounts.pipe(
        Effect.flatMap((accounts) =>
          accounts.scan({
            instances,
            windowStartMs,
            retentionCutoffMs,
            awaitRefresh,
          }),
        ),
      ),
  },
  create: Effect.fn("CursorDriver.create")(function* ({
    instanceId,
    displayName,
    accentColor,
    environment,
    enabled,
    config,
  }) {
    const host = yield* ProviderHost.ProviderHost;
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const httpClient = yield* HttpClient.HttpClient;
    const sdkRunner = yield* CursorAgentSdk.CursorAgentSdkRunner;
    const processEnv = yield* mergeProviderInstanceEnvironment(environment);
    const continuationIdentity = defaultProviderContinuationIdentity({
      driverKind: DRIVER_KIND,
      instanceId,
    });
    const local = instanceId === localGrokId;
    const name = displayName ?? (local ? "Grok Build · 本机" : "Grok Build");
    const stampIdentity = withInstanceIdentity({
      instanceId,
      driverKind: DRIVER_KIND,
      displayName: name,
      accentColor,
      continuationGroupKey: continuationIdentity.continuationKey,
    });
    const effectiveConfig = { ...config, enabled } satisfies CursorSettings;
    if (local) {
      const home =
        (yield* HostProcess.Platform) === "darwin" ? yield* HostProcess.HomeDirectory : "";
      const random = yield* SecureRandom.SecureRandom;
      const sessions = yield* McpProviderSessions;
      const root = path.join(host.paths.stateDir, "grok-local");
      yield* Effect.tryPromise({
        try: () => clearGrokInputs(root),
        catch: (cause) =>
          new ProviderDriverError({
            driver: DRIVER_KIND,
            instanceId,
            detail: "本机 Grok 临时输入清理失败。",
            cause,
          }),
      });
      const localSnapshot = Effect.fn("Grok.localSnapshot")(function* (phase: "initial" | "probe") {
        const install =
          enabled && phase === "probe"
            ? yield* Effect.promise(() => readGrok(home, config.binaryPath))
            : undefined;
        const models = Array.from(install?.models ?? [], ([slug, { efforts }]) => ({
          slug,
          name: slug,
          isCustom: false,
          capabilities: createModelCapabilities({
            optionDescriptors:
              efforts.length > 1
                ? [
                    {
                      id: "effort",
                      role: "reasoning",
                      type: "select",
                      label: "推理强度",
                      options: efforts.map((id) => ({ id, label: grokEffortLabels.get(id) ?? id })),
                    },
                  ]
                : [],
          }),
          supportsTextGeneration: false,
          notice:
            (efforts.length === 1
              ? `推理强度固定为 ${grokEffortLabels.get(efforts[0]!) ?? efforts[0]}。`
              : "") +
            "协作会话使用本机 Grok 配置。可按授权只读项目，附件限文本，补充要求排在下一轮。",
        }));
        return stampIdentity({
          ...buildServerProvider({
            enabled,
            presentation: {
              displayName: name,
              supportsConversationRollback: false,
              showInteractionModeToggle: false,
            },
            checkedAt: yield* Effect.map(DateTime.now, DateTime.formatIso),
            models,
            probe: {
              installed: !!install,
              version: null,
              status: models.length ? "ready" : "warning",
              auth: { status: "unknown" },
              message: !enabled
                ? "本机 Grok Build 已停用。"
                : phase === "initial"
                  ? "正在检测本机 Grok Build。"
                  : models.length
                    ? "沿用本机 Grok 配置。协作会话可按授权只读项目，可停止，补充消息顺序执行。"
                    : "未找到本机 Grok CLI 或可用的回环模型配置。",
            },
          }),
          collaborationAccess: models.length ? "project" : "brief",
          collaborationFeatures: { textAttachmentsOnly: true, steering: false },
          setup: { canAuthenticate: false, canInstall: false },
        });
      });
      const snapshotSettings = yield* makeProviderSnapshotSettingsSource(effectiveConfig);
      const snapshot = yield* makeManagedServerProvider({
        ...snapshotSettings,
        resolveMaintenance: () => Effect.succeed(MAINTENANCE_CAPABILITIES),
        haveSettingsChanged: haveProviderSnapshotSettingsChanged,
        initialSnapshot: () => localSnapshot("initial"),
        checkProvider: localSnapshot("probe"),
      }).pipe(
        Effect.mapError(
          (cause) =>
            new ProviderDriverError({
              driver: DRIVER_KIND,
              instanceId,
              detail: "无法载入本机 Grok Build。",
              cause,
            }),
        ),
      );
      const orchestrationAdapter = yield* makeLazyProviderAdapter({
        instanceId,
        driver: DRIVER_KIND,
        getCapabilities: () => Effect.succeed(localCapabilities),
        planSelectionTransition: () => Effect.succeed(turnScopedSelectionTransition()),
        loadModule: () => import("./adapter.ts"),
        create: ({ makeCursorAdapter }) =>
          makeCursorAdapter({ instanceId, environment: {} }).pipe(
            Effect.provideService(
              CursorAgentSdk.CursorAgentSdkRunner,
              makeGrokRunner(home, root, random, sessions.read, config.binaryPath),
            ),
          ),
      });
      const unavailable = () =>
        Effect.fail(
          new TextGenerationError({
            operation: "grok-local",
            detail: "本机 Grok Build 只用于协作会话。",
          }),
        );
      return {
        instanceId,
        driverKind: DRIVER_KIND,
        continuationIdentity,
        displayName: name,
        accentColor,
        enabled,
        snapshot,
        orchestrationAdapter,
        textGeneration: {
          generateTranscriptionPostProcessing: unavailable,
          generateCommitMessage: unavailable,
          generatePrContent: unavailable,
          generateBranchName: unavailable,
          generateThreadTitle: unavailable,
          generateReviewGuide: unavailable,
        },
      } satisfies ProviderInstance;
    }
    const credentials = yield* CursorCredentialStore.makeCursorCredentialStore(
      instanceId,
      path.join(
        host.paths.stateDir,
        "provider-auth",
        encodeURIComponent(instanceId),
        "cursor.json",
      ),
    ).pipe(
      Effect.mapError(
        (cause) =>
          new ProviderDriverError({
            driver: DRIVER_KIND,
            instanceId,
            detail: "Could not open the Grok Build credential store.",
            cause,
          }),
      ),
    );
    const auth = yield* makeCursorAuth({
      instanceId,
      displayName: displayName ?? "Grok Build",
      enabled,
      ...(processEnv.CURSOR_API_KEY ? { apiKey: processEnv.CURSOR_API_KEY } : {}),
      store: credentials.store,
      credentialBinding: credentials.binding,
      onChanged: (signedIn): Effect.Effect<void, ProviderSetupError> =>
        invalidatePlugins.pipe(
          Effect.andThen(snapshot.refresh),
          Effect.flatMap((provider) =>
            !signedIn || provider.auth.status === "authenticated"
              ? Effect.void
              : Effect.fail(
                  new ProviderSetupError({
                    instanceId,
                    operation: "start",
                    detail:
                      provider.message ?? "Could not verify the Grok Build sign-in. Try again.",
                  }),
                ),
          ),
        ),
    });
    const endpoint = config.apiEndpoint?.trim() || processEnv.CURSOR_API_ENDPOINT?.trim();
    const [enabledPlugins, invalidatePlugins] = yield* Effect.cachedInvalidateWithTTL(
      endpoint && endpoint.replace(/\/$/, "") !== DEFAULT_CURSOR_API_ENDPOINT
        ? Effect.succeed([])
        : auth.requireApiKey.pipe(
            Effect.flatMap(readCursorEnabledPlugins),
            Effect.tapError((error) =>
              Effect.logDebug("Cursor plugin lookup unavailable", {
                instanceId,
                reason: error._tag,
              }),
            ),
            Effect.provideService(HttpClient.HttpClient, httpClient),
          ),
      (exit) => (Exit.isSuccess(exit) ? "30 seconds" : "3 seconds"),
    );
    const readEnabledPlugins = enabledPlugins.pipe(Effect.orElseSucceed(() => []));

    const stampSnapshot: typeof stampIdentity = (draft) =>
      stampIdentity({
        ...draft,
        setup: { canAuthenticate: !auth.usesApiKey, canInstall: false },
        auth: {
          ...draft.auth,
          canLogout: !auth.usesApiKey,
        },
      });

    let catalogModels: ReadonlyArray<ServerProviderModel> = [];
    let catalogSdkModels: ReadonlyArray<SDKModel> = [];
    // The status check needs api.cursor.com, so a failure Cursor did not answer with a 4xx
    // (a network outage, timeout or 5xx) is retried soon, not after a full interval.
    let catalogRejected = false;
    const orchestrationAdapter = yield* makeLazyProviderAdapter({
      instanceId,
      driver: DRIVER_KIND,
      getCapabilities: () => Effect.succeed(CursorProviderCapabilities),
      planSelectionTransition: () => Effect.succeed(turnScopedSelectionTransition()),
      loadModule: () => import("./adapter.ts"),
      create: ({ makeCursorAdapter }) =>
        makeCursorAdapter({
          instanceId,
          environment: processEnv,
          readEnabledPlugins,
          getModels: () => catalogModels,
          getSdkModels: () => catalogSdkModels,
        }).pipe(
          Effect.provideService(CursorAgentSdk.CursorAgentSdkRunner, {
            ...sdkRunner,
            open: (input) =>
              auth.requireApiKey.pipe(
                Effect.flatMap((apiKey) =>
                  Effect.acquireRelease(
                    sdkRunner
                      .open({ ...input, options: { ...input.options, apiKey } })
                      .pipe(
                        Effect.flatMap((session) =>
                          Effect.cached(session.close).pipe(
                            Effect.map((close) => ({ ...session, close })),
                          ),
                        ),
                      ),
                    (session) => session.close.pipe(Effect.ignore),
                  ),
                ),
                auth.withAccess,
                Effect.mapError((cause) =>
                  isSdkRunnerError(cause)
                    ? cause
                    : new CursorAgentSdk.CursorAgentSdkRunnerError({ method: "open", cause }),
                ),
              ),
          }),
        ),
    });
    const textGeneration = yield* makeLazyProviderTextGeneration({
      driver: DRIVER_KIND,
      load: Effect.promise(() => import("./textGeneration.ts")).pipe(
        Effect.flatMap(({ makeCursorTextGeneration }) =>
          makeCursorTextGeneration(
            effectiveConfig,
            processEnv,
            auth.requireApiKey,
            auth.withAccess,
            () => catalogModels,
            () => catalogSdkModels,
            sdkRunner,
          ),
        ),
      ),
    });

    const checkProvider = auth.readApiKey.pipe(
      Effect.orElseSucceed(() => undefined),
      Effect.flatMap((apiKey) =>
        checkCursorProviderStatus(
          effectiveConfig,
          {
            ...processEnv,
            CURSOR_API_KEY: apiKey,
          },
          auth.usesApiKey ? "api-key" : "browser",
        ).pipe(
          Effect.filterOrElse(
            (snapshot) =>
              !(
                effectiveConfig.enabled &&
                snapshot.installed &&
                snapshot.auth.status === "authenticated"
              ),
            (snapshot) =>
              readCursorUsageLimits(effectiveConfig, {
                ...processEnv,
                CURSOR_API_KEY: apiKey,
              }).pipe(Effect.map((usageLimits) => ({ ...snapshot, usageLimits }))),
          ),
        ),
      ),
      Effect.provideService(FileSystem.FileSystem, fileSystem),
      Effect.provideService(Path.Path, path),
      Effect.map(stampSnapshot),
      Effect.tap((provider) =>
        Effect.sync(() => {
          // A failed check lists only custom models, so keep the last loaded catalog.
          if (provider.models.some((model) => !model.isCustom)) {
            catalogModels = provider.models;
          }
        }),
      ),
      Effect.provideServiceEffect(
        CursorSdkCatalog.CursorSdkCatalog,
        Effect.map(CursorSdkCatalog.CursorSdkCatalog, (catalog) =>
          CursorSdkCatalog.CursorSdkCatalog.of({
            // Untraced: CursorSdkCatalog.read already spans this call.
            read: Effect.fnUntraced(function* (apiKey) {
              catalogRejected = false;
              const snapshot = yield* catalog.read(apiKey).pipe(
                Effect.tapError((error) =>
                  Effect.sync(() => {
                    catalogRejected = error.status !== undefined && error.status < 500;
                  }),
                ),
              );
              if (snapshot.models.length > 0) catalogSdkModels = snapshot.models;
              return snapshot;
            }),
          }),
        ),
      ),
      Effect.provide(CursorSdkCatalog.layer),
      Effect.provideService(HttpClient.HttpClient, httpClient),
    );

    const checkUsageLimits = auth.readApiKey.pipe(
      Effect.orElseSucceed(() => undefined),
      Effect.flatMap((apiKey) =>
        readCursorUsageLimits(effectiveConfig, {
          ...processEnv,
          CURSOR_API_KEY: apiKey,
        }),
      ),
      Effect.provideService(HttpClient.HttpClient, httpClient),
    );

    const snapshotSettings = yield* makeProviderSnapshotSettingsSource(effectiveConfig);
    const snapshot = yield* makeManagedServerProvider<ProviderSnapshotSettings<CursorSettings>>({
      resolveMaintenance: () => Effect.succeed(MAINTENANCE_CAPABILITIES),
      getSettings: snapshotSettings.getSettings,
      streamSettings: snapshotSettings.streamSettings,
      haveSettingsChanged: haveProviderSnapshotSettingsChanged,
      initialSnapshot: (settings) =>
        buildInitialCursorProviderSnapshot(settings.provider).pipe(Effect.map(stampSnapshot)),
      checkProvider,
      checkUsageLimits,
      retryCheckSoon: (provider) =>
        provider.enabled &&
        provider.status === "error" &&
        provider.auth.status !== "unauthenticated" &&
        !catalogRejected,
    }).pipe(
      Effect.mapError(
        (cause) =>
          new ProviderDriverError({
            driver: DRIVER_KIND,
            instanceId,
            detail: "Failed to build Grok Build snapshot.",
            cause,
          }),
      ),
    );

    return {
      instanceId,
      driverKind: DRIVER_KIND,
      continuationIdentity,
      displayName,
      accentColor,
      enabled,
      auth: auth.controller,
      snapshot,
      snapshotForCwd: (cwd) =>
        !effectiveConfig.enabled
          ? snapshot.getSnapshot
          : Effect.all([
              snapshot.getSnapshot,
              probeCursorSkills(cwd, processEnv, readEnabledPlugins).pipe(
                Effect.provideService(FileSystem.FileSystem, fileSystem),
                Effect.provideService(Path.Path, path),
                Effect.mapError(
                  (cause) =>
                    new ProviderDriverError({
                      driver: DRIVER_KIND,
                      instanceId,
                      detail: `Failed to discover Grok Build skills for '${cwd}'`,
                      cause,
                    }),
                ),
              ),
            ]).pipe(Effect.map(([machineSnapshot, skills]) => ({ ...machineSnapshot, skills }))),
      orchestrationAdapter,
      textGeneration,
    } satisfies ProviderInstance;
  }),
};
