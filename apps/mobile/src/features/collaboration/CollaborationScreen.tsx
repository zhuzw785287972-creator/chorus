import { useAtomSubscribe, useAtomValue } from "@effect/atom-react";
import { managedRelaySessionAtom } from "@t3tools/client-runtime/relay";
import {
  StackActions,
  useIsFocused,
  useNavigation,
  type StaticScreenProps,
} from "@react-navigation/native";
import {
  atomCommandFailureMessage,
  isAtomCommandInterrupted,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthAccessWriteScope,
  AuthFilesystemWriteScope,
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
} from "@t3tools/contracts/auth";
import { resolveThreadAlertKinds } from "@t3tools/client-runtime/state/thread-alert-kinds";
import {
  createRoomAlerts,
  createChatDraftSync,
  showsRoomAlert,
  indexGroupMessages,
  localizeChatTitles,
  recentGlobalChat,
} from "@t3tools/client-runtime/collaboration-chat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  supervisorId,
  type CollaborationCommand,
  type CollaborationState,
  type CollaborationWindow,
  type Profile,
} from "@t3tools/contracts/collaboration";
import { randomUUID } from "expo-crypto";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Toast } from "../../components/ui/Toast";
import { useChatPreferences } from "./useChatPreferences";
import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { EmptyState } from "../../components/ui/EmptyState";
import { KeyboardPaddedBody } from "../../components/ui/KeyboardPaddedBody";
import { ListRow } from "../../components/ui/ListRow";
import { ListSection } from "../../components/ui/ListSection";
import { SelectionRow } from "../../components/ui/SelectionRow";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { useProjects } from "../../state/entities";
import { useAppActive } from "../../lib/appState";
import { type EnvironmentPresentation, useEnvironments } from "../../state/environments";
import { relayEnvironmentDiscovery } from "../../state/relay";
import { EnvironmentConnectionNotice } from "../connection/EnvironmentConnectionNotice";
import { useConnectionController } from "../connection/useConnectionController";
import { useRetryEnvironment } from "../connection/useRetryEnvironment";
import { pushSettingsPage } from "../settings/settings-navigation";
import { ChatSettings, ChatRepository } from "./ChatSettings";
import { collaborationHost } from "./collaborationHost";
import { projectEnvironment } from "../../state/projects";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { discardChatFiles } from "./chatAttachments";
import { GroupChat, type ChatDraft } from "./GroupChat";
import { AgentProfile, AgentScope, AgentTags } from "./AgentProfile";
import { SymbolView } from "../../components/ui/AppSymbol";
import { Face } from "./ChatUI";
import type { ChatModelHistory } from "./ChatModel";
import Storage from "expo-sqlite/kv-store";
import { useHardwareBack } from "../../lib/backHandler";
import type { Apply, Conversation, Params } from "./chatTypes";

function WaitingForComputer() {
  const gt = useGT();
  const focused = useIsFocused();
  const active = useAppActive();
  const { relayDiscovery, refreshRelayEnvironments, relayEnvironments } = useConnectionController();
  const refresh = useEffectEvent(() => void refreshRelayEnvironments());
  const waiting =
    focused &&
    active &&
    !relayDiscovery.isOffline &&
    !relayDiscovery.isRefreshing &&
    relayEnvironments.length === 0;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the desktop may sign in after the phone; discovery otherwise waits for a foreground event.
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(refresh, 10_000);
    return () => clearTimeout(timer);
  }, [waiting]);

  return (
    <EmptyState
      variant="plain"
      title={relayDiscovery.isOffline ? gt`You are offline` : gt`Looking for your computer`}
      detail={
        relayDiscovery.error ??
        gt`Open Chorus on your computer and sign in with the same account. Your chats will open automatically.`
      }
      {...(!relayDiscovery.isRefreshing && !relayDiscovery.isOffline
        ? { actionLabel: gt`Refresh`, onAction: () => void refreshRelayEnvironments() }
        : {})}
    />
  );
}

