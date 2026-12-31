import { CHAT_LIST_ANCHOR_OFFSET } from "@t3tools/shared/chatList";
import { useAtomValue } from "@effect/atom-react";
import { useRoomSpeech } from "../components/collaboration/RoomSpeech";
import { HiddenThreadContext } from "../components/chat/backgroundThread";
import { ReadAloudButton } from "../components/chat/ReadAloudButton";
import { ComposerBanner } from "../components/chat/ComposerBanner";
import { ReadAloudBar } from "../components/chat/ReadAloudBar";
import { MessageActions, displayBody } from "../components/collaboration/MessageActions";
import { ActivityLog, WorkActions, UpdateStatus } from "../components/collaboration/Activity";
import {
  ProjectProgress,
  ProgressButton,
  linkedProgress,
} from "../components/collaboration/ProjectProgress";
import {
  DeliveryLink,
  FollowUp,
  Proposal,
  ProposalPanel,
} from "../components/collaboration/Proposals";
import { useHasSoftwareKeyboard, useSoftwareKeyboardOpen } from "../hooks/useSoftwareKeyboardOpen";
import { useStableCallback } from "../hooks/useStableCallback";
import { registerCommands, type CommandHandlers } from "../shortcuts/dispatcher";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import ChatView from "../components/ChatView";
import { AuthFilesystemReadScope } from "@t3tools/contracts/auth";
import { useEnvironmentScope } from "../state/session";
import { useThreadShell } from "../state/entities";
import { FileLinkOpenerContext } from "../components/files/fileLinkOpener";
import {
  openFileLinkFromChat,
  useFilePreviewDialogOpen,
} from "../components/files/FilePreviewDialog";
import { PanelLayoutControls } from "../components/chat/PanelLayoutControls";
import { shortcutLabelForCommand } from "../keybindings";
import { isTerminalFocused } from "../lib/terminalFocus";
import { selectThreadRightPanelState, useRightPanelStore } from "../rightPanelStore";
import { isRightPanelShortcutBlockedByContextMenu } from "../shortcuts/rightPanelShortcuts";
import { isImageAttachment } from "../types";
import chorusIcon from "../../../../assets/chorus/icon.png";
import { RoomOptions } from "../components/collaboration/RoomListActions";
import { useWorkSessions, WorkSessions } from "../components/collaboration/WorkSessions";
import { type EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { useEnvironmentQuery } from "../state/query";
import { serverEnvironment } from "../state/server";
import {
  usePromptSuggestion,
  promptSuggestionToAccept,
} from "../components/chat/usePromptSuggestion";
import { PromptSuggestionHint } from "../components/chat/PromptSuggestionHint";
import type { MessageAttachment } from "@t3tools/contracts/collaboration";
import {
  roomFilePicker,
  validateBriefAttachments,
  withMessageAttachments,
} from "../components/collaboration/messageAttachments";
import { ComposerImageThumbnail } from "../components/chat/ComposerImageThumbnail";
import { ExpandedImageDialog } from "../components/chat/ExpandedImageDialog";
import {
  buildExpandedImagePreview,
  type ExpandedImagePreview,
} from "../components/chat/ExpandedImagePreview";
import { useComposerPasteAsText } from "../components/chat/useComposerPasteAsText";
import { splitTransferredFiles } from "../components/chat/workspaceFileDrop";
import {
  classifyComposerAttachmentFile,
  composerImageDedupKey,
  clipboardHtmlImageContent,
  clipboardImageNotReady,
  shouldHandleComposerAttachmentPaste,
  imagesToAttachBesidePastedText,
} from "../components/chat/composerAttachmentFiles";
import { GuestMessageAttachments } from "../components/chat/GuestMessageAttachments";
import { useAssetUrls } from "../assets/assetUrls";
import {
  useCompany,
  useMarkRoomRead,
  useGroupMemory,
  useGroupKeybindings,
  ProjectLabel,
  Branch,
  type Draft,
} from "../components/collaboration/Workspace";
import {
  RoomTargetPicker,
  projectTargets,
  type TargetChoice,
} from "../components/collaboration/RoomTargetPicker";
import { RoomUsage } from "../components/collaboration/RoomUsage";
import { RoomCheckout } from "../components/collaboration/RoomCheckout";
import { shouldShowComposerContextStrip } from "../components/BranchToolbar.logic";
import type { BranchToolbarBranchSelectorHandle } from "../components/BranchToolbarBranchSelector";
import { useSidebar, useSidebarVisibility } from "../components/ui/sidebar";
import {
  chatSystemNotice,
  parseDeliveryRows,
  resultSummary,
  routedChatMessage,
} from "@t3tools/client-runtime/collaboration-chat";
import { parseMarkdownWithMath } from "@t3tools/shared/markdownMath";
import { indexGroupMessages } from "../components/collaboration/messageIndex";
import { LegendList, type LegendListRef } from "@legendapp/list/react";
import s from "../components/collaboration/workspace.module.css";
import { createFileRoute } from "@tanstack/react-router";
import {
  collaborationQueueOnly,
  collaborationTextOnly,
  supervisorId,
  type Profile,
  type CollaborationState,
} from "@t3tools/contracts/collaboration";
import { useGT, useMessages } from "gt-react";
import { THREAD_STATUS_TEXT } from "@t3tools/client-runtime/state/thread-activity-announcement";
import type { ScreenReaderAnnouncements } from "@t3tools/contracts/settings";
import { useLiveRegion } from "../hooks/useLiveRegion";
import { roomActivity } from "../components/ThreadNotificationCoordinator.logic";
import {
  ArrowDown,
  CornerUpLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpRight,
  AtSign,
  ChevronRight,
  Folder,
  FolderPlus,
  GitBranch,
  Ellipsis,
  LoaderCircle,
  MessageSquare,
  Monitor,
  MessagesSquare,
  Paperclip,
  Pencil,
  Plus,
  Reply,
  ShieldCheck,
  Lightbulb,
  Users,
  X,
} from "lucide-react";
import { use, useEffect, useId, useImperativeHandle, useRef, useState } from "react";
import {
  composerSubmissionIntentForKey,
  isPathSuggestionCurrent,
  type ComposerTrigger,
} from "../composer-logic";
import {
  useRoomComposer,
  roomFollowUp,
  roomRecipients,
  roomReplacement,
  roomTrigger,
} from "../components/collaboration/roomComposer";
import { useTheme } from "../hooks/useTheme";
import {
  ComposerCommandMenu,
  type ComposerCommandItem,
  composerSuggestionOptionId,
} from "../components/chat/ComposerCommandMenu";
import { ComposerCommandMenuLayer } from "../components/chat/ComposerCommandMenuLayer";
import { isCommandPaletteOpen } from "../commandPaletteBus";
import { randomUUID } from "../lib/utils";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
  WorkspaceBreadcrumbText,
} from "../components/WorkspaceBreadcrumb";
import { ComposerSurface, composerMainSurfaceClassName } from "../components/chat/ComposerSurface";
import {
  AgentModel,
  ResetModel,
  useCompanyProviders,
} from "../components/collaboration/AgentModel";
import {
  ComposerPromptEditorTiptap as ComposerPromptEditor,
  type ComposerPromptEditorHandle,
} from "../components/ComposerPromptEditorTiptap";
import { EMPTY_COMPOSER_CONTEXT_RECORDS } from "../components/composerContextPresentation";
import ChatMarkdown from "../components/ChatMarkdown";
import { Button, InlineButton } from "../components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../components/ui/menu";
import { MessageCopyButton } from "../components/chat/MessageCopyButton";
import { usePrimaryEnvironmentId } from "../state/environments";
import { formatChatTimestampTooltip, formatDayAwareTimestamp } from "../timestampFormat";
import { Avatar, Modal } from "../components/collaboration/Directory";
export const Route = createFileRoute("/_chat/collaboration")({
  validateSearch: (s: Record<string, unknown>) => ({
    room: typeof s.room === "string" ? s.room : "",
    ...(typeof s.messageSeq === "number" &&
      Number.isSafeInteger(s.messageSeq) &&
      s.messageSeq > 0 && { messageSeq: s.messageSeq }),
  }),
});
type Line = CollaborationState["messages"][number];

function RoomAnnouncer({
  room,
  active,
  lines,
  level,
}: {
  room: CollaborationState["rooms"][number];
  active: boolean;
  lines: ReadonlyArray<Line>;
  level: ScreenReaderAnnouncements;
}) {
  const { regionRef, announce, clear } = useLiveRegion();
  const m = useMessages();
  const status = roomActivity(room, active);
  const last = useRef<{
    seq: number;
    status: typeof status;
    level: ScreenReaderAnnouncements;
  } | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- 仅播报进入当前群聊之后的新公开消息和状态。
  useEffect(() => {
    const previous = last.current;
    const seq = lines.at(-1)?.seq ?? 0;
    last.current = { seq, status, level };
    if (!previous || previous.level !== level) {
      clear();
      return;
    }
    const parts: string[] = [];
    if (level !== "status" && seq > previous.seq) {
      for (const line of lines) {
        if (line.seq <= previous.seq || line.author === "user" || line.canceled || line.copied)
          continue;
        if (line.author === "system") {
          if (level === "everything") parts.push(chatSystemNotice(line.body, m).text);
        } else parts.push(line.name + " " + line.body);
      }
    }
    if (status && status !== previous.status) parts.push(m(THREAD_STATUS_TEXT[status]));
    if (parts.length) announce(parts.join("\n"));
  }, [status, lines, level, announce, clear, m]);
  return <span ref={regionRef} className="sr-only" aria-live="polite" aria-atomic="true" />;
}

