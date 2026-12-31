import { BlurTargetView } from "expo-blur";
import { replaceTextRange } from "@t3tools/shared/composerTrigger";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import type { DraftComposerAttachment } from "../../lib/composerImages";
import { pickChatFiles, chatFileError, discardChatFiles, sendChatFiles } from "./chatAttachments";
import { collaborationQueueOnly, collaborationTextOnly } from "@t3tools/contracts/collaboration";
import IconArrowUp from "@tabler/icons-react-native/IconArrowUp";
import IconAt from "@tabler/icons-react-native/IconAt";
import IconPlus from "@tabler/icons-react-native/IconPlus";
import IconX from "@tabler/icons-react-native/IconX";
import { useIsFocused } from "@react-navigation/native";
import {
  chatMembers,
  displayBody,
  indexGroupMessages,
  projectTargets,
  roomRecipients,
} from "@t3tools/client-runtime/collaboration-chat";
import { offeredPromptSuggestion } from "@t3tools/client-runtime/state/thread-activity-announcement";
import { orchestrationEnvironment } from "../../state/orchestration";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import * as Haptics from "expo-haptics";
import { ReadAloudBar } from "../read-aloud/ReadAloudBar";
import { useMessageTimeFormatter } from "../threads/useMessageTimeFormatter";
import { shouldTickStreamHaptic, type StreamingMessageMark } from "../threads/threadStreamHaptics";
import { ThreadId, type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { CollaborationState } from "@t3tools/contracts/collaboration";
import { randomUUID } from "expo-crypto";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useRef, useState, type ComponentRef } from "react";
import { AppState, Pressable, ScrollView, View } from "react-native";
import { GestureDetector } from "react-native-gesture-handler";
import { KeyboardAvoidingView, useKeyboardState } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useConversationLayout } from "../layout/useConversationLayout";
import { useHardwareBack } from "../../lib/backHandler";
import { ChatCheckout } from "./ChatCheckout";
import { ChatUsage } from "./ChatUsage";
import { useComposerCommandMenu } from "../threads/use-composer-command-menu";
import { ComposerCommandPopover } from "../threads/ComposerCommandPopover";
import { ComposerPopoverAnchor } from "../threads/ComposerPopoverAnchor";
import { ChatEditor, useChatDictation, useChatSend } from "./ChatEditor";
import { useChatPreferences } from "./useChatPreferences";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { useEnvironmentServerConfig } from "../../state/entities";
import { chatTimeline } from "./chatTimeline";
import type { Apply, Conversation, Params } from "./chatTypes";
import { ChatHeader, MenuSheet, LinkSheet, type Panel } from "./ChatChrome";
import {
  ChatClock,
  ConversationBackdrop,
  ChatGlass,
  ChatButton,
  ChatSheet,
  ChatRow,
  Face,
  useChatColors,
  useDrawerSwipe,
  useConversationScroll,
} from "./ChatUI";
import {
  ChatMessage,
  DateStamp,
  ChatText,
  Speaker,
  type ChatLine,
  type ChatIndex,
} from "./ChatMessages";
import { ProposalSheet, DeliverySheet, ReviseSheet, WorkSheet } from "./ChatDetails";
import { ConversationDrawer } from "./ConversationDrawer";
import { CompactModel, ChatModelSheet, chatModels, type ChatModelHistory } from "./ChatModel";

export type ChatDraft = {
  text: string;
  files?: readonly DraftComposerAttachment[];
  target?: string | undefined;
  quote?: ChatLine | undefined;
  adjust?: string | undefined;
  retry?: { key: string; requestId: string } | undefined;
};

function LiveReply({
  environmentId,
  reply,
  index,
  room,
  open,
}: {
  environmentId: EnvironmentId;
  reply: ChatIndex["liveReplies"][number];
  index: ChatIndex;
  room: Conversation;
  open: (threadId: string) => void;
}) {
  const { data } = useEnvironmentQuery(
    serverEnvironment.collaborationLiveReply({ environmentId, input: reply.input }),
  );
  const focused = useIsFocused();
  const enabled = useChatPreferences()?.streamingHapticsEnabled === true && focused;
  const previous = useRef<StreamingMessageMark | null | undefined>(undefined);
  const lastTickAt = useRef(0);
  const length = data?.length ?? 0;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Reuse the native haptic gate on the existing group stream without subscribing to a second feed.
  useEffect(() => {
    const now = Date.now();
    const latest = length ? { id: reply.run.id, textLength: length } : null;
    if (
      previous.current !== undefined &&
      AppState.currentState === "active" &&
      shouldTickStreamHaptic({
        enabled,
        previous: previous.current,
        latest,
        lastTickAt: lastTickAt.current,
        now,
      })
    ) {
      lastTickAt.current = now;
      void Haptics.selectionAsync();
    }
    previous.current = latest;
  }, [enabled, length, reply.run.id]);
  if (!data) return null;
  const { run } = reply;
  return (
    <Speaker
      name={run.name}
      at={run.created}
      person={index.profiles.get(run.person)}
      global={room.global}
      view={run.threadId ? () => open(run.threadId!) : undefined}
    >
      <ChatText text={data} global={room.global} />
    </Speaker>
  );
}

