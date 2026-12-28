import { useRoomDrafts } from "./roomDrafts";
import { COLLABORATION_APP_NAME } from "../../branding.logic";
import { useAtomMount, useAtomValue } from "@effect/atom-react";
import { compileResolvedKeybindingsConfig } from "@t3tools/shared/keybindings";
import * as Schema from "effect/Schema";
import { useStableCallback } from "../../hooks/useStableCallback";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import {
  createContext,
  use,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useLocation, useNavigate } from "@tanstack/react-router";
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
import { atomCommandFailureMessage } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import {
  ArrowRight,
  Bot,
  ShieldCheck,
  FolderGit,
  GitBranch,
  MessagesSquare,
  Moon,
  Sun,
  Users,
  TerminalSquare,
  CommandIcon,
} from "lucide-react";
import { openCommandPalette } from "../../commandPaletteBus";
import { isElectron } from "../../env";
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
import { SidebarChromeHeader, SidebarChromeFooter } from "../sidebar/SidebarChrome";
import { SidebarFolderDrop } from "../sidebar/SidebarFolderDrop";
import type { SidebarRouteReveal } from "../sidebar/routeReveal";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { RoomSearch } from "./RoomSearch";
import { SidebarInset, useSidebarMobile } from "../ui/sidebar";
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
  const drafts = useRoomDrafts(scope);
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
  const { draftRef } = useCompany();
  const [drafts] = state.drafts;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keep the sidebar command registry in sync without repainting it on every keystroke.
  useLayoutEffect(() => {
    draftRef.current = drafts;
  }, [draftRef, drafts]);
  return <Memory value={state}>{children}</Memory>;
}
export function useGroupMemory() {
  return use(Memory)!;
}
export type { Draft };
type Panel =
  | "members"
  | "chooseManager"
  | "company"
  | "owner"
  | "directory"
  | "project"
  | "search"
  | Profile;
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
                ? gt`工作树不可用`
                : gt`项目目录`
              : ((data ? data.refName : room.branch) ?? gt`当前工作树`)}
          </span>
        }
      />
    </>
  );
}

export function ProjectLabel({ project }: { project: EnvironmentProject }) {
  return (
    <>
      <ProjectFavicon project={project} className="size-4 shrink-0" />
      <span className={s.cut}>{project.title}</span>
    </>
  );
}

const CollapsedSections = Schema.Array(Schema.String);

function useCompanyState(enabled: boolean) {
  const environmentId = usePrimaryEnvironmentId();
  const connected = useEnvironmentConnected(environmentId);
  const gt = useGT();
  const access = useEnvironmentScope(environmentId, AuthAccessWriteScope);
  const read = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const operate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const allowed = enabled && access && read;
  const routeRoom = useLocation({
    select: ({ pathname, search }) => (pathname === "/collaboration" ? (search.room ?? "") : null),
  });
  const room = routeRoom ?? "";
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
  const data = live ?? page?.previous ?? null;
  const needsSetup = allowed && operate && routeRoom !== null && data?.needsSetup;
  const loadingEarlier = !!page && !live && !error;
  const loadEarlier = (seq?: number) => {
    const first = data?.messages[0]?.seq;
    if (!first || !data?.hasOlderMessages || loadingEarlier || (seq !== undefined && seq >= first))
      return;
    if (error) {
      refresh();
      return;
    }
    setHistory({
      room,
      environmentId,
      previous: data,
      window: seq === undefined ? { before: first } : { from: seq },
    });
  };
  const command = useAtomCommand(serverEnvironment.collaborationCommand);
  const [newProject, setNewProject] = useState("");
  const [panel, setPanel] = useState<Panel | null>(null);
  const draftRef = useRef<Record<string, Draft>>({});
  const currentLink = useRef<{
    room: string;
    seq: number | undefined;
    reveal: (seq: number) => void;
  } | null>(null);
  const creating = useRef(new Set<string>());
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
      setFailure(gt`正在重新连接，尚未提交。`);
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
      setFailure(gt`正在重新连接，尚未提交。`);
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
        manager: supervisorId,
      })
    )
      return id;
  };
  const create = async (projectId: string, manager?: string) => {
    if (!manager && data && data.permissions.length > 1) {
      setNewProject(projectId);
      open("chooseManager");
      return;
    }
    const assistant = manager ?? supervisorId;
    const existing = data?.rooms.find(
      (r) =>
        !r.global &&
        r.projectId === projectId &&
        r.manager === assistant &&
        unusedRoom(r, data.active, draftRef.current[r.id]),
    );
    const key = JSON.stringify([projectId, assistant]);
    if (creating.current.has(key)) return;
    creating.current.add(key);
    try {
      const id = existing?.id ?? randomUUID();
      if (existing || (await send({ kind: "create", room: id, projectId, manager: assistant }))) {
        setCollapsed((old) => old.filter((p) => p !== projectId));
        selectRoom(id);
      }
    } finally {
      creating.current.delete(key);
    }
  };

  const lastSeen = useRef<string | null>(null);
  const markRead = useStableCallback(send);
  const through =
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
    inGroup: routeRoom !== null,
    projects,
    data,
    error,
    refresh,
    current,
    project,
    open,
    panel,
    selectRoom,
    newProject,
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

