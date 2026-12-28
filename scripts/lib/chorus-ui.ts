// oxlint-disable-next-line effecttsgo/node-builtin-import -- 构建插件读取本地 GT 词典，不进入应用运行时。
import * as NodeFS from "node:fs";
import { hashSource } from "generaltranslation/id";

import { COLLABORATION_APP_NAME } from "../../apps/web/src/branding.logic.ts";

// 第三方授权页上显示的是注册名。说明里必须与授权页、回调和撤销入口一致。
const grantCopy =
  /T3 Code for GitHub|Disconnect T3 Code in ChatGPT|sign-in doesn't return to T3 Code|T3 Code register(?: one|s a client)|Use T3 desktop for automatic return/;
const appName = new RegExp(grantCopy.source + "|T3 Code", "g");
const shortName =
  /(?:\b|(?<=\\n))T3(?= (?:[Ss]erver|home|threads?|process|operations|system footprint|tools?|feedback|could not|cannot|turn|worktree|is installing|receipt)\b|'s (?:browser|headless|separate|home|managed)\b)/g;

function brand(text: string): string {
  return text
    .replaceAll(appName, (name) => (name === "T3 Code" ? COLLABORATION_APP_NAME : name))
    .replaceAll(shortName, COLLABORATION_APP_NAME);
}

// 只改应用自带文案。授权身份、旧数据目录、CLI 识别标记、Git 身份和模型指令保持原值。
function isUiModule(path: string): boolean {
  if (path.startsWith("apps/web/src/")) return true;
  if (path.startsWith("apps/desktop/src/")) {
    return !/\/(CollaborationBuild|DesktopLegacyLocalStorage|DesktopUserData|DesktopLinuxUrlHandler|copyFile)\.ts$/.test(
      path,
    );
  }
  if (path.startsWith("packages/client-runtime/src/")) {
    return !/\/(accessMatrix|chatGptAccounts|errors\/transport)\.ts$/.test(path);
  }
  if (path.startsWith("apps/server/src/")) {
    const file = path.slice("apps/server/src/".length);
    return (
      /^(httpResponseErrorGuard|startupAccess|serverOwnership|serviceLauncher)\.ts$/.test(file) ||
      /^(desktopUpdate|persistence|issue|usage|device)\//.test(file) ||
      /^cloud\/(bootService|ConnectReachability|relayResponse|selfUpdate|servicePreflight)\.ts$/.test(
        file,
      ) ||
      /^preview\/(PreviewTunnel|PreviewBrowser|ServerBrowser|ServerBrowserPage|ServerBrowserStream)\.ts$/.test(
        file,
      ) ||
      /^peer\/(PeerClientPairing|PeerMcpClient|PeerThreadRelay|handoff\/ThreadHandoff)\.ts$/.test(
        file,
      ) ||
      /^orchestration-v2\/(RestartContinuation|UserFacingErrors|Orchestrator|ProviderTurnStartService|PullRequestWatchReactor|Adapters\/CodexAdapter)\.ts$/.test(
        file,
      ) ||
      /^provider\/(?!CodexAuth|CodexChatGptAuth|ProviderAuthService|acp\/AntigravityAcpSupport)/.test(
        file,
      ) ||
      /^(auth\/EnvironmentAuth|background\/KeepAwake|mcp\/AcpMcpStdioBridge)\.ts$/.test(file) ||
      /^(collaboration\/dispatch|diagnostics\/ProcessDiagnostics|vcs\/worktreeRemoval|workflows\/Workflows|textGeneration\/textGeneratorDrivers)\.ts$/.test(
        file,
      )
    );
  }
  return (
    /^packages\/contracts\/src\/(agentTools|browserImport|device|editor|managedPolicy|preview|pullRequest|t3ProjectFile)\.ts$/.test(
      path,
    ) ||
    /^packages\/shared\/src\/(managedPolicyFile|mobileTheme|otelEnvironment|t3McpToolPresentation(Copy)?|promptLinks|promptLinksCopy|relayClient|usageLimits)\.ts$/.test(
      path,
    ) ||
    /^packages\/provider-[^/]+\/src\/(.*\/)?(status|settings|compatibility|failure|maintenanceResolver|AcpRegistrySupport|driver|usageLimits|mcpInjection|mcpOverAcpBridge)\.ts$/.test(
      path,
    ) ||
    /^packages\/provider-(acp|muse|opencode|pi)\/src\/server\/(v2\/)?adapter\.ts$/.test(path) ||
    /^packages\/provider-(cursor|muse|pi)\/src\/server\/textGeneration\.ts$/.test(path) ||
    /^packages\/source-control-[^/]+\/src\/server\/(.*PullRequestProvider|BitbucketDataCenterApi|ForgejoCli)\.ts$/.test(
      path,
    )
  );
}

export function chorusUiSource(id: string, code: string): string {
  if (!code.includes("T3")) return code;
  const path = id
    .replaceAll("\\", "/")
    .split("?")[0]!
    .match(/(?:^|\/)((?:apps|packages)\/[^/]+\/src\/.*\.tsx?)$/)?.[1];
  if (!path) return code;
  // 以下文件同时包含界面文案和不可更名的身份或指令，只处理指定提示。
  switch (path) {
    case "apps/desktop/src/app/DesktopCliShim.ts":
      return code.replace("T3 Code has moved", brand);
    case "apps/server/src/preview/PreviewBrowserHost.ts":
      return code
        .replaceAll(shortName, COLLABORATION_APP_NAME)
        .replace("Run T3 as", "Run Chorus as");
    case "apps/server/src/orchestration-v2/pullRequestWatch.ts":
      return code.replaceAll(/T3 Code (stopped watching|is watching)/g, brand);
    case "apps/server/src/provider/CodexProvider.ts":
      return code.replaceAll("disabled in T3 Code settings", brand);
    case "apps/server/src/peer/PeerLinks.ts":
      return code.replaceAll(/a T3 Code (version|environment)/g, brand);
    case "apps/server/src/project/ManagedProjectFolders.ts":
      return code.replace("T3 home", brand).replace("Then restart T3 Code", brand);
    case "apps/server/src/feedback/FeedbackReport.ts":
      return code.replace("Turn it on in T3 Code", brand);
    case "apps/server/src/orchestration-v2/Adapters/ClaudeAdapter.ts":
      return code
        .replace(/which T3 Code cannot show[^\n]+/, brand)
        .replace("T3 could not confirm", brand);
    case "packages/provider-copilot/src/server/sdk.ts":
      return code.replace("is not compatible with T3 Code", brand);
    case "packages/provider-cursor/src/server/adapter.ts":
      return code.replaceAll(/T3 Code(?! \$\{input.threadId\})/g, brand);
    case "packages/provider-pi/src/server/mcpExtension.ts":
      return code.replace("in T3 Code settings", brand).replace("declined in T3 Code", brand);
  }
  if (!isUiModule(path)) return code;
  return brand(code);
}

type Catalog = Record<string, Parameters<typeof hashSource>[0]["source"]>;

// 编译过的 JSX 用原键，msg() 运行时按文案计算键。两种入口复用同一份译文，变量在运行时才插入。
export function chorusCatalog(source: Catalog, translations: Catalog): Catalog {
  const result = { ...translations };
  for (const [key, value] of Object.entries(source)) {
    if (translations[key] === undefined) continue;
    const original = JSON.stringify(value);
    if (grantCopy.test(original)) continue;
    const branded = brand(original);
    const text = JSON.stringify(translations[key]);
    // 译文可能自行补入应用名，德语组合词还会使用 T3-Code。
    let localized = text.replaceAll(/T3[ -]Code(?! for GitHub)/g, COLLABORATION_APP_NAME);
    if (original.search(shortName) !== -1) {
      localized = localized.replaceAll(
        /\bT3\b(?![ -](?:Chat|Connect|Tools|team|Team))/g,
        COLLABORATION_APP_NAME,
      );
    }
    if (text !== localized) result[key] = JSON.parse(localized);
    if (branded !== original && hashSource({ source: value, dataFormat: "MESSAGE_TREE" }) === key) {
      result[hashSource({ source: JSON.parse(branded), dataFormat: "MESSAGE_TREE" })] =
        result[key]!;
    }
  }
  return result;
}

export function chorusUiPlugin() {
  let source: Catalog | undefined;
  return {
    name: "chorus:ui-copy",
    load(id: string) {
      if (
        !/\/apps\/(desktop|web)\/src\/i18n\/translations\/[^/]+\.json$/.test(
          id.replaceAll("\\", "/"),
        )
      )
        return;
      source ??= JSON.parse(
        NodeFS.readFileSync(id.replace(/[^/\\]+$/, "en.json"), "utf8"),
      ) as Catalog;
      const locale = JSON.parse(NodeFS.readFileSync(id, "utf8")) as Catalog;
      return JSON.stringify(chorusCatalog(source, locale));
    },
    transform(code: string, id: string) {
      const branded = chorusUiSource(id, code);
      if (code !== branded) return { code: branded, map: null };
    },
  };
}
