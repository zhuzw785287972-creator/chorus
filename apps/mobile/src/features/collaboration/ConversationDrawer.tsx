import { mobileProduct } from "../../lib/mobileBranding";
import IconTrash from "@tabler/icons-react-native/IconTrash";
import { type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { buildProjectGroups } from "@t3tools/client-runtime/state/project-grouping";
import {
  resolveSidebarRowLines,
  type SidebarRowToken,
} from "@t3tools/client-runtime/thread-row-layout";
import { useAndroidFloatingTabs } from "../settings/appearance/AppearancePreferencesProvider";
import { useMobileProjectGroupingSettings } from "../../state/project-grouping";
import { useEnvironmentServerConfig } from "../../state/entities";
import { ProviderIcon } from "../../components/ProviderIcon";
import { ProjectFavicon } from "../../components/ProjectFavicon";
import { useThreadListShelfPreferences } from "../threads/use-thread-list-shelf-preferences";
import { useThreadRowLayout } from "../threads/thread-row-layout";
import { useAtomValue } from "@effect/atom-react";
import { threadListEnvironmentsAtom } from "../../state/presentation";
import { threadRowContextNode, useThreadRowMetrics } from "../threads/thread-list-items";
import { ChatSwipe } from "./ChatSwipe";
import IconArchive from "@tabler/icons-react-native/IconArchive";
import IconChevronDown from "@tabler/icons-react-native/IconChevronDown";
import IconChevronRight from "@tabler/icons-react-native/IconChevronRight";
import IconEdit from "@tabler/icons-react-native/IconEdit";
import IconFolder from "@tabler/icons-react-native/IconFolder";
import IconFolderOpen from "@tabler/icons-react-native/IconFolderOpen";
import IconMessageCircle from "@tabler/icons-react-native/IconMessageCircle";
import IconMessages from "@tabler/icons-react-native/IconMessages";
import IconPin from "@tabler/icons-react-native/IconPin";
import IconPlus from "@tabler/icons-react-native/IconPlus";
import IconSearch from "@tabler/icons-react-native/IconSearch";
import IconSettings from "@tabler/icons-react-native/IconSettings";
import IconUserCircle from "@tabler/icons-react-native/IconUserCircle";
import { conversationList, roomSections } from "@t3tools/client-runtime/collaboration-chat";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import type { CollaborationState } from "@t3tools/contracts/collaboration";
import { useGT, useMessages } from "gt-react-native";
import { Fragment, useState } from "react";
import { Keyboard, Platform, Pressable, ScrollView, View } from "react-native";
import { AppText as Text, AppTextInput, PLAIN_INPUT_CLASS_NAME } from "../../components/ui/AppText";
import { ChatButton, ChatLayer, ChatRow, Face, useChatClock, useChatColors } from "./ChatUI";
import type { Conversation, Apply } from "./chatTypes";
import type { ChatDraft } from "./GroupChat";
import * as Dialog from "../../components/ui/Dialog";

export function ConversationDrawer(props: {
  data: CollaborationState;
  drafts: ReadonlyMap<string, ChatDraft>;
  discardDraft: () => void;
  environmentId: EnvironmentId;
  computer: string;
  sidebarWidth?: number | undefined;
  send: Apply;
  trash: () => void;
  projects: readonly EnvironmentProject[];
  disabled: boolean;
  create: (projectId?: string) => void;
  select: (room: string) => void;
  settings: () => void;
  archived: () => void;
  close: () => void;
  blurComposer: () => void;
}) {
  const gt = useGT();
  const floating = useAndroidFloatingTabs() && !props.sidebarWidth;
  const clockTime = useChatClock();
  const colors = useChatColors();
  const [query, setQuery] = useState("");
  // 搜索框获得焦点后再避让键盘，避免沿用聊天窗口关闭前的键盘高度。
  const [searchFocused, setSearchFocused] = useState(false);
  const shelves = useThreadListShelfPreferences();
  const { data, environmentId } = props;
  const nativeLayout = useThreadRowLayout();
  const metrics = useThreadRowMetrics();
  const m = useMessages();
  const machine = useAtomValue(threadListEnvironmentsAtom, (s) =>
    s.machineByEnvironmentId.get(environmentId),
  );
  const providers = useEnvironmentServerConfig(environmentId)?.providers;
  const grouped = [
    ...buildProjectGroups(
      {
        projects: props.projects,
        settings: useMobileProjectGroupingSettings(),
        preferredEnvironmentId: environmentId,
      },
      m,
    ),
  ].sort((lhs, rhs) => Number(rhs.pinned) - Number(lhs.pinned));
  const list = conversationList(data.rooms, props.projects, query, grouped);
  const showDraft = !query.trim() && props.drafts.has("");
  const projects = new Map(props.projects.map((p) => [String(p.id), p]));
  const groupsById = new Map(grouped.map((g) => [String(g.representative.id), g]));
  const activeRooms = new Set(data.active);
  const [now] = useState(() => new Date());
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const time = (at: string | null) => {
    if (!at) return gt`Just now`;
    const date = new Date(at);
    if (date.toDateString() === now.toDateString()) return clockTime(at);
    if (date.toDateString() === yesterday.toDateString()) return gt`Yesterday`;
    return date.toLocaleDateString(
      undefined,
      now.getTime() - date.getTime() < 7 * 86400000
        ? { weekday: "short" }
        : { month: "numeric", day: "numeric" },
    );
  };
  const item = (room: Conversation, position: number) => {
    const active = data.room === room.id;
    const drafted = !active && !!props.drafts.get(room.id)?.text;
    const color = active ? colors.blue : colors.sub;
    const Icon = room.pinned ? IconPin : room.global ? IconMessageCircle : IconMessages;
    const state =
      room.snoozedUntil && Date.parse(room.snoozedUntil) > now.getTime()
        ? gt`Snoozed`
        : room.done
          ? gt`Done`
          : room.approvals?.length
            ? gt`Needs approval`
            : data.active.includes(room.id)
              ? gt`Working`
              : room.unread
                ? gt`Unread`
                : "";
    const project = projects.get(room.projectId);
    const model = room.model ?? data.profiles.find((p) => p.id === room.manager)?.model;
    const provider = providers?.find((p) => p.instanceId === model?.instanceId);
    const title = (wrap: boolean) => (
      <Text
        numberOfLines={wrap ? 2 : 1}
        className="flex-1 text-sm"
        style={{ color: active ? colors.blue : colors.ink, fontWeight: active ? "600" : "400" }}
      >
        {drafted ? <Text style={{ color: colors.blue }}>{gt`Draft`} · </Text> : null}
        {room.title}
      </Text>
    );
    const small = (label?: string | null) =>
      label ? (
        <Text className="shrink text-2xs" numberOfLines={1} style={{ color }}>
          {label}
        </Text>
      ) : null;
    const icon = <Icon size={16} color={color} strokeWidth={1.7} />;
    const status = (
      <View className="flex-row items-center gap-1.5">
        {state ? (
          <View
            className="size-1.5 rounded-full"
            style={{
              backgroundColor: room.approvals?.length
                ? "#d98425"
                : data.active.includes(room.id)
                  ? "#0a9876"
                  : colors.blue,
            }}
          />
        ) : null}
        {small(
          room.done || (room.snoozedUntil && Date.parse(room.snoozedUntil) > now.getTime())
            ? state
            : time(room.lastAt),
        )}
      </View>
    );
    const node = (token: SidebarRowToken) => {
      switch (token.id) {
        case "title":
          return title(token.form === "wrap");
        case "time":
          return status;
        case "spacer":
          return <View className="flex-1" />;
        case "projectName":
          return small(room.global ? gt`Global chat` : project?.title);
        case "environment":
        case "branch":
          return threadRowContextNode(
            token,
            {
              environmentMachine: machine ?? "server",
              environmentLabel: props.computer,
              branch: room.branch,
              isWorktree: !room.global && !!room.worktreePath,
            },
            metrics,
            {
              icon: active ? "accent-primary-text" : "accent-foreground-tertiary",
              text: active ? "text-primary-text" : "text-foreground-tertiary",
            },
            m,
          );
        case "agents":
          return provider ? <ProviderIcon size={15} provider={provider.driver} /> : null;
        case "projectIcon":
          return project && !room.global && !room.pinned ? (
            <ProjectFavicon
              size={16}
              environmentId={environmentId}
              projectTitle={project.title}
              workspaceRoot={project.workspaceRoot}
              projectIcon={project.projectIcon}
              faviconPath={project.faviconPath}
            />
          ) : (
            icon
          );
        default:
          return null;
      }
    };
    const lanes = ["top", "middle", "bottom"] as const;
    const lines = resolveSidebarRowLines({
      lines: nativeLayout,
      keepLines: nativeLayout.keepLines,
      titleLine: lanes.find((k) => nativeLayout[k].some((t) => t.id === "title")) ?? "top",
      hasContent: (t) => node(t) !== null,
    });
    return (
      <ChatSwipe
        now={now.getTime()}
        room={room}
        key={room.id}
        environmentId={environmentId}
        disabled={props.disabled}
        backgroundColor={colors.panel}
        send={props.send}
      >
        {(menu, close, accessibility) => (
          <Pressable
            {...accessibility}
            onLongPress={
              props.disabled
                ? undefined
                : () => {
                    close();
                    // 搜索框和原生聊天编辑器分别持有焦点，避免关闭菜单时键盘重新弹出。
                    if (Platform.OS === "android") {
                      Keyboard.dismiss();
                      props.blurComposer();
                    }
                    menu();
                  }
            }
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            accessibilityLabel={[
              room.title,
              drafted && gt`Draft`,
              time(room.lastAt),
              state,
              position + 1,
            ]
              .filter(Boolean)
              .join(" · ")}
            className="justify-center gap-1 rounded-xl px-[11px] py-2 active:opacity-60"
            style={{
              minHeight: 48,
              backgroundColor: active ? colors.raised : "transparent",
            }}
            onPress={() => {
              close();
              props.select(room.id);
            }}
          >
            {lanes.map((lane) =>
              lines[lane] ? (
                <View key={lane} className="min-h-4 flex-row items-center gap-2">
                  {lines[lane].map((t) => (
                    <Fragment key={t.key}>{node(t)}</Fragment>
                  ))}
                </View>
              ) : null,
            )}
          </Pressable>
        )}
      </ChatSwipe>
    );
  };
  const rows = (rooms: Conversation[]) => {
    const parts = roomSections(rooms, activeRooms, shelves.workingShelfEnabled, now.getTime());
    return [
      ...parts.pinned,
      ...parts.working,
      ...parts.active,
      ...parts.snoozed,
      ...parts.settled,
    ].map((room, index) => {
      const group = room.group ? parts.groups.get(room.group) : null;
      if (group?.[0] === room)
        return (
          <View key={room.group}>
            <Text className="py-1 pl-3 text-xs text-foreground-muted">{room.group}</Text>
            {group.map(item)}
          </View>
        );
      return item(room, index);
    });
  };
  const heading = (label: string) => (
    <Text
      className="mt-[18px] mb-[5px] px-2.5 font-t3-medium text-[13px]"
      style={{ color: colors.sub }}
    >
      {label}
    </Text>
  );
  const createButton = (
    <ChatButton
      label={gt({ context: "Chorus mobile conversation" })`New chat`}
      disabled={props.disabled}
      onPress={() => props.create()}
    >
      <IconEdit color={floating ? "#ffffff" : colors.ink} size={21} strokeWidth={1.8} />
    </ChatButton>
  );
  return (
    <ChatLayer
      drawer
      close={props.close}
      dockWidth={props.sidebarWidth}
      avoidKeyboard={!!props.sidebarWidth || searchFocused}
    >
      <View className="min-h-14 flex-row items-center gap-[5px] pl-[3px]">
        <Face logo size={props.sidebarWidth ? 26 : 30} />
        <Text className="flex-1 font-t3-bold text-[18px] tracking-tight">{mobileProduct}</Text>
        {!floating && createButton}
      </View>
      <View className="mx-[3px] my-1 flex-row items-center gap-[9px] px-3">
        <View
          className="absolute inset-x-0 inset-y-1 rounded-[13px]"
          pointerEvents="none"
          style={{ backgroundColor: colors.input }}
        />
        <IconSearch size={17} color={colors.sub} strokeWidth={1.8} />
        <AppTextInput
          accessibilityLabel={gt`Search chats or projects`}
          placeholder={gt`Search chats or projects`}
          value={query}
          onChangeText={setQuery}
          onFocus={() => setSearchFocused(true)}
          onBlur={() => setSearchFocused(false)}
          autoCorrect={false}
          autoCapitalize="none"
          clearButtonMode="while-editing"
          className={PLAIN_INPUT_CLASS_NAME + " flex-1 text-[14px]"}
          style={{ minHeight: 48 }}
        />
      </View>
      <ScrollView
        className="flex-1"
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        showsVerticalScrollIndicator={false}
      >
        {list.global.length || showDraft ? heading(gt`Global chats`) : null}
        {showDraft ? (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: !data.room }}
            accessibilityLabel={gt`New chat draft`}
            className="min-h-12 flex-row items-center gap-2.5 rounded-xl px-[11px] py-2 active:opacity-60"
            style={{ backgroundColor: data.room ? "transparent" : colors.raised }}
            onPress={() => props.select("")}
            onLongPress={
              props.disabled
                ? undefined
                : () => {
                    Keyboard.dismiss();
                    props.blurComposer();
                    void Dialog.confirm({
                      title: gt`Discard draft?`,
                      message: gt`This removes the synced text and the draft attachments on this device. This cannot be undone.`,
                      destructive: true,
                      confirmText: gt`Discard draft`,
                      onConfirm: props.discardDraft,
                    });
                  }
            }
          >
            <IconMessageCircle
              size={16}
              color={data.room ? colors.sub : colors.blue}
              strokeWidth={1.7}
            />
            <Text
              className="flex-1 text-sm"
              style={{ color: data.room ? colors.ink : colors.blue }}
            >{gt({ context: "Chorus mobile conversation" })`New chat`}</Text>
            <Text className="text-2xs" style={{ color: colors.blue }}>{gt`Draft`}</Text>
          </Pressable>
        ) : null}
        {rows(list.global)}
        {list.groups.length ? heading(gt`Projects`) : null}
        {list.groups.map(([id, g]) => {
          const key = groupsById.get(id)?.key ?? id;
          const closed = shelves.collapsedProjectFolderKeys.has(key) && !query.trim();
          const Chevron = closed ? IconChevronRight : IconChevronDown;
          const Folder = closed ? IconFolder : IconFolderOpen;
          const title = g.title || gt`Project chat`;
          return (
            <View key={id} className="mt-1.5">
              <View className="flex-row items-center">
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ expanded: !closed }}
                  className="min-h-[48px] flex-1 flex-row items-center gap-2 pl-[5px]"
                  disabled={!!query.trim()}
                  onPress={() => shelves.toggleProjectFolder(key)}
                >
                  <Chevron color={colors.sub} size={14} strokeWidth={1.7} />
                  <Folder color={colors.sub} size={18} strokeWidth={1.7} />
                  <Text className="flex-1 font-t3-medium text-[15px]" numberOfLines={1}>
                    {title}
                  </Text>
                </Pressable>
                {g.canCreate ? (
                  <ChatButton
                    label={gt`New chat in ${{ title }}`}
                    disabled={props.disabled}
                    onPress={() => props.create(id)}
                  >
                    <IconPlus size={18} strokeWidth={1.8} color={colors.ink} />
                  </ChatButton>
                ) : null}
              </View>
              {!closed ? <View className="pl-5">{rows(g.rooms)}</View> : null}
            </View>
          );
        })}
        {!list.groups.length && !list.global.length && !showDraft ? (
          <Text className="px-5 py-6 text-sm text-foreground-muted">
            {query ? gt`No chats found` : gt`No conversations yet`}
          </Text>
        ) : null}
        {!query && data.rooms.some((r) => r.deleted) ? (
          <ChatRow
            label={gt`Trash`}
            icon={<IconTrash color={colors.sub} size={19} />}
            onPress={props.trash}
          />
        ) : null}
        {!query && data.rooms.some((r) => r.archived && !r.deleted) ? (
          <ChatRow
            label={gt`Archived chats`}
            icon={<IconArchive color={colors.sub} size={19} />}
            onPress={props.archived}
          />
        ) : null}
      </ScrollView>
      <View
        className="mt-1.5 flex-row items-center gap-3 pt-1.5"
        style={floating ? undefined : { borderTopWidth: 1, borderColor: colors.border }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`My settings`}
          onPress={props.settings}
          className="min-h-[48px] flex-1 flex-row items-center gap-[9px] rounded-full px-2.5 active:opacity-60"
          style={floating ? { backgroundColor: colors.input } : undefined}
        >
          <IconUserCircle color={colors.ink} size={24} strokeWidth={1.8} />
          <Text className="flex-1 text-[15.5px]">{gt`Me`}</Text>
          <IconSettings color={colors.ink} size={19} strokeWidth={1.8} />
        </Pressable>
        {floating && (
          <View
            className="rounded-full"
            style={{ backgroundColor: colors.accent, opacity: props.disabled ? 0.5 : 1 }}
          >
            {createButton}
          </View>
        )}
      </View>
    </ChatLayer>
  );
}