export function CompanyWorkspace({ children, enabled }: { children: ReactNode; enabled: boolean }) {
  const state = useCompanyState(enabled);
  return (
    <Company value={state}>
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
  const [supervisor, setSupervisor] = useState(gt`小七`);
  const [saving, setSaving] = useState(false);
  const name = supervisor.trim();
  const invalid = name === "我" || name.includes("@");
  const disabled = !connected || saving || !name || invalid;
  const title = gt`欢迎使用 Chorus`;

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
            <p className="mt-2 text-sm text-muted-foreground">{gt`给主助理起个名字，之后可以随时修改。`}</p>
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
              <Label htmlFor="setup-supervisor">{gt`主助理名称`}</Label>
              <Input
                id="setup-supervisor"
                autoFocus
                size="lg"
                autoComplete="off"
                required
                value={supervisor}
                disabled={saving}
                maxLength={48}
                placeholder={gt`例如，林舟`}
                aria-invalid={invalid}
                aria-describedby={invalid ? "setup-error" : undefined}
                onChange={(event) => setSupervisor(event.target.value)}
              />
            </div>
            {assistant?.model && (
              <div className="grid gap-1.5">
                <span className="text-sm font-medium">{gt`默认 Agent 和模型`}</span>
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
                  ? gt`主助理名称不能是「我」，也不能包含 @。`
                  : failure || gt`正在重新连接，请稍候。`}
              </p>
            )}
            <Button type="submit" size="lg" className="mt-2 w-full" disabled={disabled}>
              {saving ? gt`正在保存…` : gt`进入 Chorus`}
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
  const { data, panel, newProject, create, projects, send, failure, setFailure, open } =
    useCompany();
  if (!data || !panel || panel === "project") return null;
  if (panel === "chooseManager")
    return (
      <Modal title={gt`选择会话助理`} close={() => open(null)} error={failure}>
        <div className={s.sm}>
          {projects.find((p) => p.id === newProject)?.title} · {gt`新会话只有你和选中的助理`}
        </div>
        {data.profiles
          .filter((p) => p.lead)
          .map((p) => (
            <Button
              variant="ghost"
              key={p.id}
              className="w-full justify-start"
              onClick={() => void create(newProject, p.id)}
            >
              <Avatar person={p} />
              <span className="truncate">{p.name}</span>
              <small className="ml-auto text-muted-foreground">
                {data.permissions.find((x) => x.manager === p.id)?.enabled
                  ? gt`已授权`
                  : gt`未授权`}
              </small>
            </Button>
          ))}
      </Modal>
    );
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
    <Modal title={gt`搜索会话`} close={() => open(null)}>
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
  const [groups, setGroups] = useState(inGroup);
  const [previous, setPrevious] = useState(inGroup);
  if (previous !== inGroup) {
    setPrevious(inGroup);
    setGroups(inGroup);
  }
  if (!data) return null;
  const manager = data.profiles.find((p) => p.id === supervisorId)!;
  const brandButton = (
    <Button
      size="sm"
      variant="ghost"
      aria-label={gt`调度授权`}
      title={gt`调度授权`}
      className={
        isElectron && !isMobile
          ? "mx-2 mb-1 min-w-0 w-auto justify-between self-stretch"
          : "min-w-0 md:ml-[var(--workspace-titlebar-content-left)] [-webkit-app-region:no-drag]"
      }
      onClick={() => open("company")}
    >
      <span className="flex min-w-0 items-center gap-1.5">
        <img alt="" src={chorusIcon} className="size-5 shrink-0" />
        <span className="shrink-0 font-semibold tracking-tight">{COLLABORATION_APP_NAME}</span>
      </span>
      <ShieldCheck className="size-3.5 text-muted-foreground" />
    </Button>
  );
  return (
    <SidebarFolderDrop>
      <SidebarChromeHeader
        isElectron={isElectron}
        brand={
          isElectron && !isMobile ? (
            <span className="ml-[calc(var(--workspace-titlebar-content-left)-0.875rem)]" />
          ) : (
            brandButton
          )
        }
        actions={
          <div className="relative z-10 flex shrink-0 items-center [-webkit-app-region:no-drag]">
            <Button
              size="icon-sm"
              variant="ghost-muted"
              aria-label={gt`命令面板`}
              title={gt`命令面板`}
              onClick={() => {
                if (isMobile) setOpenMobile(false);
                openCommandPalette();
              }}
            >
              <CommandIcon />
            </Button>
            <Button
              size="icon-sm"
              variant="ghost-muted"
              aria-label={gt`我`}
              onClick={() => open("owner")}
            >
              <Avatar size={22} />
            </Button>
          </div>
        }
      />
      {isElectron && !isMobile && brandButton}
      <ToggleGroup
        aria-label={gt`会话列表`}
        className="mx-2 mb-1 w-auto shrink-0 self-stretch"
        variant="segmented"
        value={[groups ? "groups" : "threads"]}
        onValueChange={([value]) => {
          if (value) setGroups(value === "groups");
        }}
      >
        <Toggle className="h-7 flex-1" value="groups">
          <MessagesSquare />
          {gt`对话`}
        </Toggle>
        <Toggle className="h-7 flex-1" value="threads">
          <TerminalSquare />
          {gt`Agent 会话`}
        </Toggle>
      </ToggleGroup>
      {groups ? (
        <RoomList state={{ ...state, data }} />
      ) : (
        <ThreadSidebar contentOnly routeReveal={routeReveal} />
      )}
      <div className="mx-2 flex shrink-0 items-center gap-1 border-t border-sidebar-border pt-2">
        <Button
          className="min-w-0 flex-1"
          variant="ghost-muted"
          size="sm"
          onClick={() => open("directory")}
        >
          <Users />
          {gt`Agent 管理`}
        </Button>
        <Button
          className="min-w-0 flex-1"
          variant="ghost-muted"
          size="sm"
          onClick={() => open(manager)}
        >
          <Bot />
          {gt`主助理设置`}
        </Button>
        <Button
          variant="ghost-muted"
          size="icon-sm"
          aria-label={resolvedTheme === "dark" ? gt`切换浅色主题` : gt`切换深色主题`}
          onClick={() => setAppearanceMode(resolvedTheme === "dark" ? "light" : "dark")}
        >
          {resolvedTheme === "dark" ? <Sun /> : <Moon />}
        </Button>
      </div>
      <SidebarChromeFooter isElectron={isElectron} />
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
