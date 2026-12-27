import { ActivityLog, WorkActions, UpdateStatus } from "../components/collaboration/Activity";
import { FollowUp, Proposal, pendingPlans } from "../components/collaboration/Proposals";
import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import ChatView from "../components/ChatView";
import { PanelLayoutControls } from "../components/chat/PanelLayoutControls";
import { isElectron } from "../env";
import { resolveShortcutCommand, shortcutLabelForCommand } from "../keybindings";
import { isTerminalFocused } from "../lib/terminalFocus";
import { selectThreadRightPanelState, useRightPanelStore } from "../rightPanelStore";
import { isRightPanelShortcutBlockedByContextMenu } from "../shortcuts/rightPanelShortcuts";
import { isImageAttachment } from "../types";
import { useWorkSessions, WorkSessions } from "../components/collaboration/WorkSessions";
import { MessageId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  type ChatImageAttachment,
  PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
  getProviderAttachmentLimitError,
  isProviderSendTurnSupportedImageMimeType,
} from "@t3tools/contracts/chatAttachment";
import {
  prepareImageForAttachment,
  readFileAsDataUrl,
  isHeicImageFile,
} from "../lib/imageCompression";
import { readResizeImageAttachments } from "../hooks/useResizeImageAttachments";
import { ComposerImageThumbnail } from "../components/chat/ComposerImageThumbnail";
import { GuestMessageAttachments } from "../components/chat/GuestMessageAttachments";
import { useAssetUrls } from "../assets/assetUrls";
import {
  useCompany,
  useGroupMemory,
  ProjectLabel,
  Branch,
  type Draft,
} from "../components/collaboration/Workspace";
import { useSidebar, useSidebarVisibility } from "../components/ui/sidebar";
import { observeResize } from "../lib/observeResize";
import s from "../components/collaboration/workspace.module.css";
import { createFileRoute } from "@tanstack/react-router";
import { atomCommandFailureMessage } from "@t3tools/client-runtime/state/runtime";
import {
  supervisorId,
  localGrokId,
  type Profile,
  type CollaborationState,
} from "@t3tools/contracts/collaboration";
import { useGT, useMessages, getMessages } from "gt-react";
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  PanelRightOpen,
  AtSign,
  ChevronRight,
  Folder,
  FolderPlus,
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
import { useEffect, useRef, useState } from "react";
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
import { MessageCopyButton } from "../components/chat/MessageCopyButton";
import { usePrimaryEnvironmentId } from "../state/environments";
import { formatChatTimestampTooltip, formatDayAwareTimestamp } from "../timestampFormat";
import { Avatar, Modal } from "../components/collaboration/Directory";
import { primaryServerKeybindingsAtom, serverEnvironment } from "../state/server";
import { useAtomCommand } from "../state/use-atom-command";
export const Route = createFileRoute("/_chat/collaboration")({
  validateSearch: (s: Record<string, unknown>) => ({
    room: typeof s.room === "string" ? s.room : "",
  }),
  component: Collaboration,
});
type Line = CollaborationState["messages"][number];
function MessageImages({ images }: { images: readonly ChatImageAttachment[] }) {
  const environmentId = usePrimaryEnvironmentId()!;
  const urls = useAssetUrls(
    environmentId,
    images.map((f) => ({ _tag: "attachment" as const, attachmentId: f.id })),
  );
  const [selected, setSelected] = useState(-1);
  return (
    <>
      <GuestMessageAttachments
        attachments={images}
        imageUrl={(a) => urls[images.findIndex((f) => f.id === a.id)] ?? undefined}
        onOpenImage={(a) => setSelected(images.findIndex((f) => f.id === a.id))}
      />
      {images[selected] && urls[selected] && (
        <Modal wide title={images[selected].name} close={() => setSelected(-1)}>
          <img
            src={urls[selected]}
            alt={images[selected].name}
            className="max-h-[70vh] w-full object-contain"
          />
        </Modal>
      )}
    </>
  );
}
function Collaboration() {
  const { room } = Route.useSearch();
  return <GroupChat key={room} room={room} />;
}
function GroupChat({ room }: { room: string }) {
  const gt = useGT();
  const {
    environmentId,
    connected,
    dataUpdatedAt,
    addProject,
    projects,
    project,
    data,
    current,
    send,
    create,
    error,
    allowed,
    refresh,
    panel,
    open: openPanel,
    setFailure,
  } = useCompany();
  const {
    drafts: [drafts, setDrafts],
    sessions: work,
  } = useGroupMemory();
  const sessions = useWorkSessions(room, work);
  const messages = useMessages();
  const persistImages = useAtomCommand(serverEnvironment.persistChatAttachments);
  const [info, setInfo] = useState(false);
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const managerThread =
    data?.room === room
      ? data.workThreads.findLast((t) => t.person === current?.manager)?.threadId
      : null;
  const panelRef =
    environmentId && managerThread
      ? scopeThreadRef(environmentId, ThreadId.make(managerThread))
      : null;
  const tools = useRightPanelStore((state) =>
    selectThreadRightPanelState(state.byThreadKey, panelRef),
  );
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
  const [menu, setMenu] = useState<"at" | null>(null);
  const { isMobile, setOpenMobile } = useSidebar();
  const visible = useSidebarVisibility();
  const [sending, setSending] = useState(false);
  const [jump, setJump] = useState(false);
  const input = useRef<ComposerPromptEditorHandle>(null);
  const picker = useRef<HTMLInputElement>(null);
  const timeline = useRef<HTMLDivElement>(null);
  const { modelName, agentName, settings } = useCompanyProviders(project?.id ?? null);
  const open = (value: Parameters<typeof openPanel>[0]) => {
    setMenu(null);
    openPanel(value);
  };
  const latest = data?.messages.at(-1)?.seq;
  const active = connected && data?.active.includes(room);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follow incoming messages until the reader scrolls up.
  useEffect(() => {
    const el = timeline.current;
    if (!el || jump || latest === undefined) return;
    const follow = () => {
      el.scrollTop = el.scrollHeight;
    };
    follow();
    return observeResize(el.firstElementChild ? [el, el.firstElementChild] : el, follow);
  }, [latest, jump]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- register workspace shortcuts only while this route is visible.
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (
        e.defaultPrevented ||
        isCommandPaletteOpen() ||
        panel !== null ||
        document.querySelector(
          '[role="dialog"], [data-slot="menu-popup"],[data-slot="popover-popup"]',
        )
      )
        return;
      if (panelRef) {
        const command = resolveShortcutCommand(e, keybindings, {
          context: {
            terminalFocus: isTerminalFocused(),
            terminalOpen: false,
            previewFocus: false,
            previewOpen:
              tools.isOpen &&
              tools.surfaces.some(
                (surface) => surface.id === tools.activeSurfaceId && surface.kind === "preview",
              ),
            rightPanelOpen: tools.isOpen,
            modelPickerOpen: false,
            isWeb: !isElectron,
            isDesktop: isElectron,
          },
        });
        if (
          (command === "rightPanel.toggle" ||
            (command === "rightPanel.toggleMaximized" && tools.isOpen)) &&
          !isRightPanelShortcutBlockedByContextMenu(command)
        ) {
          e.preventDefault();
          e.stopPropagation();
          if (!e.repeat) {
            if (command === "rightPanel.toggle") toggleTools();
            else useRightPanelStore.getState().setMaximized(panelRef, !tools.maximized);
          }
          return;
        }
      }
      if (e.altKey && e.code === "KeyN" && project) {
        e.preventDefault();
        e.stopPropagation();
        void create(project.id);
      }
      if (e.key === "Escape") {
        if (menu) setMenu(null);
        else if (info) setInfo(false);
        else if (isMobile) setOpenMobile(false);
      }
    }
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  });
  if ((connected && !allowed) || !data || data.room !== room)
    return (
      <main className="m-auto flex flex-col items-center gap-4 text-sm">
        {!allowed ? gt`当前连接无权访问项目群聊。` : (error ?? gt`正在连接项目会话…`)}
        {error && <Button variant="outline" size="sm" onClick={refresh}>{gt`重试`}</Button>}
      </main>
    );
  const manager = data.profiles.find((p) => p.id === (current?.manager ?? supervisorId))!;
  const members = current
    ? data.profiles.filter((p) => data.members.some((m) => m.room === room && m.person === p.id))
    : [manager];
  const byName = [...members].sort((a, b) => b.name.length - a.name.length);
  const recipientOf = (text: string) => byName.find((p) => text.startsWith("@" + p.name + " "));
  const responders = new Set(data.responders.filter((r) => r.room === room).map((r) => r.person));
  const sorted = [...members].sort(
    (a, b) => Number(responders.has(b.id)) - Number(responders.has(a.id)),
  );
  const memberHint = (p: Profile) =>
    [p.name, p.role, !connected ? gt`离线` : responders.has(p.id) ? gt`工作中` : gt`待命`].join(
      " · ",
    );
  const workThreads = new Map(data.workThreads.map((t) => [t.threadId, t.person]));
  const pending = pendingPlans(data);
  const jumpTo = (seq: number) => {
    setInfo(false);
    const el = timeline.current?.querySelector<HTMLElement>('[data-message-seq="' + seq + '"]');
    if (!el) return;
    setJump(true);
    el.scrollIntoView({ block: "center" });
    el.animate([{ backgroundColor: "var(--muted)" }, { backgroundColor: "transparent" }], {
      duration: 1600,
    });
  };
  const selected =
    sessions.current && workThreads.has(sessions.current)
      ? sessions.current
      : sessions.ids.find((id) => workThreads.has(id));
  const viewing = !!selected && !sessions.hidden && !tools.isOpen;
  const showWork = (id: string) => {
    closeTools();
    setInfo(false);
    setMenu(null);
    sessions.show(id);
  };
  const running = data.executions.filter((x) => x.state === "running" || x.state === "queued");
  const workLink = (p: Pick<Profile, "name" | "id">, seq?: number) => {
    const record = seq
      ? data.executions.find((run) => run.result === seq && run.person === p.id)
      : (running.find((x) => x.person === p.id) ??
        data.executions.findLast((x) => x.person === p.id && x.threadId));
    // 升级前的发言没有执行记录，对应的是该成员在群里的第一个会话。
    const thread = record
      ? record.threadId
      : seq
        ? data.workThreads.find((t) => t.person === p.id)?.threadId
        : data.workThreads.findLast((t) => t.person === p.id)?.threadId;
    if (!environmentId || !thread || !workThreads.has(thread)) return null;
    return (
      <button
        type="button"
        onClick={() => showWork(thread)}
        aria-label={gt`查看会话 · ${{ name: p.name }}`}
        className="inline-flex min-h-5 shrink-0 items-center gap-0.5 rounded text-xs whitespace-nowrap text-info-foreground hover:underline focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        {gt`查看会话`}
        <PanelRightOpen size={13} aria-hidden />
      </button>
    );
  };
  const draft = drafts[room] ?? { text: "", files: [] };
  const update = (patch: Partial<Draft>) =>
    setDrafts((old) => ({
      ...old,
      [room]: {
        ...(old[room] ?? draft),
        ...(Object.keys(patch).some((k) => k !== "cursor" && k !== "requestId")
          ? { requestId: undefined }
          : {}),
        ...(patch.text !== undefined ? { cursor: patch.text.length } : {}),
        ...patch,
      },
    }));
  const sample = (text: string) => {
    update({ text });
    input.current?.focusAtEnd();
  };
  const targetRun = data.executions.find((x) => x.id === draft.execution);
  const queueOnly = targetRun?.requested.instanceId === localGrokId;
  const supplement = (id: string) => {
    setInfo(false);
    if (sessions.compact) sessions.hide();
    update({ execution: id, queued: false, quote: undefined });
    input.current?.focusAtEnd();
  };
  const quote = data.messages.find((m) => m.seq === draft.quote);
  const addFiles = (files: FileList) => {
    const next = [...draft.files];
    for (const file of files) {
      if (isProviderSendTurnSupportedImageMimeType(file.type) || isHeicImageFile(file))
        next.push(file);
      else if (!next.includes(file.name)) next.push(file.name);
    }
    if (next.length > 12 || next.some((f) => (typeof f === "string" ? f : f.name).length > 255))
      return setFailure(gt`每次最多 12 个文件，文件名不超过 255 字符。`);
    setFailure("");
    update({ files: next });
  };
  const submit = async () => {
    if (!draft.text.trim() || !current || sending || !connected) return;
    const requestId = draft.requestId ?? randomUUID();
    if (!draft.requestId) update({ requestId });
    const text = draft.text.trim();
    if (text.length > 12000) {
      setFailure(gt`消息不能超过 12000 个字符`);
      return;
    }
    if (draft.execution) {
      if (!targetRun || targetRun.state !== "running")
        return setFailure(gt`这一轮已结束，请取消补充后交给主管核对。`);
      if (draft.files.length) return setFailure(gt`请单独发送文字补充，附件仍留在草稿中。`);
      setSending(true);
      try {
        if (
          await send({
            kind: "adjust",
            room,
            execution: draft.execution,
            action: queueOnly || draft.queued ? "queue" : "steer",
            requestId,
            text,
          })
        ) {
          update({ text: "", execution: undefined, queued: undefined, quote: undefined });
          setJump(false);
        }
      } finally {
        setSending(false);
      }
      return;
    }
    const to = recipientOf(text);
    if (text.startsWith("@") && !to) {
      setFailure(gt`请从本群选择成员，并在姓名后留一个空格再输入消息。`);
      return;
    }
    const body = to ? text.slice(to.name.length + 1).trim() : text;
    setSending(true);
    setMenu(null);
    setJump(false);
    try {
      if (!environmentId) return;
      if (
        (!to || to.id === manager.id) &&
        !draft.files.length &&
        /^(?:我)?(?:确认|同意)(?:该|这份|本)?方案[，,、 ]*(?:并)?(?:开始|可以开始|安排)开发[！!。]?$/.test(
          body,
        )
      ) {
        const target = quote
          ? pending.find((p) => p.seq === quote.seq)
          : pending.length === 1
            ? pending[0]
            : undefined;
        if (!target) {
          setInfo(true);
          return setFailure(gt`请在对应方案上确认，或引用唯一的待确认方案。`);
        }
        if (
          await send({ kind: "approve", room, seq: target.seq, digest: target.digest, requestId })
        )
          update({ text: "", files: [], quote: undefined });
        return;
      }
      const files: Array<string | ChatImageAttachment> = draft.files.filter(
        (f) => typeof f === "string",
      );
      const images = draft.files.filter((f) => typeof f !== "string");
      if (images.length) {
        const prepared = [];
        for (const image of images) {
          const result = await prepareImageForAttachment(
            image,
            PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
            { resize: readResizeImageAttachments() },
          );
          if (!result.ok) return setFailure(gt`图片处理失败，请检查图片格式或大小。`);
          const file = result.file;
          prepared.push({
            type: "image" as const,
            name: file.name,
            mimeType: file.type,
            sizeBytes: file.size,
            dataUrl: await readFileAsDataUrl(file),
          });
        }
        const error = getProviderAttachmentLimitError(prepared);
        if (error) return setFailure(error);
        const uploaded = await persistImages({
          environmentId,
          input: {
            threadId: ThreadId.make(room),
            messageId: MessageId.make(requestId),
            attachments: prepared,
          },
        });
        if (uploaded._tag === "Failure")
          return setFailure(atomCommandFailureMessage(uploaded, await getMessages()));
        for (const item of uploaded.value.attachments) {
          if (!isImageAttachment(item)) return setFailure(gt`图片上传失败，请重新选择。`);
          files.push(item);
        }
      }
      if (
        await send({
          kind: "send",
          text: body,
          room,
          to: to?.id ?? manager.id,
          requestId,
          files,
          ...(quote ? { quote: quote.seq } : {}),
        })
      )
        update({ text: "", files: [], quote: undefined });
    } catch {
      setFailure(gt`发送失败，草稿已保留。`);
    } finally {
      setSending(false);
    }
  };
  const time = (at: string) =>
    formatDayAwareTimestamp(at, settings.timestampFormat, undefined, undefined, messages);
  const showProfile = (id: string) => {
    const p = data.profiles.find((x) => x.id === id);
    if (id === "user") open("owner");
    else if (p) open(p);
    else setFailure(gt`该员工已从员工池移除。`);
  };
  const bodyWithMentions = (text: string, jobs: CollaborationState["executions"] = []) => {
    if (!text.includes("@")) return text;
    // 姓名可含空格。派工时的姓名和身份优先，以免历史消息连到后来同名的员工。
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
          {"@" + p.name}
        </button>,
      );
      offset = start + p.name.length;
    }
    return [...chunks, text.slice(offset)];
  };
  const article = (m: Line) => {
    const author = data.profiles.find((p) => p.id === m.author);
    if (m.author === "system") {
      const invited = byName.find((p) => m.body.endsWith(" " + p.name + " 加入群聊"));
      return (
        <div key={m.seq} className={s.row + " " + s.event}>
          {invited ? (
            <>
              <Users size={15} />
              {m.body.slice(0, -(" " + invited.name + " 加入群聊").length)}
              <button className={s.plain + " " + s.invite} onClick={() => open(invited)}>
                {invited.name}
              </button>
              {gt`加入群聊`}
            </>
          ) : (
            m.body
          )}
        </div>
      );
    }
    const plan = data.plans.find((p) => p.seq === m.seq);
    const item = data.updates.find((u) => u.seq === m.seq);
    const jobs = data.executions.filter((x) => x.source === m.seq && x.mode !== "supervisor");
    const ongoing = jobs.filter((x) => x.state === "running" && x.runId);
    const mine = m.author === "user";
    const recipient =
      !mine && m.author !== manager.id
        ? ["@" + manager.name, "@我"].find((tag) => m.body.startsWith(tag + " "))
        : undefined;
    const ref = data.messages.find((line) => line.seq === m.quote);
    return (
      <article className={s.msg + (mine ? " " + s.mine : "")} key={m.seq}>
        <button
          aria-label={gt`查看 ${{ name: m.name }} 的资料`}
          onClick={() => showProfile(m.author)}
        >
          <Avatar person={author} face={!mine && !author ? 7 : undefined} />
        </button>
        <div className={s.body}>
          <div className={s.meta + " " + s.row}>
            <button className={s.plain + " " + s.who} onClick={() => showProfile(m.author)}>
              {m.name}
            </button>
            {m.author === manager.id && <span className={s.role}>{gt`主管`}</span>}
            <time
              className={s.time}
              dateTime={m.at}
              aria-label={formatChatTimestampTooltip(m.at, settings.timestampFormat, messages)}
            >
              {time(m.at)}
            </time>
            {!mine && workLink(author ?? { id: m.author, name: m.name }, m.seq)}
          </div>
          {ref && (
            <div className={s.cite}>
              {ref.name} · {ref.body}
            </div>
          )}
          {mine ? (
            <div
              data-user-message-bubble=""
              className={
                s.text + " relative min-w-0 rounded-2xl bg-message p-3 text-message-foreground"
              }
            >
              {bodyWithMentions(m.body, jobs)}
            </div>
          ) : (
            <div className={s.markdown}>
              {recipient ? (
                <>
                  <div className="mb-1">{bodyWithMentions(recipient)}</div>
                  <ChatMarkdown
                    text={m.body.slice(recipient.length).trimStart()}
                    cwd={project?.workspaceRoot}
                    lineBreaks
                  />
                </>
              ) : jobs.length ||
                members.some((p) => m.body.includes("@" + p.name)) ||
                m.body.includes("@我") ? (
                <div className={s.text}>{bodyWithMentions(m.body, jobs)}</div>
              ) : (
                <ChatMarkdown text={m.body} cwd={project?.workspaceRoot} lineBreaks />
              )}
            </div>
          )}
          {mine && data.inbox.includes(m.seq) && (
            <div className="mt-1 text-xs text-muted-foreground">{gt`已排队`}</div>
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
          {plan && (
            <Proposal
              data={data}
              plan={plan}
              jump={jumpTo}
              revise={() => {
                update({ quote: m.seq, execution: undefined, text: gt`请修改方案，` });
                input.current?.focusAtEnd();
              }}
            />
          )}
          {m.files.some((f) => typeof f !== "string") && (
            <MessageImages images={m.files.filter((f) => typeof f !== "string")} />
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
          <MessageCopyButton text={m.body} label={gt`复制消息`} size="icon-xs" variant="ghost" />
          <Button
            size="icon-sm"
            variant="ghost-muted"
            aria-label={gt`引用回复`}
            onClick={() => {
              update({ quote: m.seq, execution: undefined });
              input.current?.focusAtEnd();
            }}
          >
            <Reply />
          </Button>
        </div>
      </article>
    );
  };
  const person = (p?: Profile, mention = false) => {
    const live = !!p && responders.has(p.id);
    const profile = (
      <button
        key={p?.id ?? "user"}
        className={s.plain + " " + s.person + " min-w-0"}
        onClick={() => {
          if (!mention || !p) {
            open(p ?? "owner");
            return;
          }
          const prefix = recipientOf(draft.text);
          update({
            text:
              "@" +
              p.name +
              " " +
              (prefix ? draft.text.slice(prefix.name.length + 2) : draft.text.replace(/^@/, "")),
          });
          setMenu(null);
          input.current?.focusAtEnd();
        }}
      >
        <Avatar person={p} size={30} hint={p ? memberHint(p) : gt`我 · 公司所有者`} />
        <span className={s.fill + " " + s.cut}>
          {p?.name ?? gt`我`}
          <small className={s.cut}>
            {p
              ? modelName(
                  (p.id !== manager.id ? p.workModel : null) ?? current?.model ?? manager.model!,
                )
              : gt`公司所有者`}
          </small>
        </span>
        {(!p || mention) && <ChevronRight size={14} />}
      </button>
    );
    if (!p || mention) return profile;
    const assignments = running.filter((x) => x.person === p.id && x.parent);
    return (
      <div key={p.id} className="min-w-0">
        <div className="flex items-center gap-2">
          {profile}
          <div className="flex shrink-0 flex-col items-end">
            <span className={s.runlink + (live ? " " + s.live : "")}>
              <i className={s.dot} />
              {!connected ? gt`离线` : live ? gt`工作中` : gt`待命`}
            </span>
            {!assignments.length && workLink(p)}
          </div>
        </div>
        {assignments.map((x) => {
          const parent = data.executions.find((a) => a.id === x.parent);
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
                aria-label={gt`定位派工消息 #${{ seq: x.source }}`}
              >
                {parent.name} #{x.source}
              </button>
              <span aria-hidden className="h-px min-w-3 flex-1 bg-current opacity-60" />
              <ChevronRight size={12} className="-ml-3 shrink-0" aria-hidden />
              {x.threadId ? (
                <button
                  className="max-w-1/2 truncate hover:underline"
                  aria-label={gt`查看会话 · ${{ name: p.name }}`}
                  aria-description={x.files.join(" · ") || p.name}
                  onClick={() => showWork(x.threadId!)}
                >
                  {gt`查看会话`}
                  {assignments.length > 1 ? " · " + (x.files[0] ?? x.instruction) : ""}
                </button>
              ) : (
                <span>{gt`准备中`}</span>
              )}
            </div>
          );
        })}
      </div>
    );
  };
  const toggleInfo = () => {
    closeTools();
    if (viewing) sessions.hide();
    setInfo(viewing || !info);
    if (isMobile) setOpenMobile(false);
  };
  const group = (
    <main
      className={s.collaborationWorkspace}
      style={tools.isOpen && tools.maximized ? { display: "none" } : undefined}
      onClick={(e) => {
        if (menu && !(e.target as Element).closest("[data-composer]")) setMenu(null);
      }}
    >
      <section className={s.main}>
        <header className={s.top + (visible ? "" : " " + s.inset)}>
          <WorkspaceBreadcrumb ariaLabel={gt`项目与会话`} className={s.trail ?? ""}>
            <WorkspaceBreadcrumbItem>
              {project && (
                <button className={s.plain + " " + s.crumb} onClick={() => open("project")}>
                  <ProjectLabel project={project} />
                </button>
              )}
            </WorkspaceBreadcrumbItem>
            <WorkspaceBreadcrumbSeparator />
            <WorkspaceBreadcrumbItem current>
              <WorkspaceBreadcrumbText>{current?.title ?? gt`项目会话`}</WorkspaceBreadcrumbText>
            </WorkspaceBreadcrumbItem>
          </WorkspaceBreadcrumb>
          {current && (
            <div className={s.row + " " + s.topright}>
              {!!pending.length && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => (pending.length === 1 ? jumpTo(pending[0]!.seq) : toggleInfo())}
                >
                  {gt`待确认`} {pending.length}
                </Button>
              )}
              {selected && !viewing && (
                <Button
                  variant="ghost-muted"
                  size="icon-sm"
                  aria-label={gt`展开工作会话`}
                  onClick={() => showWork(selected)}
                >
                  <MessagesSquare />
                </Button>
              )}
              <button
                className={s.plain + " " + s.stackBtn}
                aria-label={gt`群聊成员`}
                onClick={toggleInfo}
              >
                <span className={s.stack}>
                  <Avatar size={26} hint={gt`我 · 公司所有者`} />
                  {members.slice(0, 3).map((p) => (
                    <Avatar key={p.id} person={p} size={26} hint={memberHint(p)} />
                  ))}
                </span>
                {members.length + 1}
              </button>
              {!tools.isOpen && (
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
                  rightPanelUnavailableLabel={gt`主管开始工作后即可使用右侧面板`}
                  onToggleRightPanel={toggleTools}
                />
              )}
            </div>
          )}
        </header>
        <div
          className={s.timeline + " " + s.y}
          ref={timeline}
          key={room}
          onScroll={(e) => {
            const el = e.currentTarget;
            setJump(el.scrollHeight - el.scrollTop - el.clientHeight > 105);
          }}
        >
          {current && data.messages.length ? (
            <div className={s.stream}>
              {data.messages.map((m, i) => {
                const date = new Date(m.at).toLocaleDateString();
                return (
                  <div className={s.entry} data-message-seq={m.seq} key={m.seq}>
                    {(!i || date !== new Date(data.messages[i - 1]!.at).toLocaleDateString()) && (
                      <div className={s.date}>
                        {date === new Date().toLocaleDateString() ? gt`今天` : date}
                      </div>
                    )}
                    {article(m)}
                  </div>
                );
              })}
              {active && (
                <div className={s.job}>
                  <LoaderCircle size={14} className="animate-spin" />
                  {gt`${{
                    name:
                      sorted
                        .filter((p) => responders.has(p.id))
                        .map((p) => p.name)
                        .join("、") || manager.name,
                  }} 正在回复…`}
                </div>
              )}
            </div>
          ) : (
            <div className={s.welcome}>
              <Avatar size={46} person={manager} />
              <h2>{gt`你好，我是${{ name: manager.name }}`}</h2>
              {current ? (
                <>
                  <p className={s.mut}>{gt`今天想聊点什么？`}</p>
                  {[gt`先聊聊，你能帮我做些什么？`, gt`满 100 元免运费，正好 100 元怎么算？`].map(
                    (q, i) => (
                      <button
                        className={s.plain + " " + s.sample}
                        key={q}
                        onClick={() => sample(q)}
                      >
                        {i ? <Lightbulb size={16} /> : <MessageSquare size={16} />}
                        <span>{q}</span>
                        <ArrowRight size={14} />
                      </button>
                    ),
                  )}
                </>
              ) : (
                <>
                  <p className={s.mut}>{gt`选择项目，新建群聊`}</p>
                  {projects.map((p) => (
                    <button
                      className={s.plain + " " + s.sample}
                      key={p.id}
                      onClick={() => void create(p.id)}
                    >
                      <ProjectLabel project={p} />
                      <Plus size={15} />
                    </button>
                  ))}
                  <button className={s.plain + " " + s.sample} onClick={addProject}>
                    <FolderPlus size={16} />
                    {gt`添加项目`}
                  </button>
                </>
              )}
              <InlineButton data-link="" onClick={() => open(manager)}>
                <Pencil size={13} />
                {gt`查看主管 SOUL`}
              </InlineButton>
            </div>
          )}
        </div>
        {active && current && (
          <div className="mb-2 px-2 text-xs text-muted-foreground">
            {gt`切换模型从下一条待处理消息生效，本轮工作和补充要求仍用原配置。`}
          </div>
        )}
        {current && (!connected || error) && (
          <div
            role="status"
            className="mb-2 flex items-center gap-2 px-2 text-xs text-muted-foreground"
          >
            {!connected ? gt`连接已中断，正在重连。草稿已保留。` : error}
            {dataUpdatedAt > 0 && (
              <span>
                {gt`上次同步`} {new Date(dataUpdatedAt).toLocaleTimeString()}
              </span>
            )}
            {connected && <Button size="xs" variant="ghost" onClick={refresh}>{gt`重试`}</Button>}
          </div>
        )}
        {current && (
          <div className={s.composer}>
            {jump && (
              <Button data-jump="" variant="outline" size="sm" onClick={() => setJump(false)}>
                <ArrowDown />
                {gt`最新消息`}
              </Button>
            )}
            <div
              className={s.write}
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
              <ComposerSurface.Shell contextRow>
                <ComposerSurface.Host>
                  <div className={composerMainSurfaceClassName()}>
                    <div className={s.box}>
                      <div className={s.selectedFile}>
                        {draft.execution && (
                          <>
                            <button
                              className={s.plain + " " + s.filetag}
                              aria-label={gt`取消补充`}
                              onClick={() => update({ execution: undefined, queued: undefined })}
                            >
                              <span className={s.cut}>
                                {targetRun?.state === "running"
                                  ? gt`补充给 ${{ name: targetRun.name }}`
                                  : gt`这一轮已结束`}
                              </span>
                              <X size={13} />
                            </button>
                            <Button
                              size="xs"
                              variant="ghost-muted"
                              disabled={queueOnly}
                              aria-pressed={queueOnly || !!draft.queued}
                              onClick={() => update({ queued: !draft.queued })}
                            >
                              {queueOnly
                                ? gt`仅支持原会话排队`
                                : draft.queued
                                  ? gt`原会话排队`
                                  : gt`即时追加`}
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
                            key={typeof f === "string" ? f : f.name + i}
                            onClick={() => update({ files: draft.files.filter((_, j) => i !== j) })}
                          >
                            {typeof f === "string" ? (
                              <Paperclip size={14} />
                            ) : (
                              <ComposerImageThumbnail
                                file={f}
                                alt={f.name}
                                className="size-7 rounded object-cover"
                                fallback={<Paperclip size={14} />}
                              />
                            )}
                            <span className={s.cut}>{typeof f === "string" ? f : f.name}</span>
                            <X size={13} />
                          </button>
                        ))}
                      </div>
                      {draft.files.some((f) => typeof f === "string") && (
                        <small>{gt`非图片附件仅发送文件名，不读取内容。`}</small>
                      )}
                      <ComposerPromptEditor
                        literalText
                        draftKey={room}
                        editorRef={input}
                        ariaLabel={gt`群聊消息`}
                        value={draft.text}
                        cursor={draft.cursor ?? draft.text.length}
                        skills={[]}
                        contextRecords={EMPTY_COMPOSER_CONTEXT_RECORDS}
                        disabled={sending}
                        className="min-h-10 max-h-42"
                        placeholder={
                          targetRun
                            ? gt`补充本轮要求，不会中断原会话…`
                            : active
                              ? gt`消息排队等候处理，补充原工作请点「补充要求」…`
                              : gt`发消息给${{ name: manager.name }}，输入 @ 提及成员…`
                        }
                        onChange={(text, cursor, _expanded, _near, _ids, changed) => {
                          update({ text, cursor });
                          if (changed) setMenu(text === "@" ? "at" : null);
                        }}
                        onCommandKeyDown={(key, event) => {
                          if (key !== "Enter" || event.shiftKey || event.isComposing) return false;
                          void submit();
                          return true;
                        }}
                        onPaste={(e) => {
                          if (e.clipboardData.files.length) {
                            e.preventDefault();
                            addFiles(e.clipboardData.files);
                          }
                        }}
                      />
                      <div className={s.row + " " + s.tools}>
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
                          aria-label={gt`添加图片或文件名`}
                          title={gt`添加图片或文件名`}
                          disabled={sending}
                          onClick={() => picker.current?.click()}
                        >
                          <Paperclip />
                        </Button>
                        <Button
                          variant="ghost-muted"
                          size="icon-sm"
                          aria-label={gt`提及成员`}
                          onClick={() => setMenu(menu === "at" ? null : "at")}
                        >
                          <AtSign />
                        </Button>
                        <div className={s.fill} />
                        <AgentModel
                          value={current.model}
                          inherit={manager.model!}
                          projectId={project?.id ?? null}
                          disabled={sending || !connected}
                          onChange={(model) => void send({ kind: "model", room, model })}
                        />
                        {current.model && (
                          <ResetModel
                            disabled={sending || !connected}
                            reset={() => void send({ kind: "model", room, model: null })}
                          />
                        )}
                        <Button
                          data-send=""
                          size="icon-sm"
                          aria-label={gt`发送`}
                          disabled={!connected || sending || !draft.text.trim()}
                          onClick={() => void submit()}
                        >
                          <ArrowUp />
                        </Button>
                      </div>
                    </div>
                  </div>
                </ComposerSurface.Host>
                {menu === "at" && (
                  <div className={s.menu + " " + s.mentions}>
                    {members.map((p) => person(p, true))}
                  </div>
                )}
                <ComposerSurface.ContextStrip>
                  {project && (
                    <button
                      className={s.plain + " " + s.branch}
                      onClick={() => open("project")}
                      aria-label={project.workspaceRoot}
                    >
                      <Branch project={project} />
                    </button>
                  )}
                  <span className={s.fill} />
                  <span className={s.row + " " + s.demoLabel}>
                    <Monitor size={13} />
                    {agentName(current.model ?? manager.model!)}
                  </span>
                </ComposerSurface.ContextStrip>
              </ComposerSurface.Shell>
            </div>
          </div>
        )}
      </section>
      {current && !tools.isOpen && !viewing && info && (
        <>
          <button className={s.shade} onClick={toggleInfo} aria-label={gt`收起详情`} />
          <aside className={s.right}>
            <div className={s.rhead}>
              <h2 className={s.tab + " " + s.on}>{gt`会话信息`}</h2>
              <span className={s.fill} />
              <Button
                variant="ghost-muted"
                size="icon-sm"
                aria-label={gt`关闭面板`}
                onClick={toggleInfo}
              >
                <X />
              </Button>
            </div>
            <div className={s.panelbody}>
              <div className={s.rblock}>
                <div className={s.spread}>
                  <h3>
                    {gt`群聊成员`} {members.length + 1}
                  </h3>
                  <Button
                    variant="ghost-muted"
                    size="icon-sm"
                    aria-label={gt`管理群成员和资料范围`}
                    title={gt`管理群成员和资料范围`}
                    onClick={() => open("members")}
                  >
                    <Users />
                  </Button>
                </div>
                <div className={s.members}>
                  {sorted.filter((p) => responders.has(p.id)).map((p) => person(p))}
                  {person()}
                  {sorted.filter((p) => !responders.has(p.id)).map((p) => person(p))}
                </div>
              </div>
              <FollowUp data={data} jump={jumpTo} />
              <ActivityLog data={data} jump={jumpTo} open={showWork} onAppend={supplement} />
              <div className={s.rblock}>
                <div className={s.row + " " + s.access}>
                  <ShieldCheck size={15} />
                  <span className={s.fill}>
                    {gt`自主调度`} · {data.enabled ? gt`已授权` : gt`未授权`}
                  </span>
                  <InlineButton data-link="" onClick={() => open("company")}>
                    {data.enabled ? gt`管理授权` : gt`一次性授权`}
                  </InlineButton>
                </div>
              </div>
              {project && (
                <div className={s.rblock}>
                  <button className={s.plain + " " + s.sm} onClick={() => open("project")}>
                    <Folder size={15} />
                    <span className={s.cut}>{project.title}</span>
                    <ChevronRight size={13} />
                  </button>
                </div>
              )}
            </div>
          </aside>
        </>
      )}
      {panel === "project" && project ? (
        <Modal
          title={gt`项目与工作树`}
          close={() => open(null)}
          foot={
            <Button size="sm" onClick={() => void create(project.id)}>
              <Plus />
              {gt`新建会话`}
            </Button>
          }
        >
          <div className={s.row}>
            <ProjectLabel project={project} />
          </div>
          <hr className={s.line} />
          <div className={s.row}>
            <Branch project={project} />
          </div>
          <div className={s.mono}>{project.workspaceRoot}</div>
        </Modal>
      ) : null}
    </main>
  );
  return (
    <div ref={sessions.measure} className="flex h-dvh w-full min-w-0">
      {group}
      {panelRef && tools.isOpen && (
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
          members={[...data.profiles]}
          threads={workThreads}
          executions={data.executions}
          onAppend={supplement}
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
