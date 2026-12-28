import { hashSource } from "generaltranslation/id";
import { describe, expect, it } from "vite-plus/test";

import { chorusCatalog, chorusUiSource } from "./chorus-ui.ts";

describe("Chorus interface copy", () => {
  it("uses the app name in the web client, desktop and visible server errors", () => {
    for (const file of [
      "apps/web/src/connection/clientMetadata.ts",
      "apps/desktop/src/backend/DesktopLocalEnvironmentAuth.ts",
      "apps/server/src/orchestration-v2/RestartContinuation.ts",
      "packages/provider-acp/src/server/mcpOverAcpBridge.ts",
    ]) {
      expect(chorusUiSource("/repo/" + file, '"T3 Code Desktop"')).toBe('"Chorus Desktop"');
    }
    expect(
      chorusUiSource("C:\\repo\\apps\\web\\src\\components\\Settings.tsx?import", "T3 home"),
    ).toBe("Chorus home");
  });

  it("keeps lookup labels in sync with localized tool rows without renaming tool IDs", () => {
    const labels = "create_threads: T3 threads";
    const row = String.raw`Create\nCreating\nCreated\nT3 threads`;
    expect(chorusUiSource("packages/shared/src/t3McpToolPresentation.ts", labels)).toBe(
      "create_threads: Chorus threads",
    );
    expect(chorusUiSource("packages/client-runtime/src/work-log/t3ToolSentences.ts", row)).toBe(
      row.replace("T3", "Chorus"),
    );
  });

  it("keeps provider identity, third-party links, profile paths, protocol labels and model instructions", () => {
    for (const file of [
      "apps/server/src/auth/McpOAuth.ts",
      "apps/server/src/provider/CodexChatGptAuth.ts",
      "apps/server/src/orchestration-v2/orchestrationInstructions.ts",
      "apps/desktop/src/app/DesktopUserData.ts",
      "packages/client-runtime/src/chatGptAccounts.ts",
      "packages/shared/src/themeCss.ts",
    ]) {
      expect(chorusUiSource(file, "T3 Code")).toBe("T3 Code");
    }
    const identity = "T3 Code for GitHub · T3 Chat · T3 Connect · t3-code://open";
    expect(chorusUiSource("apps/web/src/branding.ts", identity)).toBe(identity);
    expect(chorusUiSource("apps/server/src/peer/PeerLinks.ts", "T3 Code · a T3 Code version")).toBe(
      "T3 Code · a Chorus version",
    );
    expect(
      chorusUiSource("packages/provider-copilot/src/server/sdk.ts", 'clientName: "T3 Code"'),
    ).toBe('clientName: "T3 Code"');
  });

  it("keeps consent and sign-in handoff names next to the branded local controls", () => {
    const authorize =
      "T3 Code registers a client itself when the server signs in with OAuth and allows it.";
    const callback =
      "If sign-in doesn't return to T3 Code, paste the URL from the final localhost page.";
    for (const copy of [authorize, callback, "Use T3 desktop for automatic return"]) {
      expect(
        chorusUiSource(
          "apps/web/src/components/settings/McpServerDialog.tsx",
          copy + " Open T3 Code",
        ),
      ).toBe(copy + " Open Chorus");
      expect(chorusCatalog({ key: copy }, { key: "授权 T3 Code" }).key).toBe("授权 T3 Code");
    }
  });

  it("resolves both the compiled JSX key and the native msg key for translated variables", () => {
    const source = ["Update T3 Code on ", ["host"] as const];
    const translated = ["在 ", ["host"] as const, " 上更新 T3 Code"];
    const key = hashSource({ source, dataFormat: "MESSAGE_TREE" });
    const updated = hashSource({
      source: ["Update Chorus on ", ["host"]],
      dataFormat: "MESSAGE_TREE",
    });
    const result = chorusCatalog(
      { [key]: source, jsx: "T3 Code Desktop" },
      { [key]: translated, jsx: "T3 Code 桌面版" },
    );
    expect(result[key]).toEqual(["在 ", ["host"], " 上更新 Chorus"]);
    expect(result[updated]).toEqual(result[key]);
    expect(result.jsx).toBe("Chorus 桌面版");
    expect(translated[2]).toBe(" 上更新 T3 Code");
  });

  it("covers locale-only mentions and compounds, preserving the name on actual grants", () => {
    const source = {
      welcome: "Sign in below for the best experience",
      version: "T3 Code version",
      home: "T3 home",
      grant: "Disconnect T3 Code in ChatGPT's settings too.",
    };
    const translations = {
      welcome: "Melde dich unten an, um T3 Code optimal zu nutzen",
      version: "T3-Code-Version",
      home: "T3 主目录",
      grant: "也请在 ChatGPT 设置中断开 T3 Code。",
    };
    expect(chorusCatalog(source, translations)).toEqual({
      ...translations,
      welcome: "Melde dich unten an, um Chorus optimal zu nutzen",
      version: "Chorus-Version",
      home: "Chorus 主目录",
    });
  });
});