function MessageAttachments({ attachments }: { attachments: readonly MessageAttachment[] }) {
  const images = attachments.filter(isImageAttachment);
  const environmentId = usePrimaryEnvironmentId()!;
  const urls = useAssetUrls(
    environmentId,
    attachments.map((f) => ({
      _tag: "attachment" as const,
      attachmentId: f.id,
      fileName: f.name,
      mimeType: f.mimeType,
      ...(f.type === "file" ? { disposition: "attachment" as const } : {}),
    })),
  );
  const [preview, setPreview] = useState<ExpandedImagePreview | null>(null);
  const byId = new Map(attachments.map((image, index) => [image.id, urls[index]]));
  return (
    <>
      <GuestMessageAttachments
        attachments={attachments}
        {...(attachments.every((f) => byId.get(f.id)) && { fileHref: (f) => byId.get(f.id)! })}
        imageUrl={(a) => byId.get(a.id) ?? undefined}
        onOpenImage={(a) =>
          setPreview(
            buildExpandedImagePreview(
              images.map((image) => ({ ...image, previewUrl: byId.get(image.id) ?? "" })),
              a.id,
            ),
          )
        }
      />
      {preview && <ExpandedImageDialog preview={preview} onClose={() => setPreview(null)} />}
    </>
  );
}
export function Collaboration() {
  const { room, messageSeq, environmentId, error } = useCompany();
  const gt = useGT();
  if (!environmentId) return <main className="m-auto text-sm">{error ?? gt`Connecting…`}</main>;
  return <GroupChat environmentId={environmentId} key={room} room={room} messageSeq={messageSeq} />;
}
function LiveReply({
  environmentId,
  reply,
  person,
  global,
  showWork,
}: {
  environmentId: EnvironmentId;
  reply: ReturnType<typeof indexGroupMessages>["liveReplies"][number];
  person: Profile | undefined;
  global: boolean;
  showWork: (thread: string) => void;
}) {
  const { data: text } = useEnvironmentQuery(
    serverEnvironment.collaborationLiveReply({ environmentId, input: reply.input }),
  );
  const gt = useGT();
  if (!text) return null;
  return (
    <article className={s.msg} aria-busy="true">
      <Avatar person={person} size={global ? 24 : 36} face={!person ? 7 : undefined} />
      <div className={s.body}>
        <div className={s.meta + " " + s.row}>
          <span className={s.who}>{reply.run.name}</span>
          {!global && reply.run.threadId ? (
            <InlineButton
              onClick={() => showWork(reply.run.threadId!)}
            >{gt`View session`}</InlineButton>
          ) : null}
        </div>
        <div className={s.text}>{text}</div>
      </div>
    </article>
  );
}
function GroupChat({
  room,
  messageSeq,
  environmentId,
}: {
  room: string;
  messageSeq: number | undefined;
  environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const company = useCompany();
  const hidden = use(HiddenThreadContext);
  const windowsDrivePaths = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (config) => config?.environment.capabilities.windowsDrivePaths,
  );
  const {
    connected,
    dataUpdatedAt,
    operate,
    loadEarlier,
    loadingEarlier,
    addProject,
    projects,
    project,
    data,
    current,
    send,
    create,
    createGlobal,
    selectRoom,
    currentLink,
    error,
    allowed,
    refresh,
    panel,
    open: openPanel,
    setFailure,
  } = company;
  const {
    drafts: [drafts, setDrafts],
    sessions: work,
  } = useGroupMemory();
  const sessions = useWorkSessions(room + ":" + (current?.workspaceVersion ?? 0), work, data);
  const messages = useMessages();
  const [info, setInfo] = useState<boolean | "progress" | { seq: number; delivery: boolean }>(
    false,
  );
  const keybindings = useGroupKeybindings();
  const isSoftwareKeyboardOpen = useSoftwareKeyboardOpen();
  const hasSoftwareKeyboard = useHasSoftwareKeyboard();
  const global = !room || !!current?.global;
  const managerThread =
    !global && data?.room === room
      ? data.workThreads.findLast((t) => t.current && t.person === current?.manager)?.threadId
      : null;
  const panelRef =
    environmentId && managerThread
      ? scopeThreadRef(environmentId, ThreadId.make(managerThread))
      : null;
  const tools = useRightPanelStore((state) =>
    selectThreadRightPanelState(state.byThreadKey, panelRef),
  );
  const fileDialogOpen = useFilePreviewDialogOpen(panelRef);
  const panelThread = useThreadShell(panelRef);
  const canReadFiles = useEnvironmentScope(environmentId, AuthFilesystemReadScope);
  const closeTools = () => {
    if (panelRef && tools.isOpen) useRightPanelStore.getState().close(panelRef);
  };
  const toggleTools = () => {
    if (!panelRef) return;
    if (tools.isOpen) return closeTools();
    setInfo(false);
    sessions.hide();
    useRightPanelStore.getState().toggleVisibility(panelRef);
  };
  const { resolvedTheme } = useTheme();
  const listId = useId();
  const composerRoot = useRef<HTMLDivElement>(null);
  const consumePasteAsText = useComposerPasteAsText(composerRoot);
  const [composerAnchor, setComposerAnchor] = useState<HTMLDivElement | null>(null);
  const [menu, setMenu] = useState<ComposerTrigger | null>(null);
  const [modelOpen, setModelOpen] = useState(false);
  const [highlighted, setHighlighted] = useState<string | null>(null);
  const { isMobile, setOpenMobile } = useSidebar();
  const visible = useSidebarVisibility();
  const submitting = useRef(false);
  const [switching, setSwitching] = useState(false);
  const [showCheckout, setShowCheckout] = useState(false);
  const branchRef = useRef<BranchToolbarBranchSelectorHandle>(null);
  const contextStrip = useRef<HTMLDivElement>(null);
  const [away, setJump] = useState<boolean>();
  const input = useRef<ComposerPromptEditorHandle>(null);
  const picker = useRef<HTMLInputElement>(null);
  const timeline = useRef<LegendListRef>(null);
  const pendingJump = useRef<number | null>(null);
  const initialJump = useRef<number | undefined>(undefined);
  const [keyExtractor] = useState(() => (m: Line) => String(m.seq));
  const index = data && indexGroupMessages(data);
  const draft = drafts[room] ?? { text: "", files: [] };
  const manager = index?.profiles.get(current?.manager ?? supervisorId);
  const destinationId = global && !draft.execution ? draft.targetRoom : undefined;
  const catalog =
    global && data && manager && !draft.execution
      ? projectTargets(projects, data.rooms, room, manager.id, destinationId)
      : null;
  const targetRoom = catalog?.target?.room;
  const checkoutRoom = global ? targetRoom : current;
  const checkoutProject = global ? catalog?.target?.project : project;
  const workspaceRoot = checkoutRoom?.worktreePath ?? checkoutProject?.workspaceRoot;
  const model = targetRoom ? targetRoom.model : (draft.model ?? current?.model ?? null);
  const { modelName, agentName, settings, instance } = useCompanyProviders(
    checkoutProject?.id ?? null,
  );
  // 全局对话还要选派发目标，待创建的工作树也始终展示，避免发错目录。
  const persistentContext =
    global ||
    !!draft.prepareWorktree ||
    shouldShowComposerContextStrip({
      isDraftHeroState: !current?.lastSeq,
      persistInActiveThreads: settings.persistComposerContextStrip,
      hasActiveProject: !!checkoutProject,
      workspaceModesOffered: !!checkoutRoom,
      showEnvironmentIndicator: true,
    });
  const showContext = persistentContext || showCheckout;
  const [opening, setOpening] = useState<number>();
  if (opening === undefined && current && data?.room === room) {
    setOpening(
      !messageSeq && settings.openThreadsAtLastUserMessage
        ? data.messages.findLastIndex((message) => message.author === "user" && !message.canceled)
        : -1,
    );
  }
  const anchor = opening !== undefined && opening >= 0;
  const jump = away ?? (anchor || !!messageSeq);
  useMarkRoomRead(!hidden && !jump);
  const open = useStableCallback((value: Parameters<typeof openPanel>[0]) => {
    setMenu(null);
    openPanel(value);
  });
  const showWork = useStableCallback((id: string) => {
    closeTools();
    setInfo(false);
    setMenu(null);
    sessions.show(id);
  });
  const update = useStableCallback((patch: Partial<Draft>) =>
    setDrafts((old) => ({
      ...old,
      [room]: {
        ...(old[room] ?? { text: "", files: [] }),
        ...(Object.keys(patch).some(
          (k) => k !== "cursor" && k !== "requestId" && k !== "submitting",
        )
          ? { requestId: undefined }
          : {}),
        ...(patch.text !== undefined ? { cursor: patch.text.length } : {}),
        ...patch,
      },
    })),
  );
  const supplement = useStableCallback((id: string) => {
    setInfo(false);
    if (sessions.compact) sessions.hide();
    update({ execution: id, queued: undefined, quote: undefined });
    input.current?.focusAtEnd();
  });
  const showProfile = useStableCallback((id: string) => {
    const p = index?.profiles.get(id);
    if (id === "user") open("owner");
    else if (p) open(p);
    else setFailure(gt`This Agent has been removed.`);
  });
  const active = connected && data?.active.includes(room);
  const latest = () => {
    pendingJump.current = null;
    setJump(false);
    void timeline.current?.scrollToEnd({ animated: false });
  };
  const syncJump = useStableCallback(() => {
    const viewport = timeline.current?.getScrollableNode();
    if (viewport) setJump(viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight > 105);
  });
  const reveal = useStableCallback((seq: number) => {
    const list = timeline.current;
    const position = index?.positions.get(seq);
    if (!list || position === undefined) return false;
    pendingJump.current = null;
    void list
      .scrollToIndex({
        index: position,
        viewPosition: 0.5,
        viewPositionFallback: "start",
        animated: false,
      })
      .then(() => {
        const viewport = list.getScrollableNode();
        if (!viewport || viewport !== timeline.current?.getScrollableNode()) return;
        syncJump();
        const el = viewport.querySelector<HTMLElement>('[data-message-seq="' + seq + '"]');
        el?.animate([{ backgroundColor: "var(--muted)" }, { backgroundColor: "transparent" }], {
          duration: 1600,
        });
      });
    return true;
  });
  const jumpTo = useStableCallback((seq: number) => {
    setInfo(false);
    if (reveal(seq)) return;
    if (!loadingEarlier) {
      pendingJump.current = seq;
      loadEarlier(seq);
    }
  });
  useImperativeHandle(currentLink, () => ({ room, seq: messageSeq, reveal: jumpTo }), [
    room,
    messageSeq,
    jumpTo,
  ]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- 等待原生列表接收补齐的历史，再定位指定消息。
  useEffect(() => {
    if (!index || loadingEarlier || data?.room !== room || !data.messages.length) return;
    if (initialJump.current !== messageSeq) {
      initialJump.current = messageSeq;
      if (messageSeq) jumpTo(messageSeq);
    } else if (pendingJump.current !== null) reveal(pendingJump.current);
  }, [index, data, room, messageSeq, loadingEarlier, reveal, jumpTo]);
  const shortcutContext = useStableCallback(() => ({
    previewOpen:
      tools.isOpen &&
      tools.surfaces.some(
        (surface) => surface.id === tools.activeSurfaceId && surface.kind === "preview",
      ),
    rightPanelOpen: tools.isOpen,
  }));
  const onShortcut = useStableCallback(
    (command: keyof CommandHandlers | "Escape", event: KeyboardEvent) => {
      if (
        hidden ||
        isCommandPaletteOpen() ||
        panel !== null ||
        document.querySelector(
          '[role="dialog"], [data-slot="menu-popup"], [data-slot="popover-popup"]',
        )
      )
        return false;
      const claim = () => {
        event.preventDefault();
        event.stopPropagation();
        return !event.repeat;
      };
      if (command === "Escape") {
        if (menu) setMenu(null);
        else if (info) setInfo(false);
        else if (isMobile) setOpenMobile(false);
        else return false;
        claim();
        return true;
      }
      if (command === "chat.new") {
        if (!allowed) return false;
        if (claim()) {
          if (global) selectRoom("");
          else if (project) void create(project.id);
        }
        return true;
      }
      if (!current) return false;
      if (command === "composer.workspace" || command === "composer.branch") {
        if (!branchRef.current || isTerminalFocused()) return false;
        if (!claim()) return true;
        setMenu(null);
        if (!showContext) setShowCheckout(true);
        if (command === "composer.branch") branchRef.current.open();
        else
          contextStrip.current
            ?.querySelector<HTMLButtonElement>('[data-composer-shortcut~="composer.workspace"]')
            ?.click();
        return true;
      }
      if (
        !panelRef ||
        (command !== "rightPanel.toggle" &&
          !(command === "rightPanel.toggleMaximized" && tools.isOpen)) ||
        isRightPanelShortcutBlockedByContextMenu(command)
      )
        return false;
      if (claim()) {
        if (command === "rightPanel.toggle") toggleTools();
        else useRightPanelStore.getState().setMaximized(panelRef, !tools.maximized);
      }
      return true;
    },
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- register this route with the native command dispatcher
  useEffect(
    () =>
      registerCommands(
        {
          "chat.new": (e) => onShortcut("chat.new", e),
          "composer.workspace": (e) => onShortcut("composer.workspace", e),
          "composer.branch": (e) => onShortcut("composer.branch", e),
          "rightPanel.toggle": (e) => onShortcut("rightPanel.toggle", e),
          "rightPanel.toggleMaximized": (e) => onShortcut("rightPanel.toggleMaximized", e),
        },
        {
          capture: true,
          context: shortcutContext,
          keybindings: () => keybindings,
          onKeyDown: (e) =>
            e.key === "Escape" && !e.isComposing && e.keyCode !== 229 && onShortcut("Escape", e),
        },
      ),
    [onShortcut, keybindings, shortcutContext],
  );
  const predicted = usePromptSuggestion(
    environmentId,
    allowed && connected && operate && data?.room === room ? index?.suggestionThread : undefined,
  );
  const memberIds = new Set(data?.members.filter((m) => m.room === room).map((m) => m.person));
  const members =
    current && data ? data.profiles.filter((p) => memberIds.has(p.id)) : manager ? [manager] : [];
  const byName = [...members].sort((a, b) => b.name.length - a.name.length);
  const addressed = roomRecipients(draft.text, byName);
  const first = addressed.recipients[0];
  const selection =
    (first && first.id !== manager?.id ? first.model : null) ?? model ?? manager?.model;
  const completion = useRoomComposer({
    trigger: menu,
    environmentId,
    cwd: workspaceRoot ?? null,
    global,
    provider: selection ? instance(selection)?.snapshot : undefined,
    showSkills: settings.showSkillsInSlashMenu,
  });
  const speech = useRoomSpeech({
    environmentId,
    projectId: checkoutProject?.id,
    projectName: checkoutProject?.title,
    owner: `room:${room}:${current?.workspaceVersion ?? 0}`,
    editor: input,
    disabled:
      !allowed ||
      !operate ||
      !connected ||
      !!current?.archived ||
      !!current?.deleted ||
      data?.room !== room ||
      !!draft.submitting ||
      switching,
    menuOpen: !!menu,
    modelPickerOpen: modelOpen,
    text: draft.text,
    commit: (text, cursor) => {
      setMenu(null);
      update({ text, cursor });
    },
  });
  if ((connected && !allowed) || !data || !index || !manager || data.room !== room)
    return (
      <main className="m-auto flex flex-col items-center gap-4 text-sm">
        {!allowed ? gt`This connection doesn’t have access to chats.` : (error ?? gt`Connecting…`)}
        {error && <Button variant="outline" size="sm" onClick={refresh}>{gt`Retry`}</Button>}
      </main>
    );
  if (room && (!current || current.deleted))
    return (
      <main className="m-auto flex flex-col items-center gap-4 text-sm">
        {gt`Chat not found.`}
        <Button
          variant="outline"
          size="sm"
          onClick={() => selectRoom("")}
        >{gt`Back to my assistant`}</Button>
      </main>
    );
  const responders = new Set(data.responders.filter((r) => r.room === room).map((r) => r.person));
  const sorted = [...members].sort(
    (a, b) => Number(responders.has(b.id)) - Number(responders.has(a.id)),
  );
  const memberStatus = (p: Profile) =>
    !connected
      ? gt`Offline`
      : responders.has(p.id)
        ? gt`Working`
        : gt({ context: "Agent status when waiting for work" })`Ready`;
  const assistantRole = gt`Assistant`;
  const memberRole = (p: Profile) => (p.id === manager.id ? assistantRole : p.role);
  const memberHint = (p: Profile) => [p.name, memberRole(p), memberStatus(p)].join(" · ");
  const sending = !!draft.submitting;
  const hint =
    !speech.active &&
    !sending &&
    !menu &&
    !modelOpen &&
    !switching &&
    !draft.execution &&
    !draft.quote &&
    !draft.targetRoom &&
    !draft.prepareWorktree &&
    !draft.files.length &&
    !draft.text.length
      ? predicted.suggestion
      : null;
  const acceptHint = () => {
    const text = promptSuggestionToAccept(hint, input.current?.readSnapshot().value ?? draft.text);
    if (!text) return false;
    update({ text });
    input.current?.focusAt(text.length);
    return true;
  };
  const changeModel = async (next: Profile["model"]) => {
    if (targetRoom) await send({ kind: "model", room: targetRoom.id, model: next });
    else if (!room) update({ model: next });
    else if (await send({ kind: "model", room, model: next })) update({ model: null });
  };
  const memberModel = (p: Profile) =>
    modelName((p.id !== manager.id ? p.model : null) ?? model ?? manager.model!);
  const { threads: workThreads, running } = index;
  const { pending } = index;
  const progress = global && current ? linkedProgress(data, pending, connected && operate) : [];
  const origins = new Map(data.relays?.filter((r) => r.room === room).map((r) => [r.target, r]));
  const starter = global && !data.messages.length && !current?.archived;
  const roomLink = (m: Line) => {
    const relay = index.relays.get(m.seq);
    if (!relay) return null;
    const linkedRoom = data.rooms.find((r) => r.id === relay.room);
    const linkedProject = projects.find((p) => p.id === linkedRoom?.projectId);
    if (!linkedRoom || !linkedProject) return null;
    const title = linkedProject.title + " / " + linkedRoom.title;
    const working = connected && data.active.includes(relay.room);
    if (relay.kind !== "routed") {
      if (relay.plan) return null;
      return (
        <InlineButton
          data-link=""
          className="mt-1"
          title={title}
          onClick={() => selectRoom(relay.room, relay.target)}
        >
          <Folder size={13} />
          {linkedProject.title}
          <ArrowUpRight size={13} />
        </InlineButton>
      );
    }
    const reports = relay.assigned
      ? gt`Reported` + " " + (relay.reported ?? 0) + " / " + relay.assigned
      : undefined;
    return (
      <button
        type="button"
        className={s.relay}
        aria-label={gt`View project chat · ${{ title }}`}
        aria-description={reports}
        onClick={() => selectRoom(relay.room, relay.target)}
      >
        <Folder size={15} className="text-muted-foreground" />
        <span className="max-w-1/3 truncate text-muted-foreground">{linkedProject.title}</span>
        <ChevronRight size={13} className="text-muted-foreground" aria-hidden />
        <strong className="flex-1 truncate">{linkedRoom.title}</strong>
        {(reports || working) && (
          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
            {working ? gt`Working` : reports}
          </span>
        )}
        <ChevronRight size={15} className="text-muted-foreground" aria-hidden />
      </button>
    );
  };
  const selected =
    sessions.current && workThreads.has(sessions.current)
      ? sessions.current
      : sessions.ids.find((id) => workThreads.has(id));
  const viewing = !!selected && !sessions.hidden && !tools.isOpen;
  const workLink = (p: Pick<Profile, "name" | "id">, seq?: number) => {
    const thread = index.workThread(p.id, seq);
    if (!environmentId || !thread || !workThreads.has(thread)) return null;
    return (
      <button
        type="button"
        onClick={() => showWork(thread)}
        aria-label={gt`View session · ${{ name: p.name }}`}
        className="inline-flex min-h-5 shrink-0 items-center gap-0.5 rounded text-xs whitespace-nowrap text-muted-foreground hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        {gt`View session`}
        <ChevronRight size={12} aria-hidden />
      </button>
    );
  };
  const authorization =
    data.permissions.find((p) => p.manager === manager.id)?.enabled ?? data.enabled;
  const invalidTarget = !!destinationId && (!targetRoom || !authorization);
  const newTree = checkoutRoom && !draft.execution ? draft.prepareWorktree : undefined;
  const staleTree = !!newTree && newTree.workspaceVersion !== checkoutRoom?.workspaceVersion;
  const workspaceBusy =
    switching ||
    (targetRoom
      ? data.active.includes(targetRoom.id) ||
        !!data.linkedInboxes?.some((i) => i.room === targetRoom.id) ||
        !!data.linkedExecutions?.some(
          (i) =>
            i.room === targetRoom.id &&
            (i.execution.state === "queued" || i.execution.state === "running"),
        )
      : !!active || running.length > 0 || data.inbox.length > 0);
  const waitingForTree =
    invalidTarget || (!!newTree && (workspaceBusy || !newTree.baseBranch || staleTree));
  const rowContext = {
    data,
    changingWorkspace: switching || !!newTree,
    workspaceRoot,
    timestampFormat: settings.timestampFormat,
    environmentId,
    messages,
  };
  const suggestions: ComposerCommandItem[] = [];
  if (menu?.kind === "path" && !draft.execution) {
    for (const p of members) {
      if (!p.name.toLowerCase().includes(menu.query.toLowerCase())) continue;
      suggestions.push({
        id: p.id,
        type: "member",
        avatar: <Avatar person={p} size={22} />,
        label: p.name,
        description: [memberRole(p), memberStatus(p), memberModel(p)].join(" · "),
      });
    }
  }
  suggestions.push(...completion.items);
  const activeItem = suggestions.find((item) => item.id === highlighted) ?? suggestions[0];
  const selectSuggestion = (item: ComposerCommandItem) => {
    if (!menu || input.current?.readSnapshot().value !== draft.text) return;
    if (
      item.type === "path" &&
      !isPathSuggestionCurrent(item.searchTarget, menu, environmentId, workspaceRoot ?? null)
    )
      return;
    const { text, cursor, expandedCursor } = roomReplacement(draft.text, menu, item, byName);
    const command = item.type === "slash-command" ? item.command : null;
    input.current?.focus();
    input.current?.requestSelectionRange(text, { start: expandedCursor, end: expandedCursor });
    update({ text, cursor });
    setMenu(command === "skills" ? roomTrigger(text, expandedCursor, members) : null);
    setHighlighted(null);
    if (command === "model") setModelOpen(true);
    if (command === "search") open("search");
    if (command === "new") {
      if (project) void create(project.id);
      else selectRoom("");
    }
  };
  const toggleMembers = () => {
    if (menu) return setMenu(null);
    const cursor = input.current?.readSnapshot().expandedCursor ?? draft.text.length;
    const trigger = roomTrigger(draft.text, cursor, members);
    input.current?.focus();
    setHighlighted(null);
    setMenu(
      trigger?.kind === "path"
        ? trigger
        : { kind: "path", rangeStart: cursor, rangeEnd: cursor, query: "" },
    );
  };
  const sample = (text: string) => {
    update({ text });
    input.current?.focusAtEnd();
  };
  const localRun = draft.execution ? index.byId.get(draft.execution) : undefined;
  const targetProject =
    draft.execution && !localRun
      ? progress.find((p) => p.runs.some((r) => r.execution.id === draft.execution))
      : undefined;
  const linkedRun = targetProject?.runs.find((r) => r.execution.id === draft.execution);
  const targetRun = localRun ?? linkedRun?.execution;
  const supplementName = [
    targetProject && projects.find((p) => p.id === targetProject.room.projectId)?.title,
    targetProject?.room.title,
    targetRun?.name,
  ]
    .filter(Boolean)
    .join(" · ");
  const queueOnly =
    linkedRun?.queueOnly ??
    (!!localRun && collaborationQueueOnly(instance(localRun.requested)?.snapshot));
  const queue = roomFollowUp(settings.followUpBehavior, queueOnly, draft.queued) === "queue";
  const quote = draft.quote;
  const briefRecipient = (addressed.recipients.length ? addressed.recipients : [manager]).some(
    (person) => {
      const recipientModel =
        (person.id === manager.id ? null : person.model) ?? model ?? manager.model;
      return recipientModel && collaborationTextOnly(instance(recipientModel)?.snapshot);
    },
  );
  const addFiles = roomFilePicker(
    messages,
    draft.files,
    briefRecipient,
    (files) => update({ files }),
    setFailure,
  );
  const ensureGlobal = async () => {
    if (room) return room;
    const id = await createGlobal();
    if (!id) return;
    // 从空白页提前建会话时，迁移最新草稿和附件，不覆盖其他会话。
    setDrafts((old) => ({
      ...old,
      "": { text: "", files: [] },
      [id]: old[""] ?? { text: "", files: [] },
    }));
    return id;
  };
  const chooseTarget = async (choice: TargetChoice) => {
    if (switching || submitting.current || sending) return false;
    if (choice.kind === "auto" || choice.kind === "use") {
      const next = choice.kind === "auto" ? undefined : choice.id;
      if (next !== draft.targetRoom) update({ targetRoom: next, prepareWorktree: undefined });
      return true;
    }
    let owner: string | undefined;
    setSwitching(true);
    const linkTarget = async () => {
      owner = await ensureGlobal();
      if (!owner) return false;
      const id = choice.kind === "create" ? randomUUID() : choice.id;
      const changed = await send(
        choice.kind === "create"
          ? {
              kind: "create",
              room: id,
              origin: owner,
              projectId: choice.projectId,
              manager: manager.id,
            }
          : { kind: "linkRoom", room: owner, targetRoom: id, link: choice.kind === "link" },
      );
      if (!changed) return false;
      const destination = owner;
      const next = choice.kind === "unlink" ? undefined : id;
      if (choice.kind !== "unlink" || draft.targetRoom === id) {
        setDrafts((old) => ({
          ...old,
          [destination]: {
            ...(old[destination] ?? { text: "", files: [] }),
            targetRoom: next,
            prepareWorktree: undefined,
            requestId: undefined,
          },
        }));
      }
      return true;
    };
    return linkTarget().finally(() => {
      setSwitching(false);
      if (!room && owner && composerRoot.current) selectRoom(owner);
    });
  };
  const deliver = async (action: (destination: string) => Promise<void>) => {
    submitting.current = true;
    update({ submitting: true });
    let destination = room;
    const sendDraft = async () => {
      if (briefRecipient && draft.files.length) {
        const error = await validateBriefAttachments(draft.files, draft.text);
        if (error) return setFailure(error);
      }
      if (!room) {
        const id = await ensureGlobal();
        if (!id) return;
        destination = id;
        if (composerRoot.current) selectRoom(id);
      }
      await action(destination);
    };
    return sendDraft()
      .catch(() => {
        setFailure(gt`Couldn’t send your message. Your draft was saved.`);
      })
      .finally(() => {
        submitting.current = false;
        setDrafts((old) => ({
          ...old,
          [destination]: { ...old[destination]!, submitting: false },
        }));
      });
  };
  const submit = async (alternate = false) => {
    if (
      submitting.current ||
      speech.active ||
      sending ||
      !connected ||
      (!draft.text.trim() && !draft.files.length) ||
      switching ||
      waitingForTree
    )
      return;
    const requestId = draft.requestId ?? randomUUID();
    if (!draft.requestId) update({ requestId });
    const text = draft.text.trim();
    if (text.length > 12000) {
      setFailure(gt`Messages can’t exceed 12,000 characters`);
      return;
    }
    const execution = draft.execution;
    if (execution) {
      if (!targetRun || targetRun.state !== "running" || linkedRun?.stopping)
        return setFailure(
          gt`This turn has ended. Cancel the follow-up and ask the assistant to review it.`,
        );
      if (linkedRun && !targetProject?.canAdjust)
        return setFailure(
          gt`The session or delegation permissions changed. Your instructions couldn’t be added. Your draft was saved.`,
        );
      if (draft.files.length)
        return setFailure(
          gt`Send additional instructions as text only. Attachments will stay in your draft.`,
        );
      return deliver(async () => {
        if (
          await send({
            kind: "adjust",
            room,
            ...(linkedRun ? { targetRoom: linkedRun.room } : {}),
            execution,
            action: roomFollowUp(settings.followUpBehavior, queueOnly, draft.queued, alternate),
            requestId,
            text,
          })
        ) {
          update({ text: "", execution: undefined, queued: undefined, quote: undefined });
          latest();
        }
      });
    }
    const { recipients, body: content } = addressed;
    const to = recipients[0];
    const body = content.trim();
    if (targetRoom && recipients.some((p) => p.id !== manager.id)) {
      return setFailure(
        gt`Send messages for a specific project chat to the assistant. To mention an Agent directly, switch back to automatic project detection.`,
      );
    }
    if (body.startsWith("@")) {
      setFailure(
        gt`Choose a member of this chat. To reference files or folders, select them from the @ menu.`,
      );
      return;
    }
    if (recipients.length > 1 && recipients.some((p) => p.id === manager.id || p.lead)) {
      setFailure(
        gt`Message the assistant and other Agents separately to avoid duplicate assignments.`,
      );
      return;
    }
    if (!body && !draft.files.length) {
      setFailure(gt`Enter a message after the member’s name or attach a file.`);
      return;
    }
    setMenu(null);
    latest();
    return deliver(async (destination) => {
      if (!environmentId) return;
      if (
        (!to || to.id === manager.id) &&
        !draft.files.length &&
        /^(?:我)?(?:确认|同意)(?:该|这份|本)?方案[，,、 ]*(?:并)?(?:开始|可以开始|安排)开发[！!。]?$/.test(
          body,
        )
      ) {
        if (newTree)
          return setFailure(
            gt`This proposal is for the previous workspace. Cancel the new worktree before approving it.`,
          );
        const target = index.approvalTarget(quote?.seq);
        if (target && targetRoom && target.room !== targetRoom.id) {
          return setFailure(
            gt`This proposal isn’t for the selected project chat. Approve it in the original chat.`,
          );
        }
        if (!target) {
          setInfo(progress.length ? "progress" : true);
          return setFailure(
            gt`Approve the proposal directly or reference a single pending proposal.`,
          );
        }
        if (
          await send({ kind: "approve", room, seq: target.seq, digest: target.digest, requestId })
        )
          update({ text: "", files: [], quote: undefined, targetRoom: undefined });
        return;
      }
      if (draft.model && !(await send({ kind: "model", room: destination, model: draft.model })))
        return;
      return withMessageAttachments(environmentId, draft.files, setFailure, async (files) => {
        if (
          await send({
            kind: "send",
            ...(current && !global ? { workspaceVersion: current.workspaceVersion } : {}),
            ...(targetRoom
              ? { targetRoom: targetRoom.id, targetWorkspaceVersion: targetRoom.workspaceVersion }
              : {}),
            ...(newTree
              ? {
                  prepareWorktree: {
                    baseBranch: newTree.baseBranch,
                    startFromOrigin: newTree.startFromOrigin,
                  },
                }
              : {}),
            text: body,
            room: destination,
            to: to?.id ?? manager.id,
            ...(recipients.length > 1 && { recipients: recipients.map((p) => p.id) }),
            requestId,
            files,
            ...(quote ? { quote: quote.seq } : {}),
          })
        )
          setDrafts((old) => ({ ...old, [destination]: { text: "", files: [] } }));
      });
    });
  };
  const replyTo = ({ seq, name, body, author }: Line, text?: string) => {
    update({
      quote: { seq, name: author === "user" ? gt`Me` : name, body },
      execution: undefined,
      ...(text ? { text } : {}),
    });
    input.current?.focusAtEnd();
  };
  const time = (at: string) =>
    formatDayAwareTimestamp(at, settings.timestampFormat, undefined, undefined, messages);
  const bodyWithMentions = (text: string, jobs: CollaborationState["executions"] = []) => {
    if (!text.includes("@")) return text;
    // 姓名可含空格。派工时的姓名和身份优先，以免历史消息连到后来同名的 Agent。
    const people = [
      ...jobs.map((job) => ({ id: job.person, name: job.name })),
      ...members,
      { id: "user", name: "我" },
    ].sort((a, b) => b.name.length - a.name.length);
    const chunks = [];
    let offset = 0;
    for (const hit of text.matchAll(/@/g)) {
      const start = hit.index + 1;
      const p = people.find(({ name }) => {
        const next = text.charAt(start + name.length);
        return text.startsWith(name, start) && (!next || /[\s，。！？、：；,:;.!?]/.test(next));
      });
      if (!p) continue;
      chunks.push(
        text.slice(offset, hit.index),
        <button
          key={hit.index}
          className={s.plain + " " + s.mention}
          onClick={() => showProfile(p.id)}
        >
          {"@" + (p.id === "user" ? gt`Me` : p.name)}
        </button>,
      );
      offset = start + p.name.length;
    }
    return [...chunks, text.slice(offset)];
  };
  const article = (m: Line) => {
    const author = index.profiles.get(m.author);
    if (m.author === "system") {
      const notice = chatSystemNotice(m.body, messages);
      const invited = notice.invited && byName.find((p) => p.name === notice.invited);
      return (
        <div key={m.seq} className={s.row + " " + s.event}>
          {invited ? (
            <>
              <Users size={15} />
              <button className={s.plain + " " + s.invite} onClick={() => open(invited)}>
                {notice.text}
              </button>
            </>
          ) : (
            notice.text
          )}
          {index.relays.has(m.seq) && (
            <>
              {roomLink(m)}
              {!current?.archived && (
                <InlineButton
                  data-link=""
                  onClick={() => replyTo(m)}
                >{gt`Reply with quote`}</InlineButton>
              )}
            </>
          )}
        </div>
      );
    }
    const plan = index.plans.get(m.seq);
    const deliverySeq = index.deliveries.get(m.seq);
    const subject = plan ?? (deliverySeq ? index.plans.get(deliverySeq) : undefined);
    const locked =
      !!current?.archived ||
      !subject ||
      !data.rooms.some((r) => r.id === subject.room && !r.archived && !r.deleted);
    const item = index.updates.get(m.seq);
    const source = index.byResult.get(m.seq);
    const messageRoot = global ? undefined : source?.workspace || workspaceRoot;
    // 旧工作树的消息不能借用当前工作树打开同名文件。
    const fileThread =
      canReadFiles &&
      panelThread &&
      project &&
      panelThread.projectId === project.id &&
      (panelThread.worktreePath ?? project.workspaceRoot) === messageRoot &&
      source?.threadId &&
      index.currentThreads.has(source.threadId) &&
      !m.copied
        ? (panelRef ?? undefined)
        : undefined;
    const jobs = index.jobs.get(m.seq) ?? [];
    const ongoing = jobs.filter((x) => x.state === "running" && x.runId);
    const mine = m.author === "user";
    const origin = origins.get(m.seq);
    const handoff = !mine && index.relays.get(m.seq)?.kind === "routed";
    const body = handoff ? routedChatMessage(m.body, messages) : m.body;
    const recipient =
      !mine && m.author !== manager.id
        ? ["@" + manager.name, "@我"].find((tag) => m.body.startsWith(tag + " "))
        : undefined;
    const report =
      deliverySeq &&
      !locked &&
      !plan &&
      !mine &&
      !recipient &&
      !jobs.length &&
      !m.body.includes("@")
        ? parseDeliveryRows(m.body, parseMarkdownWithMath)
        : undefined;
    const summary = resultSummary(report);
    const ref = m.quote === null ? undefined : index.messages.get(m.quote);
    return (
      <article className={s.msg + (mine ? " " + s.mine : "")} key={m.seq}>
        {!mine && (
          <button
            aria-label={gt`View profile for ${{ name: m.name }}`}
            onClick={() => showProfile(m.author)}
          >
            <Avatar person={author} size={global ? 24 : 36} face={!author ? 7 : undefined} />
          </button>
        )}
        <div className={s.body}>
          {mine && origin && (
            <InlineButton
              data-link=""
              className="mb-2"
              onClick={() => selectRoom(origin.origin, origin.seq)}
            >
              <CornerUpLeft size={13} />
              {gt`From global chat`}
            </InlineButton>
          )}
          {mine ? (
            <span className="sr-only">
              {gt`Me`} · {time(m.at)}
            </span>
          ) : (
            <div className={s.meta + " " + s.row}>
              <button className={s.plain + " " + s.who} onClick={() => showProfile(m.author)}>
                {m.name}
              </button>
              {!global && m.author === manager.id && m.name !== assistantRole && (
                <span className={s.role}>{assistantRole}</span>
              )}
              <time
                className={s.time}
                dateTime={m.at}
                aria-label={formatChatTimestampTooltip(m.at, settings.timestampFormat, messages)}
              >
                {time(m.at)}
              </time>
              {handoff && m.quote !== null && (
                <InlineButton aria-label={gt`View quoted message`} onClick={() => jumpTo(m.quote!)}>
                  <CornerUpLeft size={13} />
                </InlineButton>
              )}
              {!global && workLink(author ?? { id: m.author, name: m.name }, m.seq)}
            </div>
          )}
          {m.quote !== null && !handoff && (
            <button
              className={s.plain + " " + s.cite + " text-left hover:underline"}
              onClick={() => jumpTo(m.quote!)}
            >
              {ref ? (
                <span className="line-clamp-2 whitespace-normal break-words">
                  {ref.author === "user" ? gt`Me` : ref.name} · {ref.body}
                </span>
              ) : (
                <>#{m.quote}</>
              )}
            </button>
          )}
          {mine ? (
            <div
              data-user-message-bubble=""
              className={
                s.text + " relative min-w-0 rounded-2xl bg-message p-3 text-message-foreground"
              }
            >
              {bodyWithMentions(displayBody(m), jobs)}
            </div>
          ) : (
            <div className={s.markdown + (recipient ? " " + s.addressed : "")}>
              <FileLinkOpenerContext value={openFileLinkFromChat}>
                {report && summary ? (
                  <>
                    {report.before && (
                      <ChatMarkdown
                        text={report.before}
                        cwd={messageRoot}
                        threadRef={fileThread}
                        lineBreaks
                      />
                    )}
                    <DeliveryLink
                      summary={summary}
                      show={() => toggleInfo({ seq: deliverySeq!, delivery: true })}
                    />
                    {report.after && (
                      <ChatMarkdown
                        text={report.after}
                        cwd={messageRoot}
                        threadRef={fileThread}
                        lineBreaks
                      />
                    )}
                  </>
                ) : recipient ? (
                  <>
                    <span>{bodyWithMentions(recipient)} </span>
                    <ChatMarkdown
                      text={m.body.slice(recipient.length).trimStart()}
                      cwd={messageRoot}
                      threadRef={fileThread}
                      lineBreaks
                    />
                  </>
                ) : jobs.length ||
                  members.some((p) => m.body.includes("@" + p.name)) ||
                  m.body.includes("@我") ? (
                  <div className={s.text}>{bodyWithMentions(displayBody(m), jobs)}</div>
                ) : (
                  <ChatMarkdown text={body} cwd={messageRoot} threadRef={fileThread} lineBreaks />
                )}
              </FileLinkOpenerContext>
            </div>
          )}
          {m.edits?.length || m.canceled || m.copied ? (
            <div className="mt-1 text-xs text-muted-foreground">
              {[
                m.copied && gt`Branch history`,
                !!m.edits?.length && gt`Edited`,
                m.canceled && gt`Removed from queue`,
              ]
                .filter(Boolean)
                .join(" · ")}
            </div>
          ) : null}
          {mine && index.inbox.has(m.seq) && (
            <div className="mt-1 text-xs text-muted-foreground">{gt`Queued`}</div>
          )}
          {item && <UpdateStatus item={item} />}
          {ongoing.map((x) => (
            <div
              key={x.id}
              className="mt-2 flex flex-wrap items-center gap-1 text-xs text-muted-foreground"
            >
              <span>{x.name}</span>
              {ongoing.some((other) => other !== x && other.person === x.person) && (
                <span className="max-w-48 truncate">{x.files[0] || x.instruction}</span>
              )}
              <WorkActions run={x} onAppend={supplement} />
            </div>
          ))}
          {roomLink(m)}
          {!mine && origin && (
            <InlineButton
              className="mt-2.5"
              data-return=""
              onClick={() => selectRoom(origin.origin, origin.seq)}
            >
              {gt`Back to assistant chat`}
              <ArrowUpRight size={14} />
            </InlineButton>
          )}
          {plan && (
            <Proposal
              plan={plan}
              compact={!global && origin?.kind === "reply"}
              show={() => toggleInfo({ seq: m.seq, delivery: false })}
              locked={locked}
              revise={() => replyTo(m, gt`Please revise the proposal,`)}
            />
          )}
          {deliverySeq && !locked && !summary && (
            <DeliveryLink show={() => toggleInfo({ seq: deliverySeq, delivery: true })} />
          )}
          {m.files.some((f) => typeof f !== "string") && (
            <MessageAttachments attachments={m.files.filter((f) => typeof f !== "string")} />
          )}
          {m.files
            .filter((f) => typeof f === "string")
            .map((f) => (
              <span className={s.filemsg} key={f}>
                <Paperclip size={14} />
                {f}
              </span>
            ))}
        </div>
        <div data-reply="" className="flex items-center gap-0.5 rounded-md bg-background">
          <MessageActions line={m} queued={index.inbox.has(m.seq)} />
          {!mine && displayBody(m).trim() && (
            <ReadAloudButton
              id={`collaboration:${environmentId}:${room}:${m.seq}`}
              text={handoff ? body : displayBody(m)}
              environmentId={environmentId}
              windowsDrivePaths={windowsDrivePaths}
            />
          )}
          <MessageCopyButton
            text={handoff ? body : displayBody(m)}
            label={gt`Copy message`}
            size="icon-xs"
            variant="ghost"
          />
          {!current?.archived && (
            <Button
              size="icon-sm"
              variant="ghost-muted"
              aria-label={gt`Reply with quote`}
              onClick={() => replyTo(m)}
            >
              <Reply />
            </Button>
          )}
        </div>
      </article>
    );
  };
  const person = (p?: Profile) => {
    const live = !!p && responders.has(p.id);
    const profile = (
      <button
        key={p?.id ?? "user"}
        className={s.plain + " " + s.person + " min-w-0"}
        onClick={() => open(p ?? "owner")}
      >
        <Avatar person={p} size={30} hint={p ? memberHint(p) : gt`Me`} />
        <span className={s.fill + " " + s.cut}>
          {p?.name ?? gt`Me`}
          {p && <small className={s.cut}>{memberModel(p)}</small>}
        </span>
        {!p && <ChevronRight size={14} />}
      </button>
    );
    if (!p) return profile;
    const assignments = running.filter((x) => x.person === p.id && x.parent);
    return (
      <div key={p.id} className="min-w-0">
        <div className="flex items-center gap-2">
          {profile}
          <div className="flex shrink-0 flex-col items-end">
            <span className={s.runlink + (live ? " " + s.live : "")}>
              <i className={s.dot} />
              {!connected
                ? gt`Offline`
                : live
                  ? gt`Working`
                  : gt({ context: "Agent status when waiting for work" })`Ready`}
            </span>
            {!assignments.length && workLink(p)}
          </div>
        </div>
        {assignments.map((x) => {
          const parent = x.parent ? index.byId.get(x.parent) : undefined;
          if (!parent) return null;
          return (
            <div
              className="mx-2 mb-1 flex items-center gap-1.5 text-xs text-info-foreground"
              key={x.id}
              data-assignment={x.id}
            >
              <button
                className="min-w-0 truncate hover:underline"
                onClick={() => jumpTo(x.source)}
                aria-label={gt`Go to assignment #${{ seq: x.source }}`}
              >
                {parent.name} #{x.source}
              </button>
              <span aria-hidden className="h-px min-w-3 flex-1 bg-current opacity-60" />
              <ChevronRight size={12} className="-ml-3 shrink-0" aria-hidden />
              {x.threadId ? (
                <button
                  className="max-w-1/2 truncate hover:underline"
                  aria-label={gt`View session · ${{ name: p.name }}`}
                  aria-description={x.files.join(" · ") || p.name}
                  onClick={() => showWork(x.threadId!)}
                >
                  {gt`View session`}
                  {assignments.length > 1 ? " · " + (x.files[0] ?? x.instruction) : ""}
                </button>
              ) : (
                <span>{gt`Preparing`}</span>
              )}
            </div>
          );
        })}
      </div>
    );
  };
  const review = typeof info === "object" ? index.plans.get(info.seq) : undefined;
  const reviewMessage = typeof info === "object" ? index.messages.get(info.seq) : undefined;
  const toggleInfo = (next: Exclude<typeof info, false> = true) => {
    closeTools();
    if (viewing) sessions.hide();
    setInfo(viewing || info !== next ? next : false);
    if (isMobile) setOpenMobile(false);
  };
  const memberButton = (
    <button
      className={s.plain + " " + s.stackBtn}
      aria-label={gt`Group members`}
      onClick={() => toggleInfo()}
    >
      <span className={s.stack}>
        <Avatar size={25} hint={gt`Me`} />
        {members.slice(0, 3).map((p) => (
          <Avatar key={p.id} person={p} size={25} hint={memberHint(p)} />
        ))}
      </span>
      {members.length + 1}
    </button>
  );
  const group = (
    <main
      className={s.collaborationWorkspace}
      style={tools.isOpen && tools.maximized ? { display: "none" } : undefined}
    >
      <section
        className={s.main + (starter ? " " + s.starter : "")}
        data-global={global || undefined}
      >
        <header className={s.top + (visible ? "" : " " + s.inset)}>
          <WorkspaceBreadcrumb
            ariaLabel={global ? gt`Global chats` : gt`Projects and chats`}
            className={s.trail ?? ""}
          >
            {(project || global) && (
              <>
                <WorkspaceBreadcrumbItem>
                  {global ? (
                    <button className={s.plain + " " + s.crumb} onClick={() => open(manager)}>
                      <span className="truncate">{manager.name}</span>
                    </button>
                  ) : (
                    project && (
                      <button className={s.plain + " " + s.crumb} onClick={() => open("project")}>
                        <ProjectLabel project={project} />
                      </button>
                    )
                  )}
                </WorkspaceBreadcrumbItem>
                <WorkspaceBreadcrumbSeparator>
                  <ChevronRight size={14} />
                </WorkspaceBreadcrumbSeparator>
              </>
            )}
            <WorkspaceBreadcrumbItem current>
              <WorkspaceBreadcrumbText>{current?.title ?? gt`New chat`}</WorkspaceBreadcrumbText>
            </WorkspaceBreadcrumbItem>
          </WorkspaceBreadcrumb>
          {global && !current && (
            <div className={s.row + " " + s.topright}>
              {memberButton}
              <Menu>
                <MenuTrigger
                  render={
                    <Button
                      variant="ghost-muted"
                      size="icon-sm"
                      title={gt`Chat actions`}
                      aria-label={gt`Chat actions`}
                    />
                  }
                >
                  <Ellipsis />
                </MenuTrigger>
                <MenuPopup align="end" className="max-w-xs">
                  <MenuItem onClick={() => toggleInfo()}>
                    <Users />
                    {gt`Chat details and usage`}
                  </MenuItem>
                  <MenuSeparator />
                  <div className="px-2 py-1 text-xs text-muted-foreground">{gt`New project chat`}</div>
                  {projects.map((p) => (
                    <MenuItem
                      disabled={sending || !connected}
                      key={p.id}
                      onClick={() => void create(p.id)}
                    >
                      <ProjectLabel project={p} />
                    </MenuItem>
                  ))}
                  {projects.length > 0 && <MenuSeparator />}
                  <MenuItem disabled={sending || !connected} onClick={addProject}>
                    <FolderPlus />
                    {gt`Add project`}
                  </MenuItem>
                </MenuPopup>
              </Menu>
            </div>
          )}
          {current && (
            <div className={s.row + " " + s.topright}>
              {progress.length ? (
                <ProgressButton
                  progress={progress}
                  expanded={info === "progress"}
                  onClick={() => toggleInfo("progress")}
                />
              ) : (
                !!pending.length && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      pending.length === 1 && index.messages.has(pending[0]!.seq)
                        ? toggleInfo({ seq: pending[0]!.seq, delivery: false })
                        : toggleInfo()
                    }
                  >
                    {gt`Pending approval`} {pending.length}
                  </Button>
                )
              )}
              {selected && !viewing && (
                <Button
                  variant="ghost-muted"
                  size="icon-sm"
                  aria-label={gt`Expand work session`}
                  onClick={() => showWork(selected)}
                >
                  <MessagesSquare />
                </Button>
              )}
              {memberButton}
              <RoomOptions state={{ ...company, data }} room={current} />
              {!global && <span className="h-4 w-px bg-border" />}
              {!global && !tools.isOpen && (
                <PanelLayoutControls
                  showTerminalControl={false}
                  showThreadPanelControl={false}
                  terminalAvailable={false}
                  terminalOpen={false}
                  terminalShortcutLabel={null}
                  threadPanelOpen={false}
                  threadPanelPresentation="inline"
                  threadPanelShortcutLabel={null}
                  onToggleThreadPanel={() => undefined}
                  onToggleTerminal={() => undefined}
                  rightPanelAvailable={!!panelRef}
                  rightPanelOpen={false}
                  rightPanelShortcutLabel={shortcutLabelForCommand(
                    keybindings,
                    "rightPanel.toggle",
                  )}
                  rightPanelUnavailableLabel={gt`The side panel will be available once the assistant starts working`}
                  onToggleRightPanel={toggleTools}
                />
              )}
            </div>
          )}
        </header>
        {current && !hidden && connected && data.room === room && (
          <RoomAnnouncer
            key={room}
            room={current}
            active={!!active}
            lines={data.messages}
            level={settings.screenReaderAnnouncements}
          />
        )}
        {current && data.messages.length ? (
          <LegendList<Line>
            ref={timeline}
            data={data.messages}
            keyExtractor={keyExtractor}
            extraData={rowContext}
            className={s.timeline + " " + s.y}
            tabIndex={-1}
            recycleItems={false}
            estimatedItemSize={90}
            {...(anchor
              ? {
                  initialScrollIndex: {
                    index: opening,
                    viewPosition: 0,
                    viewOffset: CHAT_LIST_ANCHOR_OFFSET,
                  },
                }
              : { initialScrollAtEnd: true })}
            onLoad={syncJump}
            maintainVisibleContentPosition
            maintainScrollAtEnd={!jump}
            showsHorizontalScrollIndicator={false}
            onScroll={syncJump}
            onLayout={syncJump}
            ListHeaderComponent={
              data.hasOlderMessages ? (
                <div className="flex justify-center py-3">
                  <Button
                    variant="ghost-muted"
                    size="sm"
                    disabled={loadingEarlier}
                    onClick={() => loadEarlier()}
                  >
                    {loadingEarlier
                      ? gt({ context: "Loading a collaboration chat" })`Loading…`
                      : gt`Load earlier messages`}
                  </Button>
                </div>
              ) : (
                <div className="h-4" />
              )
            }
            renderItem={({ item: m, index: i }) => {
              const date = new Date(m.at).toLocaleDateString();
              return (
                <div className={s.stream + " " + s.entry} data-message-seq={m.seq}>
                  {(!i || date !== new Date(data.messages[i - 1]!.at).toLocaleDateString()) && (
                    <div className={s.date}>
                      {date === new Date().toLocaleDateString() ? (
                        <>
                          {gt`Today`}
                          <time className="ml-3 tabular-nums" dateTime={m.at}>
                            {time(m.at)}
                          </time>
                        </>
                      ) : (
                        date
                      )}
                    </div>
                  )}
                  {article(m)}
                </div>
              );
            }}
            ListFooterComponent={
              active ? (
                <div className={s.stream}>
                  {environmentId &&
                    index.liveReplies.map((reply) => (
                      <LiveReply
                        key={reply.run.id}
                        environmentId={environmentId}
                        reply={reply}
                        person={index.profiles.get(reply.run.person)}
                        global={global}
                        showWork={showWork}
                      />
                    ))}
                  <div className={s.job}>
                    <LoaderCircle size={14} className="animate-spin" />
                    {gt`${{
                      name:
                        sorted
                          .filter((p) => responders.has(p.id))
                          .map((p) => p.name)
                          .join("、") || manager.name,
                    }} is replying…`}
                  </div>
                </div>
              ) : null
            }
          />
        ) : starter ? (
          <div className={s.intro}>
            <img alt="" src={chorusIcon} />
            <h2>{gt`What would you like to talk about?`}</h2>
          </div>
        ) : (
          <div className={s.timeline + " " + s.y}>
            <div className={s.welcome}>
              <Avatar size={46} person={manager} />
              <h2>{gt`Hi, I’m ${{ name: manager.name }}`}</h2>
              <p className={s.mut}>
                {global
                  ? gt`Ask me anything, or tell me which project you need help with. I’ll coordinate the work there and report back here.`
                  : gt`What’s on your mind?`}
              </p>
              {!global &&
                [
                  gt`Let’s chat. What can you help me with?`,
                  gt`Walk me through this project’s directory structure.`,
                ].map((q, i) => (
                  <button className={s.plain + " " + s.sample} key={q} onClick={() => sample(q)}>
                    {i ? <Lightbulb size={16} /> : <MessageSquare size={16} />}
                    <span>{q}</span>
                    <ArrowRight size={14} />
                  </button>
                ))}
              <InlineButton data-link="" onClick={() => open(manager)}>
                <Pencil size={13} />
                {gt`View assistant SOUL`}
              </InlineButton>
            </div>
          </div>
        )}
        {active && current && (
          <div className="mb-2 px-2 text-xs text-muted-foreground">
            {gt`Model changes apply to the next message in the queue. The current turn and any follow-ups will use the original settings.`}
          </div>
        )}
        {(!connected || error) && (
          <div
            role="status"
            className="mb-2 flex items-center gap-2 px-2 text-xs text-muted-foreground"
          >
            {!connected ? gt`Connection lost. Reconnecting… Your draft was saved.` : error}
            {dataUpdatedAt > 0 && (
              <span>
                {gt`Last synced`} {new Date(dataUpdatedAt).toLocaleTimeString()}
              </span>
            )}
            {connected && <Button size="xs" variant="ghost" onClick={refresh}>{gt`Retry`}</Button>}
          </div>
        )}
        <div className={s.composer}>
          <ComposerBanner.Dock>
            <ComposerBanner.Column>
              <ReadAloudBar />
            </ComposerBanner.Column>
          </ComposerBanner.Dock>
          {jump && (
            <Button data-jump="" variant="outline" size="sm" onClick={latest}>
              <ArrowDown />
              {gt`Latest messages`}
            </Button>
          )}
          {current?.archived ? (
            <div className="flex items-center justify-center gap-3 py-4 text-sm text-muted-foreground">
              {gt`Archived · Read-only`}
              <Button
                size="sm"
                variant="outline"
                onClick={() => void send({ kind: "organize", rooms: [room], action: "restore" })}
              >{gt`Restore chat`}</Button>
            </div>
          ) : (
            <div
              className={s.write}
              ref={composerRoot}
              data-composer=""
              onDragOver={(e) => {
                if (e.dataTransfer.types.includes("Files")) e.preventDefault();
              }}
              onDropCapture={(e) => {
                if (e.dataTransfer.files.length) {
                  e.preventDefault();
                  e.stopPropagation();
                  if (!sending) addFiles(e.dataTransfer.files);
                }
              }}
            >
              <ComposerSurface.Shell contextRow={showContext}>
                {invalidTarget && (
                  <p role="alert" className="mb-2 px-2 text-xs text-warning-foreground">
                    {authorization
                      ? gt`The linked project changed. Choose where to send your message again.`
                      : gt`Delegation is off. Manage permissions or switch back to automatic project detection.`}
                  </p>
                )}
                {newTree && (
                  <div
                    className="mb-2 flex items-center gap-2 px-2 text-xs text-muted-foreground"
                    role="status"
                  >
                    <span className="min-w-0 flex-1">
                      {staleTree
                        ? gt`The workspace changed. Select the base branch again.`
                        : !newTree.baseBranch
                          ? gt`Select a base branch for the new worktree.`
                          : targetRoom
                            ? gt`Create a separate worktree for the selected project chat when you send a message.`
                            : gt`Create a worktree just for this group chat when you send a message.`}
                    </span>
                    <Button
                      size="icon-xs"
                      variant="ghost-muted"
                      disabled={sending || switching}
                      aria-label={gt`Cancel new worktree`}
                      onClick={() => update({ prepareWorktree: undefined })}
                    >
                      <X />
                    </Button>
                  </div>
                )}
                <ComposerSurface.Host>
                  <div ref={setComposerAnchor} className={composerMainSurfaceClassName()}>
                    <div className={s.box}>
                      <div className={s.selectedFile}>
                        {draft.execution && (
                          <>
                            <button
                              className={s.plain + " " + s.filetag}
                              aria-label={gt`Cancel follow-up`}
                              onClick={() => update({ execution: undefined, queued: undefined })}
                            >
                              <span className={s.cut}>
                                {targetRun?.state === "running"
                                  ? gt`Add instructions for ${{ name: supplementName }}`
                                  : gt`This turn has ended`}
                              </span>
                              <X size={13} />
                            </button>
                            <Button
                              size="xs"
                              variant="ghost-muted"
                              disabled={queueOnly}
                              aria-pressed={queue}
                              onClick={() => update({ queued: !queue })}
                            >
                              {queueOnly
                                ? gt`This session only supports queued messages`
                                : queue
                                  ? gt`Queue in original session`
                                  : gt`Send immediately`}
                            </Button>
                          </>
                        )}
                        {quote && (
                          <button
                            className={s.plain + " " + s.filetag}
                            onClick={() => update({ quote: undefined })}
                          >
                            <span className={s.cut}>
                              {quote.name} · {quote.body}
                            </span>
                            <X size={13} />
                          </button>
                        )}
                        {draft.files.map((f, i) => (
                          <button
                            className={s.plain + " " + s.filetag}
                            disabled={sending}
                            key={composerImageDedupKey({
                              file: f,
                              name: f.name,
                              sizeBytes: f.size,
                              mimeType: f.type,
                            })}
                            onClick={() => update({ files: draft.files.filter((_, j) => i !== j) })}
                          >
                            {classifyComposerAttachmentFile(f) !== "image" ? (
                              <Paperclip size={14} />
                            ) : (
                              <ComposerImageThumbnail
                                file={f}
                                alt={f.name}
                                className="size-7 rounded object-cover"
                                fallback={<Paperclip size={14} />}
                              />
                            )}
                            <span className={s.cut}>{f.name}</span>
                            <X size={13} />
                          </button>
                        ))}
                      </div>
                      <ComposerPromptEditor
                        isPathQueryActive={() => menu?.kind === "path"}
                        draftKey={room}
                        richTextEnabled={settings.composerRichTextEnabled}
                        editorRef={input}
                        ariaLabel={global ? gt`Global chat message` : gt`Group chat message`}
                        suggestionListId={listId}
                        activeSuggestionId={
                          activeItem ? composerSuggestionOptionId(listId, activeItem.id) : undefined
                        }
                        value={draft.text}
                        cursor={draft.cursor ?? draft.text.length}
                        skills={completion.skills}
                        contextRecords={EMPTY_COMPOSER_CONTEXT_RECORDS}
                        disabled={sending}
                        className={starter ? "min-h-16.25 max-h-42" : "min-h-11.75 max-h-42"}
                        placeholderSuffix={
                          hint ? <PromptSuggestionHint onAccept={acceptHint} /> : undefined
                        }
                        placeholder={
                          hint ??
                          (targetRun
                            ? gt`Add instructions without interrupting this turn…`
                            : active
                              ? gt`Messages will be queued. Select “Add instructions” to update the current assignment…`
                              : global
                                ? gt`Message ${{ name: manager.name }} or type / for commands…`
                                : gt`Type @ for members or files, / for commands, or $ for skills…`)
                        }
                        onChange={(text, cursor, expandedCursor, _near, _ids, changed) => {
                          update({ text, cursor });
                          if (changed || (menu && cursor !== draft.cursor)) {
                            const trigger = roomTrigger(text, expandedCursor, members);
                            if (trigger?.kind === "slash-command" || trigger?.kind === "skill")
                              completion.refresh();
                            setMenu(trigger);
                            setHighlighted(null);
                          }
                        }}
                        onCommandKeyDown={(key, event) => {
                          if (event.isComposing || event.keyCode === 229 || event.shiftKey)
                            return false;
                          if (event.repeat && key === "Enter") return true;
                          if (menu && key === "Escape") {
                            setMenu(null);
                            return true;
                          }
                          if (activeItem && (key === "ArrowUp" || key === "ArrowDown")) {
                            const i = suggestions.indexOf(activeItem);
                            const step = key === "ArrowDown" ? 1 : -1;
                            setHighlighted(
                              suggestions[(i + step + suggestions.length) % suggestions.length]!.id,
                            );
                            return true;
                          }
                          if (menu && (key === "Enter" || key === "Tab")) {
                            if (activeItem) selectSuggestion(activeItem);
                            else if (!completion.loading) setMenu(null);
                            return true;
                          }
                          if (hint && !event.altKey && !event.ctrlKey && !event.metaKey) {
                            if (key === "Escape") {
                              predicted.dismiss();
                              return true;
                            }
                            if (key === "Tab" || key === "ArrowRight") return acceptHint();
                          }
                          if (key !== "Enter") return false;
                          const intent = composerSubmissionIntentForKey({
                            event,
                            keybindings,
                            context: shortcutContext,
                            isSoftwareKeyboardOpen,
                            hasSoftwareKeyboard,
                            isDraftThread: false,
                            isRunning: !!active,
                            sendShortcut: settings.sendShortcut,
                            prompt: draft.text,
                          });
                          if (intent !== "foreground" && !(intent === "alternate" && targetRun))
                            return false;
                          void submit(intent === "alternate");
                          return true;
                        }}
                        onPaste={(e, readClipboard) => {
                          const bypassAutoAttachment = consumePasteAsText();
                          const { files, folders, unreadyImages } = splitTransferredFiles(
                            e.clipboardData,
                          );
                          if (
                            clipboardImageNotReady({
                              types: e.clipboardData.types,
                              files,
                              folders,
                              unreadyImages,
                            })
                          ) {
                            e.preventDefault();
                            return setFailure(
                              gt`The image is still being copied. Try pasting it again in a moment.`,
                            );
                          }
                          const plainText = e.clipboardData.getData("text/plain");
                          const html =
                            files.length && plainText
                              ? clipboardHtmlImageContent(e.clipboardData.getData("text/html"))
                              : "none";
                          const input = { files, plainText, bypassAutoAttachment };
                          if (
                            folders.length ||
                            shouldHandleComposerAttachmentPaste({
                              ...input,
                              htmlIsOnlyImage: html === "only-image",
                            })
                          ) {
                            e.preventDefault();
                            e.stopPropagation();
                            addFiles([...files, ...folders]);
                            return;
                          }
                          readClipboard(bypassAutoAttachment);
                          const images = imagesToAttachBesidePastedText({
                            ...input,
                            htmlHasImageAndText: html === "image-and-text",
                          });
                          if (images.length) addFiles(images);
                        }}
                      />
                      <div
                        className={s.row + " " + s.tools}
                        onPointerDownCapture={(e) => {
                          if (!(e.target as Element).closest("[data-mention-trigger]"))
                            setMenu(null);
                        }}
                        onFocusCapture={(e) => {
                          if (!e.target.closest("[data-mention-trigger]")) setMenu(null);
                        }}
                      >
                        <input
                          hidden
                          ref={picker}
                          type="file"
                          multiple
                          onChange={(e) => {
                            if (e.target.files) addFiles(e.target.files);
                            e.target.value = "";
                          }}
                        />
                        <Button
                          variant="ghost-muted"
                          size="icon-sm"
                          aria-label={gt`Add images or files`}
                          title={gt`Add images or files`}
                          disabled={sending}
                          onClick={() => picker.current?.click()}
                        >
                          <Paperclip />
                        </Button>
                        <Button
                          variant="ghost-muted"
                          size="icon-sm"
                          aria-label={gt`Mention a member`}
                          data-mention-trigger=""
                          aria-expanded={menu?.kind === "path"}
                          aria-controls={menu?.kind === "path" ? listId : undefined}
                          onClick={toggleMembers}
                        >
                          <AtSign />
                        </Button>
                        {!persistentContext && checkoutProject && checkoutRoom && (
                          <Button
                            variant="ghost-muted"
                            size="icon-sm"
                            title={gt`Branches & worktrees`}
                            aria-label={gt`Branches & worktrees`}
                            aria-expanded={showCheckout}
                            onClick={() => setShowCheckout(!showCheckout)}
                          >
                            <GitBranch />
                          </Button>
                        )}
                        <AgentModel
                          picker={{ open: modelOpen, onOpenChange: setModelOpen }}
                          value={model}
                          global={global && !targetRoom}
                          inherit={manager.model!}
                          projectId={checkoutProject?.id ?? null}
                          disabled={sending || !connected || switching || invalidTarget}
                          onChange={(next) => void changeModel(next)}
                        />
                        {model && (
                          <ResetModel
                            disabled={sending || !connected || switching || invalidTarget}
                            reset={() => void changeModel(null)}
                          />
                        )}
                        <div className={s.fill} />
                        {speech.controls}
                        <Button
                          data-send=""
                          size="icon-sm"
                          aria-label={gt`Send`}
                          disabled={
                            !connected ||
                            speech.active ||
                            sending ||
                            switching ||
                            waitingForTree ||
                            (!draft.text.trim() && !draft.files.length)
                          }
                          onClick={() => void submit()}
                        >
                          <ArrowUp />
                        </Button>
                      </div>
                    </div>
                  </div>
                </ComposerSurface.Host>
                {menu && (
                  <ComposerCommandMenuLayer anchor={composerAnchor}>
                    <ComposerCommandMenu
                      listId={listId}
                      composerFormRef={{ current: composerAnchor }}
                      triggerKind={menu.kind === "path" && !workspaceRoot ? "member" : menu.kind}
                      resolvedTheme={resolvedTheme}
                      isLoading={completion.loading}
                      emptyStateText={completion.empty ?? gt`No members found`}
                      items={suggestions}
                      activeItemId={activeItem?.id ?? null}
                      onHighlightedItemChange={setHighlighted}
                      onSelect={selectSuggestion}
                      onDismiss={() => setMenu(null)}
                    />
                  </ComposerCommandMenuLayer>
                )}
                <ComposerSurface.ContextStrip
                  ref={contextStrip}
                  className={showContext ? undefined : "hidden"}
                  onPointerDownCapture={() => setMenu(null)}
                >
                  {catalog && (
                    <RoomTargetPicker
                      catalog={catalog}
                      destination={destinationId}
                      authorized={authorization}
                      disabled={switching || sending || !connected}
                      choose={chooseTarget}
                      grant={() => open("company")}
                      addProject={addProject}
                    />
                  )}
                  {checkoutProject && checkoutRoom && (
                    <div className="flex min-w-0 flex-1 items-center gap-1">
                      <RoomCheckout
                        key={checkoutRoom.id + ":" + checkoutRoom.workspaceVersion}
                        project={checkoutProject}
                        room={checkoutRoom}
                        pending={newTree}
                        disabled={
                          workspaceBusy ||
                          sending ||
                          !connected ||
                          !!draft.execution ||
                          invalidTarget
                        }
                        onPending={(prepareWorktree) => update({ prepareWorktree })}
                        onSwitching={setSwitching}
                        branchRef={branchRef}
                      />
                    </div>
                  )}
                  <span className={s.row + " " + s.demoLabel}>
                    <Monitor size={13} />
                    {agentName(model ?? manager.model!)}
                  </span>
                </ComposerSurface.ContextStrip>
              </ComposerSurface.Shell>
            </div>
          )}
        </div>
      </section>
      {!tools.isOpen && !viewing && info && typeof info !== "object" && (
        <>
          <button
            className={s.shade}
            onClick={() => setInfo(false)}
            aria-label={gt({ context: "Collapse chat details" })`Hide details`}
          />
          <aside className={s.right}>
            <div className={s.rhead}>
              <h2 className={s.tab + " " + s.on}>
                {info === "progress" ? gt`Project progress` : gt`Chat details`}
              </h2>
              <span className={s.fill} />
              <RoomUsage />
              <Button
                variant="ghost-muted"
                size="icon-sm"
                aria-label={gt`Close panel`}
                onClick={() => setInfo(false)}
              >
                <X />
              </Button>
            </div>
            <div className={s.panelbody} key={String(info)}>
              {info === "progress" ? (
                <ProjectProgress progress={progress} jump={jumpTo} onAppend={supplement} />
              ) : (
                <>
                  <div className={s.rblock}>
                    <div className={s.spread}>
                      <h3>
                        {gt`Group members`} {members.length + 1}
                      </h3>
                      {current && (
                        <Button
                          variant="ghost-muted"
                          size="icon-sm"
                          aria-label={
                            global ? gt`Manage chat members` : gt`Manage group members and access`
                          }
                          title={
                            global ? gt`Manage chat members` : gt`Manage group members and access`
                          }
                          onClick={() => open("members")}
                        >
                          <Users />
                        </Button>
                      )}
                    </div>
                    <div className={s.members}>
                      {sorted.filter((p) => responders.has(p.id)).map((p) => person(p))}
                      {person()}
                      {sorted.filter((p) => !responders.has(p.id)).map((p) => person(p))}
                    </div>
                  </div>
                  <FollowUp
                    data={data}
                    sources={index.messages}
                    jump={jumpTo}
                    pending={progress.length ? [] : pending}
                  />
                  <ActivityLog data={data} jump={jumpTo} open={showWork} onAppend={supplement} />
                  <div className={s.rblock}>
                    <div className={s.row + " " + s.access}>
                      <ShieldCheck size={15} />
                      <span className={s.fill}>
                        {gt`Autonomous delegation`} ·{" "}
                        {data.enabled ? gt`Authorized` : gt`Not authorized`}
                      </span>
                      <InlineButton data-link="" onClick={() => open("company")}>
                        {data.enabled ? gt`Manage permissions` : gt`Authorize delegation`}
                      </InlineButton>
                    </div>
                  </div>
                  {!global && project && (
                    <div className={s.rblock}>
                      <button className={s.plain + " " + s.sm} onClick={() => open("project")}>
                        <Folder size={15} />
                        <span className={s.cut}>{project.title}</span>
                        <ChevronRight size={13} />
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          </aside>
        </>
      )}
      {panel === "project" && checkoutProject && checkoutRoom ? (
        <Modal
          title={gt`Project & worktree`}
          close={() => open(null)}
          foot={
            !global && (
              <Button size="sm" onClick={() => void create(checkoutProject.id)}>
                <Plus />
                {gt`New thread`}
              </Button>
            )
          }
        >
          <div className={s.row}>
            <ProjectLabel project={checkoutProject} />
          </div>
          <hr className={s.line} />
          <div className={s.row}>
            <Branch project={checkoutProject} room={checkoutRoom} />
          </div>
          <div className={s.mono}>{workspaceRoot}</div>
        </Modal>
      ) : null}
    </main>
  );
  return (
    <div ref={sessions.measure} className="flex h-dvh w-full min-w-0" inert={hidden}>
      {group}
      {typeof info === "object" &&
        review &&
        (reviewMessage || info.delivery) &&
        !viewing &&
        !tools.isOpen && (
          <ProposalPanel
            key={review.digest}
            plan={review}
            data={data}
            sources={index.messages}
            compact={sessions.compact}
            close={() => setInfo(false)}
            delivery={info.delivery}
            changingWorkspace={switching || !!newTree}
            jump={jumpTo}
            revise={() => {
              setInfo(false);
              if (reviewMessage) replyTo(reviewMessage, gt`Please revise the proposal,`);
            }}
          />
        )}
      {panelRef && (tools.isOpen || fileDialogOpen) && (
        <ChatView
          key={panelRef.threadId}
          environmentId={panelRef.environmentId}
          threadId={panelRef.threadId}
          routeKind="server"
          panelOnly
        />
      )}
      {current && viewing && selected && environmentId && (
        <WorkSessions
          key={room}
          sessions={sessions}
          group={index}
          onAppend={supplement}
          onSent={latest}
          jump={jumpTo}
          environmentId={environmentId}
          responders={
            new Set(
              data.executions.flatMap((x) =>
                x.state === "running" && x.threadId ? [x.threadId] : [],
              ),
            )
          }
          active={selected}
        />
      )}
    </div>
  );
}
