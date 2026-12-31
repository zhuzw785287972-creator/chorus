import { useRoomDrafts } from "./roomDrafts";
import { COLLABORATION_APP_NAME } from "../../branding.logic";
import { roomNotificationFeed } from "../ThreadNotificationCoordinator.logic";
import { useAtomMount, useAtomSet, useAtomValue } from "@effect/atom-react";
import { compileResolvedKeybindingsConfig } from "@t3tools/shared/keybindings";
import * as Schema from "effect/Schema";
import { useStableCallback } from "../../hooks/useStableCallback";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { createContext, use, useEffect, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "@tanstack/react-router";
import { getMessages, useGT, useMessages } from "gt-react";
import {
  AuthAccessWriteScope,
  AuthOrchestrationReadScope,
  AuthOrchestrationOperateScope,
} from "@t3tools/contracts/auth";
import {
  collaborationAccess,
  supervisorId,
  type CollaborationCommand,
  type CollaborationWindow,
  type CollaborationState,
  type Profile,
} from "@t3tools/contracts/collaboration";
import { localizeChatTitles } from "@t3tools/client-runtime/collaboration-chat";
import { atomCommandFailureMessage } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import {
  ArrowRight,
  ChevronsUpDown,
  SquarePen,
  Folder,
  FolderOpen,
  FolderGit,
  GitBranch,
  MessagesSquare,
  Moon,
  Sun,
  UsersRound,
  SlidersHorizontal,
  TerminalSquare,
  CommandIcon,
} from "lucide-react";
import { openCommandPalette } from "../../commandPaletteBus";
import { isElectron } from "../../env";
import { shortcutLabelForCommand } from "../../keybindings";
import { useTheme } from "../../hooks/useTheme";
import { randomUUID } from "../../lib/utils";
import { useProjects } from "../../state/entities";
import { usePrimaryEnvironmentId, useEnvironmentConnected } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { primaryServerKeybindingsAtom, serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { vcsBranchRevalidation, vcsEnvironment } from "../../state/vcs";
import { ProjectFavicon } from "../ProjectFavicon";
import ThreadSidebar from "../Sidebar";
import { T3ConnectSidebarSignIn } from "../clerk/T3ConnectSidebarSignIn";
import { SidebarChromeHeader, SidebarChromeFooter } from "../sidebar/SidebarChrome";
import { SidebarFolderDrop } from "../sidebar/SidebarFolderDrop";
import type { SidebarRouteReveal } from "../sidebar/routeReveal";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { RoomSearch } from "./RoomSearch";
import { SidebarInset, SidebarMenuButton, useSidebarMobile } from "../ui/sidebar";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { workspaceAreaProps } from "../../lib/workspaceFocus";
import chorusIcon from "../../../../../assets/chorus/icon.png";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { toastManager } from "../ui/toast";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { projectEnvironment } from "../../state/projects";
import { AgentModel, useCompanyProviders } from "./AgentModel";
import { resolveDefaultProviderModelSelection } from "../../providerInstances";
import { Avatar, Directory, Modal } from "./Directory";
import type { Selection } from "./WorkSessions";
import s from "./workspace.module.css";
import { RoomList } from "./RoomList";
import { roomView, unusedRoom } from "./roomSections";

type Draft = {
  open?: boolean;
  model?: ModelSelection | null | undefined;
  submitting?: boolean | undefined;
  targetRoom?: string | undefined;
  prepareWorktree?:
    | {
        baseBranch: string;
        startFromOrigin: boolean;
        workspaceVersion: number;
      }
    | undefined;
  requestId?: string | undefined;
  cursor?: number;
  text: string;
  files: readonly File[];
  quote?: Pick<CollaborationState["messages"][number], "seq" | "name" | "body"> | undefined;
  execution?: string | undefined;
  queued?: boolean | undefined;
};

// Keep unsent group messages and employee tabs when native routes replace the chat view.
function useGroupMemoryState(scope: string) {
  const drafts = useRoomDrafts(scope, useCompany());
  const sessions = useState<Record<string, Selection>>({});
  return { drafts, sessions };
}
const Memory = createContext<ReturnType<typeof useGroupMemoryState> | null>(null);
export function GroupMemory({ children }: { children: ReactNode }) {
  const { environmentId, allowed } = useCompany();
  const scope = allowed && environmentId ? String(environmentId) : "";
  return (
    <GroupMemoryScope key={scope} scope={scope}>
      {children}
    </GroupMemoryScope>
  );
}
function GroupMemoryScope({ children, scope }: { children: ReactNode; scope: string }) {
  const state = useGroupMemoryState(scope);
  return <Memory value={state}>{children}</Memory>;
}
export function useGroupMemory() {
  return use(Memory)!;
}
export type { Draft };
type Panel = "members" | "company" | "owner" | "directory" | "project" | "search" | Profile;
export function Branch({
  project,
  room,
}: {
  project: EnvironmentProject;
  room: CollaborationState["rooms"][number];
}) {
  const gt = useGT();
  const cwd = room.worktreePath ?? project.workspaceRoot;
  const environmentId = project.environmentId;
  const { data, error } = useEnvironmentQuery(
    vcsEnvironment.branch({ environmentId, input: { cwd } }),
  );
  useAtomMount(vcsBranchRevalidation({ environmentId, cwd }));
  return (
    <>
      {room.worktreePath ? <FolderGit size={13} /> : <GitBranch size={13} />}
      <SharedTooltipTrigger
        side="right"
        label={cwd}
        render={
          <span className={s.cut + " " + s.fill}>
            {data?.isRepo === false || error
              ? room.worktreePath
                ? gt`Worktree unavailable`
                : gt`Project directory`
              : ((data ? data.refName : room.branch) ?? gt`Current worktree`)}
          </span>
        }
      />
    </>
  );
}

export function ProjectLabel({
  project,
  folded = false,
}: {
  project: EnvironmentProject;
  folded?: boolean;
}) {
  return (
    <>
      <ProjectFavicon
        project={project}
        monogramTitle=""
        fallbackIcon={folded ? Folder : FolderOpen}
        className="size-4 shrink-0"
      />
      <span className={s.cut}>{project.title}</span>
    </>
  );
}

const CollapsedSections = Schema.Array(Schema.String);

type Conversation = { room: string; messageSeq?: number } | undefined;

function useCompanyState(enabled: boolean, conversation: Conversation) {
  const environmentId = usePrimaryEnvironmentId();
  const connected = useEnvironmentConnected(environmentId);
  const gt = useGT();
  const access = useEnvironmentScope(environmentId, AuthAccessWriteScope);
  const read = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const operate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const allowed = enabled && access && read;
  const room = conversation?.room ?? "";
  const navigate = useNavigate();
  const projects = useProjects().filter((p) => p.environmentId === environmentId && !p.isScratch);
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const messages = useMessages();
  const [history, setHistory] = useState<{
    room: string;
    environmentId: typeof environmentId;
    window: CollaborationWindow;
    previous: CollaborationState;
  } | null>(null);
  const page =
    history?.room === room && history.environmentId === environmentId && allowed ? history : null;
  const {
    data: live,
    error,
    refresh,
    dataUpdatedAt,
  } = useEnvironmentQuery(
    allowed && environmentId
      ? serverEnvironment.collaborationLive({
          environmentId,
          input: { room, window: page?.window ?? {} },
        })
      : null,
    messages,
  );
  const snapshot = live ?? page?.previous;
  const data = snapshot ? localizeChatTitles(snapshot, messages) : null;
  const publish = useAtomSet(roomNotificationFeed);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Reuse the authorized sidebar feed, including while navigating native threads.
  useEffect(() => {
    if (!allowed || !environmentId || !connected || error) publish(null);
    else if (live)
      publish({
        environmentId,
        rooms: live.rooms,
        active: live.active,
        room: live.room,
        relays: live.relays ?? [],
      });
  }, [allowed, environmentId, connected, error, live, publish]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Drop pending notifications when the workspace is unmounted.
  useEffect(() => {
    if (environmentId) return () => publish(null);
  }, [publish, environmentId]);
  const needsSetup = allowed && operate && conversation !== undefined && data?.needsSetup;
  const loadingEarlier = !!page && !live && !error;
  const loadEarlier = (seq?: number) => {
    const first = snapshot?.messages[0]?.seq;
    if (
      !first ||
      !snapshot?.hasOlderMessages ||
      loadingEarlier ||
      (seq !== undefined && seq >= first)
    )
      return;
    if (error) {
      refresh();
      return;
    }
    setHistory({
      room,
      environmentId,
      previous: snapshot,
      window: seq === undefined ? { before: first } : { from: seq },
    });
  };
  const command = useAtomCommand(serverEnvironment.collaborationCommand);
  const [panel, setPanel] = useState<Panel | null>(null);
  const draftRef = useRef<Record<string, Draft>>({});
  const draftActionRef = useRef<((open: boolean) => void) | null>(null);
  const currentLink = useRef<{
    room: string;
    seq: number | undefined;
    reveal: (seq: number) => void;
  } | null>(null);
  const creating = useRef(new Set<string>());
  const [globalDraft, setGlobalDraft] = useState(false);
  const [, refreshDrafts] = useState(0);
  const [collapsed, setCollapsed] = useLocalStorage(
    `chorus:collapsed:${environmentId}`,
    [],
    CollapsedSections,
  );
  const [search, setSearch] = useState("");
  const [failure, setPanelFailure] = useState("");
  const setFailure = (message: string) => {
    if (!message || panel || needsSetup) setPanelFailure(message);
    else toastManager.add({ type: "error", title: message });
  };
  const current = data?.rooms.find((r) => r.id === room);
  const project =
    current && !current.global ? projects.find((p) => p.id === current.projectId) : undefined;
  const openScratch = useAtomCommand(projectEnvironment.openScratch, { reportFailure: false });
  const send = async (action: CollaborationCommand) => {
    if (!environmentId || !connected) {
      setFailure(gt`Reconnecting. Nothing has been submitted yet.`);
      return false;
    }
    setFailure("");
    const result = await command({ environmentId, input: action });
    if (result._tag === "Failure") {
      setFailure(atomCommandFailureMessage(result, await getMessages()));
      return false;
    }
    return true;
  };
  const open = (value: Panel | null) => {
    setPanel(value);
    setFailure("");
    setSearch("");
    if (isMobile) setOpenMobile(false);
  };
  const selectRoom = (id: string, messageSeq?: number) => {
    open(null);
    if (!id) {
      draftActionRef.current?.(true);
      setCollapsed((old) => old.filter((key) => key !== "global"));
    }
    // 重选同一链接时路由不会变化，直接让当前时间线再次定位。
    if (messageSeq && currentLink.current?.room === id && currentLink.current.seq === messageSeq)
      return currentLink.current.reveal(messageSeq);
    void navigate({
      to: "/collaboration",
      search: { room: id, ...(messageSeq && { messageSeq }) },
    });
  };
  const createGlobal = async () => {
    if (!connected || !environmentId) {
      setFailure(gt`Reconnecting. Nothing has been submitted yet.`);
      return;
    }
    const result = await openScratch({ environmentId, input: {} });
    if (result._tag === "Failure") {
      setFailure(atomCommandFailureMessage(result, await getMessages()));
      return;
    }
    const id = randomUUID();
    if (
      await send({
        kind: "create",
        room: id,
        projectId: result.value.id,
        global: true,
      })
    ) {
      return id;
    }
  };
  const create = async (projectId: string) => {
    const existing = data?.rooms.find(
      (r) =>
        !r.global &&
        r.projectId === projectId &&
        r.manager === supervisorId &&
        unusedRoom(r, data.active, draftRef.current[r.id]),
    );
    if (creating.current.has(projectId)) return;
    creating.current.add(projectId);
    const openRoom = async () => {
      const id = existing?.id ?? randomUUID();
      if (existing || (await send({ kind: "create", room: id, projectId }))) {
        setCollapsed((old) => old.filter((p) => p !== projectId));
        selectRoom(id);
      }
    };
    return openRoom().finally(() => {
      creating.current.delete(projectId);
    });
  };

  const addProject = () => {
    if (isMobile) setOpenMobile(false);
    openCommandPalette({
      open: "add-project",
      onAddedProject: async (ref) => {
        if (ref.environmentId !== environmentId) return false;
        const existing = data?.rooms.find(
          (r) => r.projectId === ref.projectId && roomView(r) === "live",
        );
        if (existing) selectRoom(existing.id);
        else await create(ref.projectId);
        return true;
      },
    });
  };

  return {
    addProject,
    draftRef,
    draftActionRef,
    setGlobalDraft,
    refreshDrafts,
    currentLink,
    operate,
    environmentId,
    connected,
    dataUpdatedAt,
    loadingEarlier,
    loadEarlier,
    allowed,
    needsSetup,
    room,
    inGroup: conversation !== undefined,
    messageSeq: conversation?.messageSeq,
    globalDraft,
    projects,
    data,
    error,
    refresh,
    current,
    project,
    open,
    panel,
    selectRoom,
    send,
    createGlobal,
    create,
    search,
    setSearch,
    failure,
    setFailure,
    collapsed,
    setCollapsed,
  };
}
const Company = createContext<ReturnType<typeof useCompanyState> | null>(null);
export function useCompany() {
  return use(Company)!;
}

export function useMarkRoomRead(atEnd: boolean) {
  const { send, data, current, room, environmentId, connected, operate } = useCompany();
  const lastSeen = useRef<string | null>(null);
  const markRead = useStableCallback(send);
  const through =
    atEnd &&
    current &&
    !current.deleted &&
    !current.archived &&
    data?.room === room &&
    data.messages.at(-1)?.seq === current.lastSeq
      ? current.lastSeq
      : undefined;
  const unread = current?.unread;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Acknowledge the displayed page to the server only while its window is visible and focused.
  useEffect(() => {
    const key = JSON.stringify([environmentId, room, through]);
    if (lastSeen.current === key) return;
    lastSeen.current = null;
    if (!through || !connected || !operate) return;
    const readVisible = () => {
      if (document.hidden || !document.hasFocus() || lastSeen.current === key) return;
      // 标为未读后，重新进入会话或出现新消息时才清除标记。
      lastSeen.current = key;
      if (unread) {
        void markRead({ kind: "organize", action: "read", rooms: [room], through }).then((ok) => {
          if (!ok && lastSeen.current === key) lastSeen.current = null;
        });
      }
    };
    const frame = requestAnimationFrame(readVisible);
    window.addEventListener("focus", readVisible);
    document.addEventListener("visibilitychange", readVisible);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("focus", readVisible);
      document.removeEventListener("visibilitychange", readVisible);
    };
  }, [environmentId, room, connected, operate, unread, through, markRead]);
}

// Neutral channels leave the center still. Only the rim of the backdrop bends inward.
function lensMap(vertical: boolean) {
  const start = vertical ? "#00ff00" : "#ff0000";
  const center = vertical ? "#008000" : "#800000";
  const axis = vertical ? 'x2="0" y2="1"' : 'x2="1" y2="0"';
  const edge = vertical ? 12 : 3;
  return (
    "data:image/svg+xml," +
    encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" preserveAspectRatio="none">
    <linearGradient id="g" ${axis}>
      <stop stop-color="${start}"/><stop offset="${edge}%" stop-color="${center}"/>
      <stop offset="${100 - edge}%" stop-color="${center}"/><stop offset="1" stop-color="black"/>
    </linearGradient>
    <rect width="100" height="100" fill="url(#g)"/>
  </svg>`)
  );
}

const lens = (
  <svg className="pointer-events-none absolute size-0" aria-hidden="true">
    <defs>
      <filter
        id="chorus-rim"
        colorInterpolationFilters="sRGB"
        x="0"
        y="0"
        width="100%"
        height="100%"
      >
        <feImage href={lensMap(false)} preserveAspectRatio="none" result="horizontal" />
        <feImage href={lensMap(true)} preserveAspectRatio="none" result="vertical" />
        <feBlend in="horizontal" in2="vertical" mode="screen" result="rim" />
        <feDisplacementMap
          in="SourceGraphic"
          in2="rim"
          scale="14"
          xChannelSelector="R"
          yChannelSelector="G"
        />
      </filter>
    </defs>
  </svg>
);

export function CompanyWorkspace({
  children,
  enabled,
  conversation,
}: {
  children: ReactNode;
  enabled: boolean;
  conversation: Conversation;
}) {
  const state = useCompanyState(enabled, conversation);
  return (
    <Company value={state}>
      {lens}
      {state.needsSetup ? (
        <CompanySetup key={state.environmentId} />
      ) : (
        <>
          {children}
          {state.panel && state.panel !== "project" && state.data && <CompanyDialog />}
        </>
      )}
    </Company>
  );
}

function CompanySetup() {
  const gt = useGT();
  const { send, failure, setFailure, connected, data } = useCompany();
  const assistant = data?.profiles.find((p) => p.id === supervisorId);
  const { providers } = useCompanyProviders();
  const [chosen, setModel] = useState<ModelSelection | null>(null);
  // 首次设置优先沿用原生默认值，实例不可用时才预选本机已就绪的提供方。
  const suggested = resolveDefaultProviderModelSelection(
    providers.filter((item) => collaborationAccess(item) && item.models.length),
    assistant?.model,
  );
  const model = chosen ?? (suggested === assistant?.model ? null : suggested);
  const [supervisor, setSupervisor] = useState(gt`Xiaoqi`);
  const [saving, setSaving] = useState(false);
  const name = supervisor.trim();
  const invalid = name === "我" || name.includes("@");
  const disabled = !connected || saving || !name || invalid;
  const title = gt`Welcome to Chorus`;

  return (
    <SidebarInset
      {...workspaceAreaProps("home", 1, title)}
      role="main"
      className="h-dvh min-h-0 overflow-hidden"
    >
      {isElectron && <WorkspacePageHeader electron />}
      <div className="min-h-0 flex-1 overflow-y-auto scrollbar-gutter-both">
        <div className="mx-auto flex min-h-full max-w-md flex-col justify-center px-7 pt-6 pb-16">
          <div className="mb-8 text-center">
            <img alt="" src={chorusIcon} className="mx-auto mb-4 size-24" />
            <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
            <p className="mt-2 text-sm text-muted-foreground">{gt`Give your assistant a name. You can change it anytime.`}</p>
          </div>
          <form
            className="flex flex-col gap-5"
            onSubmit={async (event) => {
              event.preventDefault();
              if (disabled) return;
              setSaving(true);
              if (!(await send({ kind: "setup", supervisor: name, ...(model ? { model } : {}) }))) {
                setSaving(false);
              }
            }}
            onChange={() => setFailure("")}
          >
            <div className="grid gap-2.5">
              <Label htmlFor="setup-supervisor">{gt`Assistant name`}</Label>
              <Input
                id="setup-supervisor"
                autoFocus
                size="lg"
                autoComplete="off"
                required
                value={supervisor}
                disabled={saving}
                maxLength={48}
                placeholder={gt`e.g. Lin Zhou`}
                aria-invalid={invalid}
                aria-describedby={invalid ? "setup-error" : undefined}
                onChange={(event) => setSupervisor(event.target.value)}
              />
            </div>
            {assistant?.model && (
              <div className="grid gap-1.5">
                <span className="text-sm font-medium">{gt`Default Agent and model`}</span>
                <AgentModel
                  value={model}
                  inherit={assistant.model}
                  onChange={setModel}
                  disabled={saving}
                />
              </div>
            )}
            {(invalid || failure || !connected) && (
              <p role="alert" id="setup-error" className="text-sm text-destructive-foreground">
                {invalid
                  ? gt`Choose a different assistant name. Reserved names and @ aren’t allowed.`
                  : failure || gt`Reconnecting. Please wait.`}
              </p>
            )}
            <Button type="submit" size="lg" className="mt-2 w-full" disabled={disabled}>
              {saving ? gt`Saving…` : gt`Enter Chorus`}
              {!saving && <ArrowRight aria-hidden />}
            </Button>
          </form>
        </div>
      </div>
    </SidebarInset>
  );
}

function CompanyDialog() {
  const gt = useGT();
  const { data, panel, send, failure, setFailure, open } = useCompany();
  if (!data || !panel || panel === "project") return null;
  if (panel !== "search")
    return (
      <Directory
        initial={panel}
        close={() => open(null)}
        clear={() => setFailure("")}
        send={send}
        data={data}
        error={failure}
      />
    );
  return (
    <Modal title={gt`Search chats`} close={() => open(null)}>
      <RoomSearch />
    </Modal>
  );
}

export function WorkspaceSidebar({ routeReveal }: { routeReveal: SidebarRouteReveal }) {
  const { data, allowed } = useCompany();
  if (!allowed || !data) return <ThreadSidebar routeReveal={routeReveal} />;
  return <CompanySidebar routeReveal={routeReveal} />;
}

function CompanySidebar({ routeReveal }: { routeReveal: SidebarRouteReveal }) {
  const gt = useGT();
  const { resolvedTheme, setAppearanceMode } = useTheme();
  const state = useCompany();
  const { data, open, inGroup } = state;
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const shortcut = shortcutLabelForCommand(useGroupKeybindings(), "chat.new");
  const [groups, setGroups] = useState(inGroup);
  const [previous, setPrevious] = useState(inGroup);
  if (previous !== inGroup) {
    setPrevious(inGroup);
    setGroups(inGroup);
  }
  if (!data) return null;
  const manager = data.profiles.find((p) => p.id === supervisorId)!;
  const header = (actions?: ReactNode) => (
    <>
      <div className="mx-2 mb-4 flex h-9.5 min-w-0 shrink-0 items-center justify-between">
        <Button
          variant="ghost"
          className="h-full min-w-0"
          onClick={() => open("company")}
          aria-label={gt`Delegation permissions`}
          title={gt`Delegation permissions`}
        >
          <img alt="" src={chorusIcon} className="size-7.25 shrink-0" />
          <span className={s.wordmark}>{COLLABORATION_APP_NAME}</span>
          <ChevronsUpDown className="size-3.5 text-muted-foreground" />
        </Button>
        {actions}
      </div>
      <ToggleGroup
        aria-label={gt`Chat list`}
        className="mx-[var(--sidebar-content-inset)] mb-1 w-auto shrink-0 self-stretch"
        variant="segmented"
        value={[groups ? "groups" : "threads"]}
        onValueChange={([value]) => {
          if (value) setGroups(value === "groups");
        }}
      >
        <Toggle className="h-8 min-w-0 flex-1" value="groups">
          <MessagesSquare />
          {gt`Chats`}
        </Toggle>
        <Toggle className="h-8 min-w-0 flex-1" value="threads">
          <TerminalSquare />
          {gt`Agent sessions`}
        </Toggle>
      </ToggleGroup>
    </>
  );
  return (
    <SidebarFolderDrop>
      <div className={s.sidebar}>
        <SidebarChromeHeader
          isElectron={isElectron}
          brand={<span className="ml-[calc(var(--workspace-titlebar-content-left)-0.875rem)]" />}
          actions={
            <div className="relative z-10 flex shrink-0 gap-1 [-webkit-app-region:no-drag]">
              {(!groups || state.panel === "search") && (
                <Button
                  size="icon-sm"
                  variant="ghost-muted"
                  aria-label={gt`Command palette`}
                  title={gt`Command palette`}
                  onClick={() => {
                    if (isMobile) setOpenMobile(false);
                    openCommandPalette();
                  }}
                >
                  <CommandIcon />
                </Button>
              )}
              <Button
                variant="ghost-muted"
                size="icon-sm"
                aria-label={gt`Start a chat`}
                title={shortcut ? gt`Start a chat (${{ shortcut }})` : gt`Start a chat`}
                onClick={() => state.selectRoom("")}
              >
                <SquarePen />
              </Button>
            </div>
          }
        />
        {groups ? (
          <RoomList
            state={{ ...state, data }}
            header={header}
            search={state.panel !== "search" && <RoomSearch inline />}
            searching={state.panel !== "search" && !!state.search.trim()}
          />
        ) : (
          <>
            {header()}
            <ThreadSidebar contentOnly routeReveal={routeReveal} />
          </>
        )}
        <div className="mx-[var(--sidebar-content-inset)] flex shrink-0 flex-col gap-1 border-t border-sidebar-border pt-3">
          <SidebarMenuButton onClick={() => open("directory")}>
            <UsersRound />
            <span className="text-sidebar-foreground">{gt`Manage Agents`}</span>
          </SidebarMenuButton>
          <SidebarMenuButton onClick={() => open(manager)}>
            <SlidersHorizontal />
            <span className="text-sidebar-foreground">{gt`Assistant settings`}</span>
          </SidebarMenuButton>
          {isElectron && <T3ConnectSidebarSignIn />}
        </div>
        <SidebarChromeFooter
          isElectron={isElectron}
          leading={
            <div className="flex min-w-0 flex-1 items-center gap-1 [-webkit-app-region:no-drag]">
              <SidebarMenuButton
                className="min-w-0 flex-1"
                onClick={() => open("owner")}
                aria-label={gt`Me`}
              >
                <span className="flex w-4 shrink-0 justify-center">
                  <span className="relative inline-flex">
                    <Avatar size={22} />
                    <span
                      className={`absolute right-0 bottom-0 size-2 rounded-full border border-sidebar ${state.connected ? "bg-success-foreground" : "bg-muted-foreground"}`}
                    />
                  </span>
                </span>
                <span className="text-sidebar-foreground">{gt`Me`}</span>
              </SidebarMenuButton>
              <SidebarMenuButton
                size="icon"
                aria-label={
                  resolvedTheme === "dark" ? gt`Switch to light theme` : gt`Switch to dark theme`
                }
                onClick={() => setAppearanceMode(resolvedTheme === "dark" ? "light" : "dark")}
              >
                {resolvedTheme === "dark" ? <Sun /> : <Moon />}
              </SidebarMenuButton>
            </div>
          }
        />
      </div>
    </SidebarFolderDrop>
  );
}

// 群聊保留旧的 ⌥N，T3 的原生和用户绑定优先。
const groupFallback = compileResolvedKeybindingsConfig([
  { key: "alt+n", command: "chat.new", when: "!terminalFocus" },
]);
export function useGroupKeybindings() {
  const bindings = useAtomValue(primaryServerKeybindingsAtom);
  return [...groupFallback, ...bindings];
}