export function CollaborationScreen({ route }: StaticScreenProps<Params>) {
  const gt = useGT();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const { environments, isReady } = useEnvironments();
  const accountHome = route.params.accountHome === true;
  const signedIn = useAtomValue(managedRelaySessionAtom, (session) => session !== null);
  const checkingOtherComputers = useAtomValue(
    relayEnvironmentDiscovery.stateValueAtom,
    (state) =>
      state.environments.size > 1 &&
      [...state.environments.values()].some((e) => e.availability === "checking"),
  );
  const ready = isReady && (!accountHome || signedIn);
  // A second discovered computer may still be going through its compatibility check.
  const host = ready
    ? collaborationHost(
        environments,
        route.params.environmentId,
        accountHome && checkingOtherComputers ? undefined : route.params.accountHome,
      )
    : undefined;
  if (!host) {
    const computers = ready ? environments.filter((e) => !accountHome || e.relayManaged) : [];
    const empty = accountHome && computers.length === 0;
    return (
      <View className="flex-1 bg-screen">
        <AppBar
          title={empty ? gt`Assistant & group chats` : gt`Choose a computer`}
          {...(navigation.canGoBack() ? { onBack: navigation.goBack } : {})}
        />
        <ScreenScrollView
          contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 16 }}
        >
          {ready && computers.length === 0 ? (
            <View className="items-center pt-8 pb-6">
              <Face logo size={64} />
            </View>
          ) : null}
          {empty ? (
            ready ? (
              <WaitingForComputer />
            ) : (
              <EmptyState variant="plain" title={gt`Connecting…`} detail="T3 Connect" />
            )
          ) : null}
          <ListSection separated>
            {ready && !accountHome && computers.length === 0 ? (
              <ListRow
                icon="plus"
                label={gt`Add environment`}
                onPress={() => navigation.navigate("ConnectionsNew", { mode: "direct" })}
              />
            ) : null}
            {computers.map((e) => (
              <ListRow
                key={e.environmentId}
                icon="desktopcomputer"
                label={e.label}
                disabled={!e.entry.enabled}
                {...(!e.entry.enabled
                  ? { detail: gt({ context: "environment is switched off" })`Off` }
                  : {})}
                onPress={() =>
                  navigation.dispatch(
                    StackActions.push("Collaboration", { environmentId: e.environmentId }),
                  )
                }
              />
            ))}
            <ListRow
              icon="gearshape"
              label={gt`Advanced`}
              onPress={() => pushSettingsPage(navigation, "SettingsEnvironments")}
            />
          </ListSection>
        </ScreenScrollView>
      </View>
    );
  }
  const { panel } = route.params;
  if (panel === "settings")
    return (
      <ChatSettings
        environmentId={host.environmentId}
        room={route.params.room}
        computer={host.label}
        relay={host.relayManaged}
        connected={host.connection.phase === "connected"}
      />
    );
  if (panel === "issues" || panel === "pullRequests") return <ChatRepository tab={panel} />;
  return (
    <Workspace
      key={host.environmentId}
      params={route.params}
      label={host.label}
      environmentId={host.environmentId}
      connection={host.connection}
    />
  );
}

