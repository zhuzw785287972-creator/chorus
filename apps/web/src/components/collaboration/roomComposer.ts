import { resolveComposerDispatchMode } from "@t3tools/client-runtime/state/composer-dispatch";
import { memberAt, roomRecipients } from "@t3tools/client-runtime/collaboration-chat";
import { projectPanelPath } from "@t3tools/client-runtime/project-entry-path";
import {
  getProviderSkillsForSlashMenu,
  resolveProviderSkillsForCwd,
} from "@t3tools/client-runtime/providerSkills";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { serializeComposerFileLink } from "@t3tools/shared/composerTrigger";
import { formatProviderSkillDisplayName } from "@t3tools/shared/inlineSkills";
import { useGT } from "gt-react";
import {
  collapseExpandedComposerCursor,
  detectComposerTrigger,
  extendReplacementRangeForTrailingSpace,
  isPathSuggestionCurrent,
  replaceTextRange,
  type ComposerTrigger,
} from "../../composer-logic";
import { basenameOfPath } from "../../pierre-icons";
import type { ServerProvider } from "@t3tools/contracts/server";
import { searchProviderSkills } from "../../providerSkillSearch";
import { useComposerPathSearch } from "../../state/queries";
import type { ComposerCommandItem } from "../chat/ComposerCommandMenu";
import { searchSlashCommandItems } from "../chat/composerSlashCommandSearch";
import { useProviderWorkspaceSnapshotRefresh } from "../chat/useProviderWorkspaceSnapshotRefresh";

export { roomRecipients };

// 只用于用户点名补充的执行。普通群消息仍由助理调度。
export function roomFollowUp(
  behavior: "queue" | "steer",
  queueOnly: boolean,
  queued?: boolean,
  alternate = false,
) {
  const mode = resolveComposerDispatchMode({
    running: true,
    activeTurnDefault: queued === undefined ? behavior : queued ? "queue" : "steer",
    canSteer: !queueOnly,
    alternateModifier: alternate,
  });
  return mode === "steer" ? "steer" : "queue";
}
type Person = { readonly id: string; readonly name: string };

export function roomTrigger(
  text: string,
  cursor: number,
  members: readonly Person[],
): ComposerTrigger | null {
  const trigger = detectComposerTrigger(text, cursor);
  if (
    trigger?.kind === "slash-command" ||
    (trigger?.kind === "skill" && text[trigger.rangeStart] === "$")
  )
    return trigger;
  const start = text.slice(0, cursor).lastIndexOf("@");
  if (start >= 0 && !/[\w.+-]/.test(text[start - 1] ?? "")) {
    const query = text.slice(start + 1, cursor);
    if (
      !/\s$|\n/u.test(query) &&
      members.some((p) => p.name.toLowerCase().includes(query.toLowerCase()))
    )
      return { kind: "path", query, rangeStart: start, rangeEnd: cursor };
  }
  return trigger?.kind === "path" ? trigger : null;
}

export function roomReplacement(
  text: string,
  trigger: ComposerTrigger,
  item: ComposerCommandItem,
  byName: readonly Person[],
) {
  let start = trigger.rangeStart;
  let end = trigger.rangeEnd;
  let replacement = "";
  if (item.type === "member") {
    // 工具栏点名时补到已有收件人之后，文件引用仍插入原光标处。
    if (start === end) {
      start = roomRecipients(text, byName).start;
      end = start;
    } else {
      const previous = memberAt(text.slice(start), byName);
      if (previous) end = Math.max(end, start + 1 + previous.name.length);
    }
    replacement = "@" + item.label + " ";
  } else if (item.type === "path") replacement = serializeComposerFileLink(item.path) + " ";
  else if (item.type === "skill") replacement = "$" + item.skill.name + " ";
  else if (item.type === "slash-command" && item.command === "skills") replacement = "$";
  const next = replaceTextRange(
    text,
    start,
    extendReplacementRangeForTrailingSpace(text, end, replacement),
    replacement,
  );
  return {
    ...next,
    cursor: collapseExpandedComposerCursor(next.text, next.cursor),
    expandedCursor: next.cursor,
  };
}

export function useRoomComposer({
  trigger,
  environmentId,
  cwd,
  global = !cwd,
  provider,
  showSkills,
}: {
  trigger: ComposerTrigger | null;
  environmentId: EnvironmentId | null;
  cwd: string | null;
  global?: boolean;
  provider: ServerProvider | undefined;
  showSkills: boolean;
}) {
  const gt = useGT();
  const query = trigger?.query ?? "";
  const searching = !!cwd && trigger?.kind === "path";
  const paths = useComposerPathSearch({
    environmentId,
    cwd: searching ? cwd : null,
    query: searching ? query : null,
  });
  const workspace = useProviderWorkspaceSnapshotRefresh({
    environmentId,
    gitCwd: cwd,
    instanceId: provider?.instanceId,
  });
  const skills = provider ? resolveProviderSkillsForCwd(provider, cwd) : [];
  const items: ComposerCommandItem[] = [];
  let loading = false;
  let empty: string | null = null;
  if (trigger?.kind === "path" && searching) {
    loading = paths.isPending;
    empty = paths.error ?? gt`No matching members, files, or folders`;
    if (isPathSuggestionCurrent(paths.searchedTarget, trigger, environmentId, cwd)) {
      for (const entry of paths.entries) {
        items.push({
          id: `path:${entry.kind}:${entry.path}`,
          type: "path",
          path: projectPanelPath(entry.path),
          pathKind: entry.kind,
          searchTarget: paths.searchedTarget,
          label: basenameOfPath(entry.path).normalize("NFC"),
          description: entry.path
            .slice(0, Math.max(0, entry.path.lastIndexOf("/")))
            .normalize("NFC"),
        });
      }
    }
  }
  if (trigger?.kind === "skill" || trigger?.kind === "slash-command") {
    loading = workspace.scanning;
    const slash = trigger.kind === "slash-command";
    empty = slash ? gt`No commands available` : gt`No matching skills for this Agent`;
    const commands: Extract<ComposerCommandItem, { type: "slash-command" | "skill" }>[] = [
      {
        type: "slash-command",
        id: "slash:model",
        command: "model",
        label: "/model",
        description: gt`Change chat model`,
      },
      {
        type: "slash-command",
        id: "slash:new",
        command: "new",
        label: "/new",
        description: global ? gt`New global chat` : gt`Start a new chat in this project`,
      },
      {
        type: "slash-command",
        id: "slash:search",
        command: "search",
        label: "/search",
        description: gt`Search chats and messages`,
      },
      {
        type: "slash-command",
        id: "slash:skills",
        command: "skills",
        label: "/skills",
        description: gt`Choose a skill for this Agent`,
      },
    ];
    if (provider) {
      const offered = slash
        ? getProviderSkillsForSlashMenu(skills, showSkills)
        : searchProviderSkills(skills, query);
      for (const skill of offered) {
        const item = {
          type: "skill" as const,
          id: `skill:${provider.driver}:${skill.name}`,
          skill,
          provider: provider.driver,
          label: slash ? `/skill:${skill.name}` : formatProviderSkillDisplayName(skill),
          description: skill.shortDescription ?? skill.description ?? skill.scope ?? "",
        };
        if (slash) commands.push(item);
        else items.push(item);
      }
    }
    if (slash) items.push(...searchSlashCommandItems(commands, query));
  }
  return { items, skills, loading, empty, refresh: workspace.refresh };
}