export function GroupChat(props: {
  readonly data: CollaborationState;
  readonly room: Conversation;
  readonly environmentId: EnvironmentId;
  readonly connected: boolean;
  readonly writable: boolean;
  readonly canApprove: boolean;
  readonly busy: boolean;
  readonly send: Apply;
  readonly error: string | null;
  readonly drafts: Map<string, ChatDraft>;
  readonly draftView: ReadonlyMap<string, ChatDraft>;
  readonly putDraft: (key: string, value: ChatDraft | undefined) => void;
  readonly modelHistory: ChatModelHistory;
  readonly canManage: boolean;
  readonly create: (projectId?: string) => void;
  readonly open: (params: Params) => void;
  readonly select: (room: string) => void;
  readonly drill: (room: string) => void;
  readonly back: (() => void) | undefined;
  readonly projects: readonly EnvironmentProject[];
  readonly computer: string;
  readonly loadEarlier: () => void;
  readonly loadingEarlier: boolean;
}) {
  const { data, room, environmentId, send, busy, writable } = props;
  const gt = useGT();
  const colors = useChatColors();
  const messages = useMessages();
  const focused = useIsFocused();
  const insets = useSafeAreaInsets();
  const keyboardVisible = useKeyboardState((state) => state.isVisible);
  const config = useEnvironmentServerConfig(environmentId);
  const providers = config?.providers;
  const preferences = useChatPreferences();
  const clock = useMessageTimeFormatter();
  const [landing] = useState(() =>
    preferences?.openThreadsAtLastUserMessage
      ? data.messages.findLast((line) => line.author === "user" && !line.canceled)?.seq
      : undefined,
  );
  const { scroll, anchor, atEnd, latest, pause } = useConversationScroll(landing !== undefined);

  const [panel, setPanel] = useState<Panel>(null);
  const layout = useConversationLayout();
  const [hideList, setHideList] = useState(false);
  const showingWork = !!panel && typeof panel === "object" && "work" in panel;
  const docked = layout.split && showingWork;
  const sideList = layout.split && !showingWork && (!hideList || panel === "history");
  const openList = () => {
    if (layout.split) {
      setHideList(sideList);
      setPanel(null);
    } else setPanel("history");
  };
  useHardwareBack(showingWork, () => {
    setPanel(null);
    return true;
  });
  const background = useRef<ComponentRef<typeof View>>(null);
  const transcript = useRef<ComponentRef<typeof View>>(null);
  const [typing, setTyping] = useState(false);
  const [posting, setPosting] = useState(false);
  const draft: ChatDraft = props.draftView.get(room.id) ?? { text: "" };
  const { text, quote, adjust, target, files = [] } = draft;
  const capabilities = config?.environment.capabilities;
  const uploads = capabilities?.attachmentUploads;
  const maxBytes = capabilities?.fileAttachments?.maxUploadBytes;
  const mounted = useRef(true);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Discard late file selections when a room unmounts.
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [importing, setImporting] = useState(false);
  const update = (change: Partial<ChatDraft>) => {
    if (posting) return;
    const next = { ...(props.drafts.get(room.id) ?? draft), ...change };
    props.putDraft(room.id, next);
    return next;
  };
  const attach = async (source: Parameters<typeof pickChatFiles>[0]) => {
    if (!uploads || posting || importing || !writable || adjust) return;
    setPanel(null);
    setImporting(true);
    const importFiles = async () => {
      const result = await pickChatFiles(source, files.length, maxBytes);
      const next = [...files, ...result.attachments];
      const error = chatFileError(next, false, messages);
      if (error || !mounted.current) discardChatFiles(result.attachments);
      else if (result.attachments.length) update({ files: next });
      if (mounted.current && (error || result.error))
        Dialog.alert(gt`Could not attach file`, error || result.error || "");
    };
    return importFiles()
      .catch((error: unknown) => {
        Dialog.alert(
          gt`Could not attach file`,
          errorDisplayMessage(error, messages) ?? gt`Try again.`,
        );
      })
      .finally(() => {
        setImporting(false);
      });
  };
  const voice = useChatDictation({
    ownerKey: `collaboration:${environmentId}:${room.id}`,
    label: room.title,
    text,
    readDraftMessage: () => props.drafts.get(room.id)?.text ?? "",
    onChangeDraftMessage: (value) => update({ text: value }),
    disabled: posting || !writable,
    hidden: !!panel && !docked,
  });
  const { editor } = voice;
  const close = () => setPanel(null);
  const swipe = useDrawerSwipe(false, () => {
    if (!panel && !sideList) openList();
  });
  const create = (id?: string) => {
    close();
    props.create(id);
  };
  const edit = () => {
    close();
    requestAnimationFrame(() => editor.current?.focus());
  };
  const disabled = busy || posting || !writable;
  const [now] = useState(() => new Date());
  const index = indexGroupMessages(data);
  const prediction = index.suggestionThread;
  const predictionQuery = useEnvironmentQuery(
    prediction && config?.settings.promptSuggestionsEnabled === true && writable && props.connected
      ? orchestrationEnvironment.v2.promptSuggestion({
          environmentId,
          input: { threadId: prediction.id },
        })
      : null,
  );
  const hint =
    !text && !files.length && !quote && !adjust && !target && !posting && !voice.isBusy && !panel
      ? offeredPromptSuggestion(predictionQuery.data, prediction?.latestRun, [])?.text
      : undefined;
  const acceptHint = () => {
    if (!hint || props.drafts.get(room.id)?.text || !voice.canApplySuggestion()) return false;
    update({ text: hint });
    const end = hint.length;
    requestAnimationFrame(() => {
      editor.current?.focus();
      editor.current?.setSelection({ start: end, end });
    });
    return true;
  };
  const manager = index.profiles.get(room.manager);
  const assistantName = manager?.name ?? gt`Assistant`;
  const members = chatMembers(data, room);
  const byName = [...members].sort((a, b) => b.name.length - a.name.length);
  const currentProject = props.projects.find((p) => p.id === room.projectId);
  const project = currentProject?.title ?? gt`Project chat`;
  const catalog =
    room.global && !adjust
      ? projectTargets(props.projects, data.rooms, room.id, room.manager, target)
      : null;
  const destination = catalog?.target;
  const modelRoom = destination?.room ?? room;
  const value = modelRoom.model;
  const selection = value ?? manager?.model ?? null;
  const models = chatModels(
    gt,
    config,
    selection,
    destination?.project.id ?? currentProject?.id ?? null,
  );
  const stale = !!target && !adjust && !destination;
  const link = async (id: string | undefined, kind: "create" | "link" | "use") => {
    let next = id;
    if (kind === "create" && id) {
      next = randomUUID();
      if (
        !(await send({
          kind: "create",
          room: next,
          projectId: id,
          origin: room.id,
          manager: room.manager,
        }))
      )
        return;
    } else if (kind === "link" && id) {
      if (!(await send({ kind: "linkRoom", room: room.id, targetRoom: id, link: true }))) return;
    }
    if (!room.id && kind !== "use") return;
    update({ target: next });
    edit();
  };
  const addressed = roomRecipients(text, byName);
  const textOnly = (addressed.recipients.length ? addressed.recipients : [manager]).some(
    (person) => {
      const model = (person?.id === room.manager ? null : person?.model) ?? selection;
      return (
        model && collaborationTextOnly(providers?.find((p) => p.instanceId === model.instanceId))
      );
    },
  );
  const fileError = files.length
    ? adjust
      ? gt`Remove attachments to follow up during a turn.`
      : !uploads || (!maxBytes && files.some((f) => f.type === "file"))
        ? gt`This server does not support file attachments.`
        : chatFileError(files, textOnly, messages)
    : null;
  const through = data.messages.at(-1)?.seq;
  const lastSeen = useRef<number | undefined>(undefined);
  const canReadNow =
    focused && !panel && atEnd && writable && room.unread && through === room.lastSeq;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Confirm only messages displayed on this focused, foreground device.
  useEffect(() => {
    if (!canReadNow) {
      lastSeen.current = undefined;
      return;
    }
    if (!through || busy) return;
    const read = () => {
      if (AppState.currentState !== "active" || lastSeen.current === through) return;
      lastSeen.current = through;
      void send({ kind: "organize", action: "read", rooms: [room.id], through });
    };
    read();
    const listener = AppState.addEventListener("change", read);
    return () => listener.remove();
  }, [through, room.id, busy, canReadNow, send]);
  const reply = (line: ChatLine) => {
    update({ quote: line, adjust: undefined });
    edit();
  };
  const mention = (name: string) => {
    const tag = "@" + name + " ";
    // 只有开头的连续 @成员才表示收件人，正文中的 @ 保留原生路径补全。
    if (
      trigger?.kind === "path" &&
      !roomRecipients(text.slice(0, trigger.rangeStart), byName).body
    ) {
      const next = replaceTextRange(text, trigger.rangeStart, trigger.rangeEnd, tag);
      const range = { start: next.cursor, end: next.cursor };
      update({ text: next.text });
      menu.onSelectionChange(range);
      requestAnimationFrame(() => editor.current?.setSelection(range));
    } else {
      update({ text: text.startsWith(tag) ? text : tag + (text === "@" ? "" : text) });
    }
    edit();
  };
  const runs = [
    ...index.running.map((x) => ({
      run: x,
      targetRoom: undefined,
      stopping: false,
      queueOnly: collaborationQueueOnly(
        providers?.find((p) => p.instanceId === x.requested.instanceId),
      ),
    })),
    ...(data.linkedExecutions ?? []).map((link) => ({
      run: link.execution,
      targetRoom: link.room,
      stopping: link.stopping,
      queueOnly: link.queueOnly,
    })),
  ];
  const selected = runs.find((x) => x.run.id === adjust);
  const canSend =
    !disabled && !posting && !stale && !voice.blocksSubmission && text.length <= 12000;
  const action = useChatSend(!!selected, !!selected?.queueOnly);
  const post = async (alternate = false) => {
    if (!enabled) return;
    const delivery = alternate && action.alternate ? action.alternate : action.action;
    const recipients = addressed.recipients.map((p) => p.id);
    // 断网可能只丢失回执。重试同一条消息时沿用请求 ID，避免重复派工。
    const key = JSON.stringify([
      text,
      files.map((f) => f.id),
      recipients,
      quote?.seq,
      adjust,
      delivery,
      room.workspaceVersion,
      target,
      destination?.room.workspaceVersion,
    ]);
    const requestId = draft.retry?.key === key ? draft.retry.requestId : randomUUID();
    const pending = update({ retry: { key, requestId } });
    if (adjust && (!selected || selected.stopping || selected.run.state !== "running")) {
      Dialog.alert(
        gt`This turn has ended. Cancel the follow-up to keep your draft and ask the assistant.`,
      );
      return;
    }
    setPosting(true);
    const sendDraft = async () => {
      const ok = adjust
        ? await send({
            kind: "adjust",
            room: room.id,
            execution: adjust,
            requestId,
            action: delivery === "steer" ? "steer" : "queue",
            text: text.trim(),
            ...(selected?.targetRoom ? { targetRoom: selected.targetRoom } : {}),
          })
        : await sendChatFiles(
            environmentId,
            files,
            textOnly,
            text,
            async (attachments) =>
              mounted.current &&
              send({
                kind: "send",
                ...(attachments.length ? { files: attachments } : {}),
                room: room.id,
                requestId,
                to: recipients[0] ?? room.manager,
                text: addressed.body.trim(),
                ...(recipients.length > 1 ? { recipients } : {}),
                ...(quote ? { quote: quote.seq } : {}),
                ...(destination
                  ? {
                      targetRoom: destination.room.id,
                      targetWorkspaceVersion: destination.room.workspaceVersion,
                    }
                  : {}),
                ...(!room.global ? { workspaceVersion: room.workspaceVersion } : {}),
              }),
          );
      if (ok && props.drafts.get(room.id) === pending) {
        if (files.length) discardChatFiles(files);
        props.putDraft(room.id, undefined);
        latest();
      }
    };
    return sendDraft()
      .catch((error: unknown) => {
        Dialog.alert(
          gt`Could not send message`,
          errorDisplayMessage(error, messages) ?? gt`Try again.`,
        );
      })
      .finally(() => {
        setPosting(false);
      });
  };
  const hasProgress = !!(data.checklist || runs.length);
  const running = runs.length > 0 || data.active.includes(room.id);
  const enabled =
    canSend &&
    !importing &&
    !fileError &&
    (!!(adjust ? text : addressed.body).trim() || !!files.length);
  const visible = chatTimeline(data.messages, room.manager, index.jobs);
  const detail = panel && typeof panel === "object" ? panel : null;
  const seq =
    detail &&
    ("plan" in detail
      ? detail.plan
      : "revise" in detail
        ? detail.revise
        : "diff" in detail
          ? detail.diff
          : null);
  const plan = seq ? index.plans.get(seq) : null;
  const destinationPlan = plan && data.rooms.find((r) => r.id === plan.room && !r.deleted);
  const planProject =
    props.projects.find((p) => p.id === destinationPlan?.projectId)?.title ?? project;
  const locked =
    disabled ||
    !destinationPlan ||
    !!destinationPlan.archived ||
    !!(plan && !plan.approval && data.active.includes(plan.room));
  const showModel = () => setPanel("model");
  const recipientModel = selected
    ? "requested" in selected.run
      ? selected.run.requested
      : null
    : (addressed.recipients[0]?.model ?? selection);
  const cwd =
    destination?.room.worktreePath ??
    destination?.project.workspaceRoot ??
    room.worktreePath ??
    currentProject?.workspaceRoot ??
    null;
  const menu = useComposerCommandMenu({
    draftMessage: text,
    ownerKey: null,
    environmentId,
    projectCwd: cwd,
    selectedProviderStatus:
      providers?.find((p) => p.instanceId === recipientModel?.instanceId) ?? null,
    hasThread: false,
    hasCompactableConversation: false,
    showSkillsInSlashMenu: preferences?.showSkillsInSlashMenu !== false,
    searchThreads: false,
    enabled: typing && !panel && !posting && !voice.isBusy && writable,
    onChangeDraftMessage: (next) => update({ text: next }),
    onOpenModelPicker: showModel,
  });
  const trigger = menu.trigger;
  const menuItems = menu.items.filter(
    (item) =>
      item.type === "skill" ||
      item.type === "path" ||
      (item.type === "slash-command" && item.command === "model" && !adjust),
  );
  const candidates =
    trigger?.kind === "path" &&
    !adjust &&
    !room.global &&
    !roomRecipients(text.slice(0, trigger.rangeStart), byName).body
      ? members.filter((p) => p.name.toLowerCase().startsWith(trigger.query.toLowerCase()))
      : [];
  const showCommands =
    trigger &&
    (trigger.kind === "slash-command" ||
      (trigger.kind === "skill" && text[trigger.rangeStart] === "$") ||
      (trigger.kind === "path" && cwd && !!trigger.query));
  return (
    <ChatClock.Provider value={clock}>
      <ConversationBackdrop.Provider value={background}>
        <KeyboardAvoidingView
          automaticOffset
          behavior="padding"
          className="flex-1"
          style={{ backgroundColor: colors.paper }}
        >
          <View
            className="flex-1 flex-row"
            style={{
              backgroundColor: colors.paper,
              paddingLeft: sideList || docked ? layout.left : layout.detailLeft,
              paddingRight: layout.right,
              gap: layout.gap,
            }}
          >
            <BlurTargetView
              ref={background}
              style={{ flex: 1, flexDirection: "row", gap: layout.gap }}
            >
              {sideList || panel === "history" ? (
                <ConversationDrawer
                  drafts={props.draftView}
                  discardDraft={() => {
                    const old = props.drafts.get("");
                    if (old !== props.draftView.get("")) {
                      Dialog.alert(gt`Draft`, gt`The draft changed. Please check it again.`);
                      return;
                    }
                    if (old?.files?.length) discardChatFiles(old.files);
                    props.putDraft("", undefined);
                  }}
                  sidebarWidth={sideList ? layout.sidebar : undefined}
                  blurComposer={() => editor.current?.blur()}
                  data={data}
                  environmentId={environmentId}
                  computer={props.computer}
                  send={async (cmd) => {
                    const ok = await send(cmd);
                    if (
                      ok &&
                      cmd.kind === "organize" &&
                      cmd.rooms.includes(room.id) &&
                      ["archive", "delete", "unread"].includes(cmd.action)
                    )
                      props.select("");
                    return ok;
                  }}
                  trash={() => {
                    close();
                    props.open({ panel: "trash" });
                  }}
                  projects={props.projects}
                  disabled={busy || !props.canManage}
                  select={(id) => {
                    close();
                    props.select(id);
                  }}
                  create={create}
                  settings={() => {
                    close();
                    props.open({ panel: "settings", room: room.id });
                  }}
                  archived={() => {
                    close();
                    props.open({ panel: "archived" });
                  }}
                  close={close}
                />
              ) : null}
              <View
                className="min-w-0 flex-1"
                collapsable={false}
                pointerEvents={showingWork && !docked ? "none" : "auto"}
                accessibilityElementsHidden={showingWork && !docked}
                importantForAccessibility={showingWork && !docked ? "no-hide-descendants" : "auto"}
              >
                <ChatHeader
                  openList={openList}
                  empty={!visible.length && !running}
                  running={running}
                  done={room.done}
                  compactHeight={layout.compactHeight}
                  room={room}
                  manager={manager}
                  members={members}
                  project={project}
                  back={props.back}
                  create={() => create()}
                  panel={setPanel}
                  disabled={!props.canManage || busy}
                />
                <View className="flex-1">
                  {props.error || !props.connected ? (
                    <Text className="px-4 py-2 text-danger-foreground">
                      {props.error ?? gt`Reconnecting to the computer…`}
                    </Text>
                  ) : null}
                  <BlurTargetView ref={transcript} style={{ flex: 1, marginBottom: -18 }}>
                    <GestureDetector gesture={swipe}>
                      <ScrollView
                        {...scroll}
                        className="flex-1"
                        style={{ backgroundColor: colors.paper }}
                        contentContainerStyle={{
                          flexGrow: 1,
                          paddingHorizontal: layout.split ? 20 : 18,
                          paddingTop: room.global ? 5 : 12,
                          paddingBottom: 32,
                        }}
                        keyboardShouldPersistTaps="handled"
                        maintainVisibleContentPosition={
                          data.hasOlderMessages ? { minIndexForVisible: 0 } : undefined
                        }
                      >
                        {data.hasOlderMessages ? (
                          <Button
                            fullWidth
                            size="compact"
                            tone="text"
                            label={gt`Earlier messages`}
                            loading={props.loadingEarlier}
                            onPress={() => {
                              pause();
                              props.loadEarlier();
                            }}
                          />
                        ) : null}
                        {visible.length ? (
                          visible.map((line, n) => {
                            const previous = visible[n - 1];
                            return (
                              <View
                                key={line.seq}
                                onLayout={landing === line.seq ? anchor : undefined}
                              >
                                {!previous ||
                                new Date(previous.at).toDateString() !==
                                  new Date(line.at).toDateString() ? (
                                  <DateStamp at={line.at} today={now} />
                                ) : null}
                                <ChatMessage
                                  environmentId={environmentId}
                                  windowsDrivePaths={capabilities?.windowsDrivePaths}
                                  line={line}
                                  consecutiveSystem={previous?.author === "system"}
                                  data={data}
                                  index={index}
                                  projects={props.projects}
                                  people={byName}
                                  room={room}
                                  open={props.drill}
                                  details={setPanel}
                                  reply={writable ? () => reply(line) : undefined}
                                />
                              </View>
                            );
                          })
                        ) : (
                          <View
                            className="items-center justify-center gap-3"
                            style={{ flexGrow: 0.86 }}
                          >
                            {room.global ? (
                              <>
                                <Pressable
                                  accessibilityRole="button"
                                  accessibilityLabel={gt`Assistant settings`}
                                  onPress={() => setPanel("assistant")}
                                  className="items-center gap-4 active:opacity-75"
                                >
                                  <Face person={manager} size={layout.split ? 130 : 110} />
                                  <Text
                                    className="font-t3-bold text-[23px] tracking-tight text-center"
                                    style={{ color: colors.ink }}
                                  >
                                    {gt`Hi, I’m ${{ name: assistantName }}`}
                                  </Text>
                                </Pressable>
                                <Text className="text-[14px] text-foreground-muted">{gt`What’s on your mind?`}</Text>
                              </>
                            ) : (
                              <>
                                <Face logo size={62} />
                                <Text className="font-t3-bold text-[22px] tracking-tight">{gt`What’s on your mind?`}</Text>
                                <Text className="text-[13px] text-foreground-muted">{project}</Text>
                              </>
                            )}
                          </View>
                        )}
                        {props.connected &&
                          index.liveReplies.map((reply) => (
                            <LiveReply
                              key={reply.run.id}
                              environmentId={environmentId}
                              reply={reply}
                              index={index}
                              room={room}
                              open={(work) => setPanel({ work })}
                            />
                          ))}
                      </ScrollView>
                    </GestureDetector>
                  </BlurTargetView>
                  {room.id ? (
                    <ReadAloudBar
                      environmentId={environmentId}
                      threadId={ThreadId.make("chorus-" + room.id)}
                    />
                  ) : null}
                  {!atEnd ? (
                    <Button
                      size="compact"
                      fullWidth
                      tone="text"
                      label={gt`Latest messages`}
                      onPress={latest}
                    />
                  ) : null}
                  {running ? (
                    <Button
                      size="compact"
                      tone="text"
                      label={runs.length ? gt`Working · ${{ count: runs.length }}` : gt`Working`}
                      onPress={() => setPanel("progress")}
                    />
                  ) : null}
                  <View
                    style={{
                      paddingTop: 7,
                      paddingHorizontal: layout.split ? 15 : 13,
                      paddingBottom: keyboardVisible ? 6 : Math.max(insets.bottom + 5, 10),
                    }}
                  >
                    {room.archived || (props.connected && !writable) ? (
                      <Text className="p-3 text-center text-foreground-muted">{gt`Read only`}</Text>
                    ) : (
                      <>
                        {candidates.length ? (
                          <ComposerPopoverAnchor>
                            <ScrollView
                              keyboardShouldPersistTaps="handled"
                              className="max-h-48 rounded-2xl border px-3"
                              style={{
                                backgroundColor: colors.paper,
                                borderColor: colors.border,
                              }}
                            >
                              {candidates.map((p) => (
                                <ChatRow
                                  key={p.id}
                                  label={p.name}
                                  icon={<Face person={p} size={27} />}
                                  arrow={false}
                                  onPress={() => mention(p.name)}
                                />
                              ))}
                            </ScrollView>
                          </ComposerPopoverAnchor>
                        ) : showCommands && trigger ? (
                          <ComposerPopoverAnchor>
                            <ComposerCommandPopover
                              items={menuItems}
                              triggerKind={trigger.kind}
                              isLoading={menu.isLoading}
                              onSelect={(item) => menu.onSelect(item)}
                            />
                          </ComposerPopoverAnchor>
                        ) : null}
                        {quote || adjust ? (
                          <View className="flex-row items-center gap-2 px-2">
                            <Text
                              numberOfLines={1}
                              className="flex-1 text-sm text-foreground-muted"
                            >
                              {quote
                                ? (quote.author === "user" ? gt`Me` : quote.name) +
                                  " · " +
                                  displayBody(quote)
                                : selected
                                  ? action.action === "queue"
                                    ? gt`Queue for ${{ name: selected.run.name }}`
                                    : gt`Follow up with ${{ name: selected.run.name }}`
                                  : gt`This turn has ended`}
                            </Text>
                            <ChatButton
                              label={gt`Cancel`}
                              onPress={() => update({ quote: undefined, adjust: undefined })}
                            >
                              <IconX size={17} color={colors.sub} />
                            </ChatButton>
                          </View>
                        ) : null}
                        {target && !adjust ? (
                          <View
                            className="mb-1 flex-row items-center rounded-2xl px-2"
                            style={{ backgroundColor: colors.soft }}
                          >
                            <Pressable
                              className="flex-1"
                              onPress={() => setPanel("link")}
                              accessibilityRole="button"
                            >
                              <Text numberOfLines={1} className="text-sm">
                                {destination
                                  ? destination.project.title + " / " + destination.room.title
                                  : gt`This conversation is unavailable`}
                              </Text>
                            </Pressable>
                            <ChatButton
                              label={gt`Detect project automatically`}
                              onPress={() => update({ target: undefined })}
                            >
                              <IconX size={16} color={colors.sub} />
                            </ChatButton>
                          </View>
                        ) : null}
                        <ChatGlass composer focus={typing} target={transcript}>
                          {files.length ? (
                            <ScrollView
                              horizontal
                              contentContainerClassName="gap-2 px-2 pt-2"
                              keyboardShouldPersistTaps="handled"
                            >
                              {files.map((f) => (
                                <Pressable
                                  key={f.id}
                                  accessibilityRole="button"
                                  accessibilityLabel={gt`Remove ${{ name: f.name }}`}
                                  disabled={posting || importing}
                                  onPress={() => {
                                    update({ files: files.filter((x) => x.id !== f.id) });
                                    discardChatFiles([f]);
                                  }}
                                  className="flex-row items-center gap-2 rounded-xl px-3 py-2"
                                  style={{ backgroundColor: colors.soft }}
                                >
                                  <Text className="max-w-48 text-sm" numberOfLines={1}>
                                    {f.name}
                                  </Text>
                                  <IconX size={15} color={colors.sub} />
                                </Pressable>
                              ))}
                            </ScrollView>
                          ) : null}
                          {fileError ? (
                            <Text className="px-3 pt-2 text-xs text-danger-foreground">
                              {fileError}
                            </Text>
                          ) : null}
                          <View className="flex-row items-center">
                            <View className="min-w-0 flex-1">
                              <ChatEditor
                                {...(uploads && !adjust
                                  ? {
                                      onPasteImages: (uris: readonly string[]) => void attach(uris),
                                    }
                                  : {})}
                                ref={editor}
                                skills={menu.skills}
                                selection={menu.selection}
                                multiline
                                readOnly={posting || voice.freezesEditor}
                                dictationEdit={voice.dictationEdit}
                                onSelectionChange={(next) => {
                                  voice.onSelectionChange(next);
                                  menu.onSelectionChange(next);
                                }}
                                onSubmit={(alternate) => void post(alternate)}
                                submitTitle={action.label}
                                value={text}
                                onFocus={() => setTyping(true)}
                                onBlur={() => setTyping(false)}
                                placeholder={
                                  hint ??
                                  (room.global
                                    ? gt`Message ${{ name: assistantName }}`
                                    : gt`Message, @mention a member`)
                                }
                                onChangeText={(value) => {
                                  if ((value === " " || value === "\u3000") && acceptHint()) return;
                                  update({ text: value });
                                }}
                              />
                            </View>
                            {hint ? (
                              <Pressable
                                accessibilityRole="button"
                                accessibilityLabel={hint}
                                className="min-h-[44px] max-w-[40%] justify-center pl-1 pr-[13px] active:opacity-60 android:min-h-[48px]"
                                onPress={acceptHint}
                              >
                                <Text
                                  className="text-xs"
                                  style={{ color: colors.accent }}
                                >{gt`Space to use`}</Text>
                              </Pressable>
                            ) : null}
                          </View>
                          {text.length > 12000 ? (
                            <Text className="px-3 text-xs text-danger-foreground">
                              {text.length} / 12000
                            </Text>
                          ) : null}
                          {voice.error}
                          <View className="flex-row items-center">
                            {voice.isBusy ? (
                              voice.indicator
                            ) : !adjust ? (
                              <>
                                <ChatButton
                                  compact
                                  label={gt`More message options`}
                                  onPress={() => setPanel("plus")}
                                >
                                  <View
                                    className="size-[32px] items-center justify-center rounded-full"
                                    style={{ backgroundColor: colors.soft }}
                                  >
                                    <IconPlus size={22} strokeWidth={1.8} color={colors.ink} />
                                  </View>
                                </ChatButton>
                                {!room.global ? (
                                  <ChatButton
                                    compact
                                    label={gt`Mention a member`}
                                    onPress={() => setPanel("mention")}
                                  >
                                    <IconAt size={20} strokeWidth={1.8} color={colors.sub} />
                                  </ChatButton>
                                ) : null}
                                <CompactModel
                                  model={models.active}
                                  selection={selection}
                                  open={showModel}
                                  disabled={posting || stale}
                                />
                              </>
                            ) : (
                              <View className="flex-1" />
                            )}
                            {voice.button}
                            {!voice.isBusy ? (
                              <ChatButton
                                compact
                                label={action.label}
                                disabled={!enabled}
                                onPress={() => void post()}
                                onLongPress={action.alternate ? () => void post(true) : undefined}
                              >
                                <View
                                  className="size-[33px] items-center justify-center rounded-full"
                                  style={{
                                    backgroundColor: enabled ? colors.accent : colors.input,
                                  }}
                                >
                                  <IconArrowUp
                                    size={21}
                                    strokeWidth={2.4}
                                    color={enabled ? "white" : "#8b8e97"}
                                  />
                                </View>
                              </ChatButton>
                            ) : null}
                          </View>
                        </ChatGlass>
                      </>
                    )}
                  </View>
                </View>
              </View>
            </BlurTargetView>
            {detail && "work" in detail ? (
              <WorkSheet
                dockWidth={docked ? layout.work : undefined}
                key={detail.work}
                connected={props.connected && !busy && !props.error}
                thread={detail.work}
                follow={(work) => setPanel({ work })}
                data={data}
                index={index}
                manager={manager}
                project={project}
                environmentId={environmentId}
                close={close}
              />
            ) : null}

            {panel === "checkout" ? (
              <ChatCheckout
                key={room.workspaceVersion}
                room={room}
                project={currentProject}
                environmentId={environmentId}
                disabled={disabled || running}
                send={send}
                close={close}
              />
            ) : null}
            {panel === "usage" ? (
              <ChatUsage room={room} environmentId={environmentId} close={close} />
            ) : null}
            {panel === "progress" ? (
              <ChatSheet title={gt`Progress`} close={close}>
                {data.checklist ? (
                  <Text selectable className="text-sm text-foreground">
                    {data.checklist.text}
                  </Text>
                ) : null}
                {runs.map(({ run, targetRoom, stopping }) => (
                  <View key={run.id} className="flex-row items-center gap-1 py-1">
                    <Text className="flex-1 text-sm text-foreground">{run.name}</Text>
                    {writable && run.state === "running" && !stopping ? (
                      <>
                        <Button
                          size="compact"
                          label={gt`Follow up`}
                          disabled={busy}
                          onPress={() => {
                            update({ adjust: run.id, quote: undefined });
                            edit();
                          }}
                        />
                        <Button
                          size="compact"
                          label={gt`Stop`}
                          disabled={busy}
                          tone="text"
                          onPress={() =>
                            void Dialog.confirm({
                              title: gt`Stop this turn?`,
                              message: run.name,
                              destructive: true,
                              confirmText: gt`Stop`,
                              onConfirm: () =>
                                void send({
                                  kind: "adjust",
                                  room: room.id,
                                  execution: run.id,
                                  action: "stop",
                                  requestId: randomUUID(),
                                  ...(targetRoom ? { targetRoom } : {}),
                                }),
                            })
                          }
                        />
                      </>
                    ) : (
                      <Text className="text-sm text-foreground-muted">
                        {stopping ? gt`Stopping…` : gt`Queued`}
                      </Text>
                    )}
                  </View>
                ))}
              </ChatSheet>
            ) : null}
            {panel === "link" && catalog ? (
              <LinkSheet
                catalog={catalog}
                close={close}
                select={(id, kind) => void link(id, kind)}
                allowed={data.enabled}
                grant={() => {
                  close();
                  props.open({ panel: "people" });
                }}
                disabled={disabled}
              />
            ) : null}
            {panel === "model" ? (
              <ChatModelSheet
                environmentId={environmentId}
                key={modelRoom.id}
                roomId={modelRoom.id}
                history={props.modelHistory}
                config={config}
                catalog={models}
                value={value}
                inherit={manager?.model ?? null}
                close={close}
                busy={disabled || stale}
                commit={(model) => send({ kind: "model", room: modelRoom.id, model })}
              />
            ) : null}
            {panel === "menu" ||
            panel === "plus" ||
            panel === "assistant" ||
            panel === "members" ||
            panel === "mention" ? (
              <MenuSheet
                show={panel}
                panel={setPanel}
                room={room}
                index={index}
                manager={manager}
                members={members}
                assistantModel={
                  panel === "assistant"
                    ? chatModels(gt, config, manager?.model ?? null, null).active
                    : null
                }
                create={() => create()}
                open={props.open}
                hasProgress={hasProgress}
                model={
                  models.active?.shortName ??
                  models.active?.label ??
                  selection?.model ??
                  gt`Default`
                }
                disabled={disabled}
                canManage={props.canManage && !busy}
                mention={mention}
                attach={
                  uploads && !posting && !importing && !adjust
                    ? (source) => void attach(source)
                    : undefined
                }
                filesSupported={!!maxBytes}
              />
            ) : null}

            {plan && detail && seq ? (
              "plan" in detail ? (
                <ProposalSheet
                  key={plan.digest}
                  plan={plan}
                  disabled={locked}
                  approve={data.enabled && props.canApprove}
                  send={send}
                  room={room.id}
                  project={planProject}
                  revise={() => setPanel({ revise: seq })}
                  close={close}
                />
              ) : "diff" in detail ? (
                <DeliverySheet
                  key={plan.digest}
                  report={
                    detail.report !== seq && index.deliveries.get(detail.report) === seq
                      ? index.messages.get(detail.report)
                      : undefined
                  }
                  plan={plan}
                  project={planProject}
                  environmentId={environmentId}
                  close={close}
                  connected={props.connected}
                />
              ) : (
                <ReviseSheet
                  key={plan.digest}
                  disabled={locked || !!plan.approval || !!plan.replacedBy || !!plan.revoked}
                  close={close}
                  send={(feedback) => {
                    void send({
                      kind: "send",
                      room: room.id,
                      to: room.manager,
                      text: feedback.trim(),
                      quote: seq,
                      requestId: randomUUID(),
                      ...(!room.global ? { workspaceVersion: room.workspaceVersion } : {}),
                    }).then((ok) => {
                      if (ok) {
                        close();
                        latest();
                      }
                    });
                  }}
                />
              )
            ) : null}
          </View>
        </KeyboardAvoidingView>
      </ConversationBackdrop.Provider>
    </ChatClock.Provider>
  );
}