function Workspace({
  environmentId,
  params,
  label,
  connection,
}: {
  readonly params: Params;
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly connection: EnvironmentPresentation["connection"];
}) {
  const connected = connection.phase === "connected";
  const retryEnvironment = useRetryEnvironment();
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const focused = useIsFocused();
  const { panel, person } = params;
  const recentKey = "chorus.lastGlobal." + environmentId;
  const [selection, setSelection] = useState<string | undefined>(
    params.room ?? (panel ? "" : undefined),
  );
  const [previous, setPrevious] = useState<string>();
  const [checked, setChecked] = useState<string[]>([]);
  const room = selection ?? "";
  const [drafts] = useState(() => new Map<string, ChatDraft>());
  const [sync] = useState(createChatDraftSync);
  const [draftView, setDraftView] = useState<ReadonlyMap<string, ChatDraft>>(() => new Map());
  const putDraft = (key: string, draft: ChatDraft | undefined, local = true) => {
    const before = drafts.get(key);
    if (draft) drafts.set(key, draft);
    else drafts.delete(key);
    const textChanged = draft?.text !== before?.text;
    if (local && !draft?.adjust && (textChanged || before?.adjust))
      sync.edit(key, draft?.text || (!key && draft ? "" : null));
    setDraftView(new Map(drafts));
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Only discard attachments when leaving this computer, not when switching chats.
  useEffect(
    () => () => {
      for (const draft of drafts.values()) if (draft.files?.length) discardChatFiles(draft.files);
    },
    [drafts],
  );
  const [modelHistory] = useState<ChatModelHistory>(() => new Map());
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const access = useEnvironmentScope(environmentId, AuthAccessWriteScope);
  const operate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const canApprove = useEnvironmentScope(environmentId, AuthFilesystemWriteScope);
  const allowed = access && canRead;
  const projects = useProjects().filter((p) => p.environmentId === environmentId && !p.isScratch);
  const [history, setHistory] = useState<{
    window: CollaborationWindow;
    previous: CollaborationState;
  } | null>(null);
  const preferences = useChatPreferences();
  const active = useAppActive();
  const feed = allowed
    ? serverEnvironment.collaborationLive({
        environmentId,
        input: { room, window: history?.window ?? {} },
      })
    : null;
  const query = useEnvironmentQuery(feed);
  const snapshot = allowed ? (query.data ?? history?.previous) : undefined;
  const data = snapshot ? localizeChatTitles(snapshot, m) : undefined;
  const draftFeed = useEnvironmentQuery(
    allowed && operate && !panel && data?.draftSync
      ? serverEnvironment.collaborationDrafts({ environmentId, input: {} })
      : null,
  );
  const saveDraft = useAtomCommand(serverEnvironment.collaborationSaveDraft, {
    reportFailure: false,
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- 回收站中的会话可恢复，永久删除后才释放本机附件。
  useEffect(() => {
    if (!connected || !query.data?.draftSync || query.error) return;
    sync.reconcile(query.data.rooms, drafts.keys(), (removed) => {
      for (const key of removed) {
        const files = drafts.get(key)?.files;
        if (files?.length) discardChatFiles(files);
        drafts.delete(key);
      }
      setDraftView(new Map(drafts));
    });
  }, [connected, query.data?.rooms, query.data?.draftSync, query.error, sync, drafts]);
  const receive = useEffectEvent((rows: NonNullable<typeof draftFeed.data>) => {
    sync.connect(rows, {
      save: async (input) => {
        const result = await saveDraft({ environmentId, input });
        return result._tag === "Success" ? result.value : undefined;
      },
      apply: ({ room: key, text }) => {
        const old = drafts.get(key);
        if (old?.adjust || old?.text === text || (!old && text === null)) return;
        const keep = text !== null || old?.files?.length || old?.quote || old?.target;
        putDraft(key, keep ? { ...old, text: text ?? "", retry: undefined } : undefined, false);
      },
      warn: (why) =>
        Dialog.alert(
          gt`Draft`,
          why === "conflict"
            ? gt`This draft was also edited on another device. Check the local text before continuing.`
            : gt`Your draft could not sync. Keep the local text and check the connection.`,
        ),
    });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- 只有有权操作会话的已连接设备才订阅未发送的内容。
  useEffect(() => {
    if (connected && draftFeed.data && !draftFeed.error) receive(draftFeed.data);
    else sync.disconnect();
  }, [connected, draftFeed.data, draftFeed.error, sync]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- 切到后台时立即保存最后几个字符。
  useEffect(() => {
    if (!active || !focused) sync.flushAll();
  }, [active, focused, sync]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- 退出电脑的会话时释放旧连接。
  useEffect(
    () => () => {
      sync.flushAll();
      sync.disconnect();
    },
    [sync],
  );
  const action = useAtomCommand(serverEnvironment.collaborationCommand, { reportFailure: false });
  const openScratch = useAtomCommand(projectEnvironment.openScratch, { reportFailure: false });
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const writable = connected && allowed && operate;
  const execute = async (cmd: CollaborationCommand | "global") => {
    const failure = gt`Could not save changes`;
    if (cmd === "global") {
      const scratch = await openScratch({ environmentId, input: {} });
      if (scratch._tag === "Failure") {
        if (!isAtomCommandInterrupted(scratch))
          Dialog.alert(failure, atomCommandFailureMessage(scratch, m));
        return false;
      }
      cmd = { kind: "create", room: randomUUID(), projectId: scratch.value.id, global: true };
    }
    const result = await action({ environmentId, input: cmd });
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result))
        Dialog.alert(failure, atomCommandFailureMessage(result, m));
      return false;
    }
    return cmd.kind === "create" ? cmd.room : true;
  };
  const submit = async (cmd: CollaborationCommand | "global") => {
    if (!writable || lock.current || !focused) return false;
    lock.current = true;
    setBusy(true);
    return execute(cmd).finally(() => {
      lock.current = false;
      setBusy(false);
    });
  };
  const send: Apply = async (command) => Boolean(await submit(command));
  const open = (next: Params) => {
    const state = navigation.getState();
    const previous = state?.routes[state.index - 1];
    const prior = previous?.params as Params | undefined;
    if (
      next.room &&
      !next.panel &&
      previous?.name === "Collaboration" &&
      prior?.environmentId === environmentId &&
      prior.room === next.room &&
      !prior.panel
    ) {
      navigation.goBack();
      return;
    }
    navigation.dispatch(StackActions.push("Collaboration", { environmentId, ...next }));
  };
  // 只记住这台电脑上最后打开的全局对话 ID，不存聊天内容。
  const [recent] = useState(() => {
    try {
      return Storage.getItemSync(recentKey);
    } catch {
      return null;
    }
  });
  if (data && !data.needsSetup && selection === undefined) {
    setSelection(recentGlobalChat(data.rooms, recent)?.id ?? "");
  }
  const select = (id: string, from?: string) => {
    setHistory(null);
    setPrevious(from);
    setSelection(id);
  };
  // 空字符串代表尚未发送消息的全局对话，也可以从提醒返回。
  useHardwareBack(previous !== undefined, () => {
    if (previous === undefined) return false;
    select(previous);
    return true;
  });
  const create = async (projectId?: string) => {
    if (!projectId && data?.draftSync) {
      if (!drafts.has("")) putDraft("", { text: "" });
      select("");
      return;
    }
    const created = await submit(
      projectId ? { kind: "create", projectId, room: randomUUID() } : "global",
    );
    if (typeof created === "string" && navigation.isFocused()) {
      select(created);
    }
  };
  const current = data?.rooms.find((r) => r.id === room && !r.deleted);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- persist navigation, never messages or credentials.
  useEffect(() => {
    if (!current?.global || current.archived || panel || !focused) return;
    void Storage.setItem(recentKey, current.id).catch(() => undefined);
  }, [current?.global, current?.id, current?.archived, focused, panel, recentKey]);
  const blank: Conversation = {
    id: "",
    projectId: "",
    title: gt({ context: "Chorus mobile conversation" })`New chat`,
    manager: supervisorId,
    global: true,
    lastAt: null,
    worktreePath: null,
    branch: null,
    workspaceVersion: 0,
    model: null,
  };
  const chat = current ?? (!room && selection !== undefined ? blank : undefined);
  const apply: Apply = async (cmd) => {
    if (
      room ||
      (cmd.kind !== "send" &&
        cmd.kind !== "model" &&
        cmd.kind !== "create" &&
        cmd.kind !== "linkRoom")
    )
      return send(cmd);
    // 空白页只在用户实际发送、指定模型或关联项目时建会话。
    const id = await submit("global");
    if (typeof id !== "string") return false;
    const ok = await send(cmd.kind === "create" ? { ...cmd, origin: id } : { ...cmd, room: id });
    const draft = drafts.get("");
    if (ok && (cmd.kind === "create" || cmd.kind === "linkRoom")) {
      putDraft(id, {
        ...(draft ?? { text: "" }),
        target: cmd.kind === "create" ? cmd.room : cmd.targetRoom,
      });
    } else if (draft && (!ok || cmd.kind !== "send")) putDraft(id, draft);
    putDraft("", undefined);
    select(id);
    return ok;
  };
  const manager = data?.profiles.find((p) => p.id === (current?.manager ?? supervisorId));
  const selected = data?.profiles.find((p) => p.id === person);
  const disabled = busy || !writable;
  const projectName = (r: Conversation) =>
    r.global
      ? gt`Global chat`
      : (projects.find((p) => p.id === r.projectId)?.title ?? gt`Project chat`);
  const title =
    panel === "trash"
      ? gt`Trash`
      : panel === "archived"
        ? gt`Archived chats`
        : panel === "people"
          ? room
            ? gt`Group members`
            : gt`Assistant & agents`
          : panel === "newAgent"
            ? gt`Add agent`
            : panel === "scope"
              ? gt`Access to shared materials`
              : panel === "tags"
                ? gt`Manage tags`
                : panel === "edit"
                  ? (selected?.name ?? gt`Assistant settings`)
                  : gt`Assistant & group chats`;
  const showChat = data && !data.needsSetup && !panel && chat && data.room === room;
  const liveRooms =
    data?.rooms.filter((r) =>
      panel === "trash" ? r.deleted : !r.deleted && Boolean(r.archived) === (panel === "archived"),
    ) ?? [];
  const groups = [...new Set(liveRooms.map((r) => (r.global ? "" : r.projectId)))];
  const marked = panel === "trash" ? liveRooms.filter((r) => checked.includes(r.id)) : [];
  const changeTrash = (action: "restore" | "purge") => {
    if (disabled || !marked.length) return;
    const purge = action === "purge";
    void Dialog.confirm({
      title:
        marked.length === 1 ? marked[0]!.title : gt`Selected chats: ${{ count: marked.length }}`,
      ...(purge && {
        message: gt`Chat history and drafts will be permanently deleted. Other chats, files, worktrees and native Agent sessions will be kept. This cannot be undone.`,
      }),
      confirmText: purge ? gt`Delete permanently` : gt`Restore chat`,
      destructive: purge,
      onConfirm: () => {
        void send({ kind: "organize", action, rooms: marked.map((r) => r.id) }).then((ok) => {
          if (ok) setChecked([]);
        });
      },
    });
  };
  const problem = !allowed
    ? gt`This device needs permission to manage access and read threads.`
    : query.error;
  return (
    <View className="flex-1 bg-screen">
      {!showChat && (panel || data?.needsSetup || problem || !connected || room) ? (
        <AppBar
          title={title}
          subtitle={current ? projectName(current) : label}
          {...(navigation.canGoBack()
            ? { onBack: navigation.goBack }
            : {
                actions: [
                  {
                    icon: "gearshape",
                    accessibilityLabel: gt`Settings`,
                    onPress: () => open({ panel: "settings" }),
                  },
                ],
              })}
        />
      ) : null}
      {!data && !connected ? (
        <EnvironmentConnectionNotice
          environmentLabel={label}
          connection={connection}
          resource="chats"
          onRetry={() => void retryEnvironment(environmentId)}
        />
      ) : !data ? (
        <EmptyState
          variant="plain"
          title={problem ?? gt`Connecting…`}
          detail={label}
          {...(query.error ? { actionLabel: gt`Retry`, onAction: query.refresh } : {})}
        />
      ) : room && (!current || data.room !== room) ? (
        <EmptyState
          title={gt`This conversation is unavailable`}
          variant="plain"
          detail={label}
          {...(!panel ? { actionLabel: gt`Back to assistant`, onAction: () => select("") } : {})}
        />
      ) : !panel && !data.needsSetup && !chat ? (
        <View className="flex-1 items-center justify-center">
          <Face size={62} logo />
        </View>
      ) : showChat && chat ? (
        <GroupChat
          key={room}
          data={data}
          room={chat}
          environmentId={environmentId}
          connected={connected}
          writable={writable && !chat.archived}
          canManage={writable}
          canApprove={canApprove}
          busy={busy}
          send={apply}
          drafts={drafts}
          draftView={draftView}
          putDraft={putDraft}
          modelHistory={modelHistory}
          error={query.error}
          create={(projectId) => void create(projectId)}
          select={(id) => select(id)}
          drill={(id) => select(id, chat.global ? room : undefined)}
          back={previous !== undefined ? () => select(previous) : undefined}
          open={open}
          projects={projects}
          computer={label}
          loadingEarlier={!!history && !query.data && !query.error}
          loadEarlier={() => {
            if (query.error) return query.refresh();
            const first = data.messages[0];
            if (first && data.hasOlderMessages && query.data)
              setHistory({ window: { before: first.seq }, previous: query.data });
          }}
        />
      ) : (
        <KeyboardPaddedBody>
          {panel === "trash" && liveRooms.length > 0 && (
            <View className="flex-row flex-wrap items-center justify-between gap-1 px-4 pb-2">
              <Button
                size="compact"
                tone="text"
                disabled={disabled}
                label={marked.length === liveRooms.length ? gt`Deselect all` : gt`Select all`}
                onPress={() =>
                  setChecked(marked.length === liveRooms.length ? [] : liveRooms.map((r) => r.id))
                }
              />
              <Text textRole="label" className="text-foreground-muted">
                {marked.length} / {liveRooms.length}
              </Text>
              <Button
                size="compact"
                tone="secondary"
                disabled={disabled || !marked.length}
                label={gt`Restore`}
                onPress={() => changeTrash("restore")}
              />
              <Button
                size="compact"
                tone="danger"
                disabled={disabled || !marked.length}
                label={gt`Delete permanently`}
                onPress={() => changeTrash("purge")}
              />
            </View>
          )}
          <ScreenScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{
              paddingHorizontal: 16,
              paddingTop: 12,
              paddingBottom: insets.bottom + 24,
              gap: 20,
            }}
          >
            {!connected || query.error ? (
              <Text className="text-danger-foreground">
                {query.error ?? gt`Reconnecting to the computer…`}
              </Text>
            ) : null}
            {panel === "tags" && !data.needsSetup ? (
              <AgentTags tags={data.departments} send={send} disabled={disabled} />
            ) : panel === "scope" && current && selected ? (
              <AgentScope
                key={selected.id}
                person={selected}
                room={current}
                data={data}
                disabled={disabled || !!current.archived}
                send={send}
              />
            ) : data.needsSetup || panel === "edit" || panel === "newAgent" || panel === "scope" ? (
              data.needsSetup || (panel === "edit" && selected) || panel === "newAgent" ? (
                <AgentProfile
                  data={data}
                  environmentId={environmentId}
                  open={open}
                  key={selected?.id ?? "setup"}
                  profile={panel === "edit" && !data.needsSetup ? selected : undefined}
                  send={send}
                  disabled={disabled}
                  saved={() => {
                    if (panel && navigation.isFocused()) navigation.goBack();
                  }}
                />
              ) : (
                <Text className="text-foreground-muted">{gt`This agent is no longer available.`}</Text>
              )
            ) : panel === "people" ? (
              <People
                environmentId={environmentId}
                data={data}
                current={current}
                manager={manager}
                disabled={disabled}
                send={send}
                open={open}
              />
            ) : (
              <>
                {!liveRooms.length ? (
                  <View className="items-center gap-4 pt-16">
                    <View className="size-20 items-center justify-center rounded-full bg-grouped-card">
                      <SymbolView
                        name={
                          panel === "trash"
                            ? "trash"
                            : panel === "archived"
                              ? "archivebox"
                              : "bubble.left"
                        }
                        size={28}
                        tintColorClassName="accent-primary-text"
                      />
                    </View>
                    <Text
                      textRole="body"
                      className="text-center font-t3-medium text-foreground-muted"
                    >{gt`No conversations yet`}</Text>
                  </View>
                ) : null}
                {groups.map((key) => {
                  const items = liveRooms.filter((r) => (r.global ? "" : r.projectId) === key);
                  return (
                    <ListSection key={key} title={projectName(items[0]!)} separated>
                      {items.map((r, index) =>
                        panel === "trash" ? (
                          <SelectionRow
                            key={r.id}
                            role="checkbox"
                            isFirst={index === 0}
                            isLast={index === items.length - 1}
                            title={r.title}
                            {...(r.branch && { subtitle: r.branch })}
                            selected={checked.includes(r.id)}
                            disabled={disabled}
                            onPress={() =>
                              setChecked((old) =>
                                old.includes(r.id)
                                  ? old.filter((id) => id !== r.id)
                                  : [...old, r.id],
                              )
                            }
                          />
                        ) : (
                          <ListRow
                            key={r.id}
                            label={r.title}
                            icon={r.pinned ? "pin" : "bubble.left"}
                            detail={[
                              r.approvals?.length
                                ? gt`Needs approval`
                                : data.active.includes(r.id)
                                  ? gt`Working`
                                  : r.unread
                                    ? gt`Unread`
                                    : null,
                              r.branch,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                            oneLine
                            onPress={() => open({ room: r.id })}
                          />
                        ),
                      )}
                    </ListSection>
                  );
                })}
              </>
            )}
          </ScreenScrollView>
        </KeyboardPaddedBody>
      )}
      {focused &&
        !panel &&
        connected &&
        feed &&
        !query.error &&
        active &&
        preferences?.inAppNotificationsEnabled && (
          <ChatToast
            feed={feed}
            data={query.data}
            open={(id) => select(id, room)}
            completions={
              resolveThreadAlertKinds(preferences.notificationsOnlyWhenNeeded === true)
                .notifyOnCompletion
            }
          />
        )}
    </View>
  );
}

function ChatToast({
  data,
  feed,
  open,
  completions,
}: {
  data: CollaborationState | null;
  feed: ReturnType<typeof serverEnvironment.collaborationLive>;
  open: (id: string) => void;
  completions: boolean;
}) {
  const gt = useGT();
  const top = useSafeAreaInsets().top;
  const [observe] = useState(createRoomAlerts);
  const [seq, setSeq] = useState<number>();
  useAtomSubscribe(
    feed,
    (result) => {
      if (result._tag !== "Success") return;
      const next = observe(result.value).find(
        (r) => !showsRoomAlert(result.value, r) && (completions || r.lastAlert !== "reply"),
      );
      if (next) setSeq(next.lastSeq);
    },
    { immediate: true },
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Automatically dismiss only this transient notice.
  useEffect(() => {
    if (!seq) return;
    const timer = setTimeout(() => setSeq(undefined), 6000);
    return () => clearTimeout(timer);
  }, [seq]);
  const room = seq && data?.rooms.find((r) => r.lastSeq === seq);
  if (
    !data ||
    !room ||
    !room.lastAlert ||
    !room.unread ||
    room.archived ||
    room.deleted ||
    room.done ||
    showsRoomAlert(data, room)
  )
    return null;
  return (
    <View style={{ position: "absolute", top: top + 6, left: 12, right: 12 }}>
      <Toast
        message={
          room.lastAlert === "approval"
            ? gt`Approval needed`
            : room.lastAlert === "error"
              ? gt`Thread failed`
              : gt`New reply`
        }
        description={room.title}
        tone={
          room.lastAlert === "error"
            ? "danger"
            : room.lastAlert === "approval"
              ? "warning"
              : "success"
        }
        onDismiss={() => setSeq(undefined)}
        action={{
          label: gt`Open`,
          onPress: () => {
            setSeq(undefined);
            open(room.id);
          },
        }}
      />
    </View>
  );
}

function People({
  environmentId,
  data,
  current,
  manager,
  disabled,
  send,
  open,
}: {
  environmentId: EnvironmentId;
  data: CollaborationState;
  current: Conversation | undefined;
  manager: Profile | undefined;
  disabled: boolean;
  send: Apply;
  open: (p: Params) => void;
}) {
  const gt = useGT();
  const granted = data.permissions.find((p) => p.manager === manager?.id)?.enabled ?? data.enabled;
  const { workThread } = indexGroupMessages(data);
  const joined = new Set(data.members.filter((m) => m.room === current?.id).map((m) => m.person));
  const navigation = useNavigation();
  const manage = (p: Profile) => {
    if (!current || manager?.id === p.id) return;
    const join = !joined.has(p.id);
    void Dialog.confirm({
      title: p.name,
      message: current.title,
      confirmText: join ? gt`Add to chat` : gt`Remove from chat`,
      destructive: !join,
      onConfirm: () => void send({ kind: "member", room: current.id, person: p.id, join }),
    });
  };
  const row = (p: Profile) => {
    const thread = current ? workThread(p.id) : null;
    return (
      <View key={p.id}>
        <ListRow
          label={p.name}
          leading={<Face person={p} size={32} />}
          description={[
            p.role !== p.name && (p.lead && p.role === "助理" ? gt`Assistant` : p.role),
            ...(p.tags ?? []),
          ]
            .filter(Boolean)
            .join(" · ")}
          onPress={() => open({ panel: "edit", person: p.id })}
        />
        {current ? (
          <View className="flex-row flex-wrap gap-2 px-3 pb-2">
            {thread ? (
              <Button
                size="compact"
                tone="text"
                label={gt`View session`}
                accessibilityLabel={gt`View session` + " · " + p.name}
                onPress={() => {
                  navigation.dispatch(
                    StackActions.push("Thread", { environmentId, threadId: thread }),
                  );
                }}
              />
            ) : null}
            {joined.has(p.id) && !p.lead && !current.archived ? (
              <Button
                size="compact"
                tone="text"
                label={gt`Access to shared materials`}
                accessibilityLabel={gt`Access to shared materials` + " · " + p.name}
                onPress={() => open({ room: current.id, panel: "scope", person: p.id })}
              />
            ) : null}
            {p.id !== manager?.id && !current.archived ? (
              <Button
                size="compact"
                tone={joined.has(p.id) ? "danger" : "text"}
                disabled={disabled}
                accessibilityLabel={
                  (joined.has(p.id) ? gt`Remove from chat` : gt`Add to chat`) + " · " + p.name
                }
                label={joined.has(p.id) ? gt`Remove from chat` : gt`Add to chat`}
                onPress={() => manage(p)}
              />
            ) : null}
          </View>
        ) : null}
      </View>
    );
  };
  const agents = data.profiles.filter((p) => !current || joined.has(p.id) || manager?.id === p.id);
  const others = data.profiles.filter((p) => !agents.includes(p));
  return (
    <>
      {!current && (
        <ListSection separated>
          <ListRow
            icon="person.badge.plus"
            label={gt`Add agent`}
            disabled={disabled}
            onPress={() => open({ panel: "newAgent" })}
          />
          <ListRow
            icon="tag"
            label={gt`Manage tags`}
            detail={String(data.departments.length)}
            onPress={() => open({ panel: "tags" })}
          />
        </ListSection>
      )}
      <ListSection title={current ? gt`Group members` : gt`Assistant & agents`} separated>
        {agents.map(row)}
      </ListSection>
      {current && !current.archived && others.length ? (
        <ListSection title={gt`Available agents`} separated>
          {others.map(row)}
        </ListSection>
      ) : null}
      {manager ? (
        <ListSection title={gt`Assistant permissions`}>
          <ListRow
            icon="checkmark.shield"
            label={gt`Autonomous delegation`}
            disabled={disabled}
            detail={granted ? gt`On` : gt`Off`}
            onPress={() =>
              void Dialog.confirm({
                title: granted ? gt`Turn off delegation?` : gt`Allow autonomous delegation?`,
                message: gt`This applies to all conversations on this computer. Your assistant can create, reuse and invite agents. Development still requires your approval.`,
                confirmText: granted ? gt`Turn off` : gt`Allow`,
                onConfirm: () =>
                  void send({ kind: "grant", manager: manager.id, enabled: !granted }),
              })
            }
          />
        </ListSection>
      ) : null}
      {current ? (
        <ListSection>
          <ListRow
            label={current.archived ? gt`Restore chat` : gt`Archive chat`}
            icon="archivebox"
            disabled={disabled}
            onPress={() =>
              void Dialog.confirm({
                title: current.title,
                confirmText: current.archived ? gt`Restore chat` : gt`Archive chat`,
                onConfirm: () =>
                  void send({
                    kind: "organize",
                    rooms: [current.id],
                    action: current.archived ? "restore" : "archive",
                  }),
              })
            }
          />
        </ListSection>
      ) : null}
    </>
  );
}
