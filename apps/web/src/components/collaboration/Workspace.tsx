import { createContext, use, useState, type ReactNode } from "react";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { getMessages, useGT, useMessages } from "gt-react";
import { AuthAccessWriteScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import {
  supervisorId,
  type CollaborationCommand,
  type Profile,
} from "@t3tools/contracts/collaboration";
import { atomCommandFailureMessage } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import {
  Bot,
  ChevronsUpDown,
  ChevronRight,
  ChevronDown,
  CircleDot,
  FolderPlus,
  GitBranch,
  MessageSquare,
  MessagesSquare,
  Moon,
  Plus,
  Search,
  SquarePen,
  Sun,
  Users,
  TerminalSquare,
  CommandIcon,
} from "lucide-react";
import { openCommandPalette } from "../../commandPaletteBus";
import { isElectron } from "../../env";
import { useTheme } from "../../hooks/useTheme";
import { usePrimarySettings } from "../../hooks/useSettings";
import { randomUUID } from "../../lib/utils";
import { useProjects } from "../../state/entities";
import { usePrimaryEnvironmentId, useEnvironmentConnected } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { vcsEnvironment } from "../../state/vcs";
import { formatDayAwareTimestamp } from "../../timestampFormat";
import { ProjectFavicon } from "../ProjectFavicon";
import ThreadSidebar from "../Sidebar";
import { SidebarChromeHeader, SidebarChromeFooter } from "../sidebar/SidebarChrome";
import { SidebarFolderDrop } from "../sidebar/SidebarFolderDrop";
import type { SidebarRouteReveal } from "../sidebar/routeReveal";
import { Button } from "../ui/button";
import { Command, CommandInput, CommandItem, CommandList } from "../ui/command";
import { useSidebarMobile } from "../ui/sidebar";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { toastManager } from "../ui/toast";
import { Avatar, Directory, Modal } from "./Directory";
import type { Selection } from "./WorkSessions";
import s from "./workspace.module.css";

type Draft = {
  requestId?: string | undefined;
  cursor?: number;
  text: string;
  files: readonly (string | File)[];
  quote?: number | undefined;
  execution?: string | undefined;
  queued?: boolean | undefined;
};

// Keep unsent group messages and employee tabs when native routes replace the chat view.
function useGroupMemoryState() {
  const drafts = useState<Record<string, Draft>>({});
  const sessions = useState<Record<string, Selection>>({});
  return { drafts, sessions };
}
const Memory = createContext<ReturnType<typeof useGroupMemoryState> | null>(null);
export function GroupMemory({ children }: { children: ReactNode }) {
  const state = useGroupMemoryState();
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
export function Branch({ project }: { project: EnvironmentProject }) {
  const gt = useGT();
  const { data } = useEnvironmentQuery(
    vcsEnvironment.branch({
      environmentId: project.environmentId,
      input: { cwd: project.workspaceRoot },
    }),
  );
  return (
    <>
      <GitBranch size={13} />
      <span className={s.cut + " " + s.fill}>{data?.refName ?? gt`当前工作树`}</span>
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

function useCompanyState(enabled: boolean) {
  const environmentId = usePrimaryEnvironmentId();
  const connected = useEnvironmentConnected(environmentId);
  const gt = useGT();
  const access = useEnvironmentScope(environmentId, AuthAccessWriteScope);
  const read = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const allowed = enabled && access && read;
  const routeRoom = useLocation({
    select: ({ pathname, search }) => (pathname === "/collaboration" ? (search.room ?? "") : null),
  });
  const room = routeRoom ?? "";
  const navigate = useNavigate();
  const projects = useProjects().filter((p) => p.environmentId === environmentId && !p.isScratch);
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const messages = useMessages();
  const { data, error, refresh, dataUpdatedAt } = useEnvironmentQuery(
    allowed && environmentId
      ? serverEnvironment.collaborationLive({ environmentId, input: { room } })
      : null,
    messages,
  );
  const command = useAtomCommand(serverEnvironment.collaborationCommand);
  const [newProject, setNewProject] = useState("");
  const [panel, setPanel] = useState<Panel | null>(null);
  const [collapsed, setCollapsed] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const [failure, setPanelFailure] = useState("");
  const setFailure = (message: string) => {
    if (!message || panel) setPanelFailure(message);
    else toastManager.add({ type: "error", title: message });
  };
  const current = data?.rooms.find((r) => r.id === room);
  const project = projects.find((p) => p.id === current?.projectId) ?? projects[0];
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
  const selectRoom = (id: string) => {
    open(null);
    void navigate({ to: "/collaboration", search: { room: id } });
  };
  const create = async (projectId: string, manager?: string) => {
    if (!manager && data && data.permissions.length > 1) {
      setNewProject(projectId);
      open("chooseManager");
      return;
    }
    const id = randomUUID();
    if (await send({ kind: "create", room: id, projectId, manager: manager ?? supervisorId })) {
      setCollapsed((old) => old.filter((p) => p !== projectId));
      selectRoom(id);
    }
  };

  const addProject = () => {
    if (isMobile) setOpenMobile(false);
    openCommandPalette({
      open: "add-project",
      onAddedProject: async (ref) => {
        if (ref.environmentId !== environmentId) return false;
        const existing = data?.rooms.find((r) => r.projectId === ref.projectId);
        if (existing) selectRoom(existing.id);
        else await create(ref.projectId);
        return true;
      },
    });
  };

  return {
    addProject,
    environmentId,
    connected,
    dataUpdatedAt,
    allowed,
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
      {children}
      {state.panel && state.panel !== "project" && state.data && <CompanyDialog />}
    </Company>
  );
}

function CompanyDialog() {
  const gt = useGT();
  const {
    data,
    panel,
    newProject,
    create,
    projects,
    search,
    setSearch,
    selectRoom,
    send,
    failure,
    setFailure,
    open,
  } = useCompany();
  if (!data || !panel || panel === "project") return null;
  if (panel === "chooseManager")
    return (
      <Modal title={gt`选择本群主管`} close={() => open(null)} error={failure}>
        <div className={s.sm}>
          {projects.find((p) => p.id === newProject)?.title} · {gt`新会话只有你和选中的主管`}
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
  const results = data.rooms.filter(
    (r) =>
      r.title.toLowerCase().includes(search.toLowerCase()) ||
      projects.some(
        (p) => p.id === r.projectId && p.title.toLowerCase().includes(search.toLowerCase()),
      ),
  );

  return (
    <Modal title={gt`搜索会话`} close={() => open(null)}>
      <Command mode="none" value={search} onValueChange={setSearch} aria-label={gt`搜索会话`}>
        <CommandInput autoFocus placeholder={gt`搜索会话或项目`} />
        <CommandList className="max-h-80 overflow-y-auto">
          {results.map((r) => (
            <CommandItem key={r.id} value={r.id} onClick={() => selectRoom(r.id)}>
              <MessageSquare size={16} />
              <span className="min-w-0 truncate">{r.title}</span>
              <small className="ml-auto text-muted-foreground">
                {projects.find((p) => p.id === r.projectId)?.title}
              </small>
            </CommandItem>
          ))}
          {!results.length && <div className={s.empty}>{gt`没有匹配的会话`}</div>}
        </CommandList>
      </Command>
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
  const { data, open, inGroup } = useCompany();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const [groups, setGroups] = useState(inGroup);
  const [previous, setPrevious] = useState(inGroup);
  if (previous !== inGroup) {
    setPrevious(inGroup);
    setGroups(inGroup);
  }
  if (!data) return null;
  const manager = data.profiles.find(
    (p) => p.id === (data.rooms.find((r) => r.id === data.room)?.manager ?? supervisorId),
  )!;
  const companyButton = (
    <Button
      size="sm"
      variant="ghost"
      aria-label={gt`偏好与授权`}
      className={
        isElectron && !isMobile
          ? "mx-2 mb-1 min-w-0 w-auto justify-between self-stretch"
          : "min-w-0 md:ml-[var(--workspace-titlebar-content-left)] [-webkit-app-region:no-drag]"
      }
      onClick={() => open("company")}
    >
      <span className="truncate">{data.company}</span>
      <ChevronsUpDown className="size-3.5 text-muted-foreground" />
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
            companyButton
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
      {isElectron && !isMobile && companyButton}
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
          {gt`项目群聊`}
        </Toggle>
        <Toggle className="h-7 flex-1" value="threads">
          <TerminalSquare />
          {gt`Agent 会话`}
        </Toggle>
      </ToggleGroup>
      {groups ? <GroupList /> : <ThreadSidebar contentOnly routeReveal={routeReveal} />}
      <div className="mx-2 flex shrink-0 items-center gap-1 border-t border-sidebar-border pt-2">
        <Button
          className="min-w-0 flex-1"
          variant="ghost-muted"
          size="sm"
          onClick={() => open("directory")}
        >
          <Users />
          {gt`员工管理`}
        </Button>
        <Button
          className="min-w-0 flex-1"
          variant="ghost-muted"
          size="sm"
          onClick={() => open(manager)}
        >
          <Bot />
          {gt`主管设置`}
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

function GroupList() {
  const gt = useGT();
  const messages = useMessages();
  const settings = usePrimarySettings();
  const {
    addProject,
    projects,
    project,
    room,
    selectRoom,
    open,
    create,
    data,
    connected,
    collapsed,
    setCollapsed,
  } = useCompany();
  const time = (at: string) =>
    formatDayAwareTimestamp(at, settings.timestampFormat, undefined, undefined, messages);
  if (!data) return null;
  return (
    <div className={s.collaborationWorkspace + " " + s.sidebarRoot}>
      <div className={s.rail}>
        <div className={s.row + " " + s.railTools}>
          <button className={s.plain + " " + s.nav + " " + s.fill} onClick={() => open("search")}>
            <Search size={16} />
            {gt`搜索群聊`}
          </button>
          <Button
            size="icon-sm"
            variant="ghost-muted"
            aria-label={gt`添加项目`}
            onClick={addProject}
          >
            <FolderPlus />
          </Button>
          <Button
            size="icon-sm"
            variant="ghost-muted"
            aria-label={gt`新建会话`}
            title={gt`新建会话 ⌥ N`}
            disabled={!project}
            onClick={() => project && void create(project.id)}
          >
            <SquarePen />
          </Button>
        </div>
        <div className={s.fill + " " + s.y}>
          {projects.map((p) => {
            const folded = collapsed.includes(p.id);
            return (
              <div className={s.pgroup} key={p.id}>
                <div className={s.row + " " + s.projectTitle}>
                  <button
                    aria-expanded={!folded}
                    className={s.plain + " " + s.project + " " + s.fill}
                    onClick={() =>
                      setCollapsed(
                        folded ? collapsed.filter((id) => id !== p.id) : [...collapsed, p.id],
                      )
                    }
                  >
                    <ProjectLabel project={p} />
                    {folded ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                  </button>
                  <Button
                    variant="ghost-muted"
                    size="icon-sm"
                    aria-label={gt`${{ project: p.title }} 新建会话`}
                    onClick={() => void create(p.id)}
                  >
                    <Plus />
                  </Button>
                </div>
                {!folded &&
                  data.rooms
                    .filter((r) => r.projectId === p.id)
                    .map((r) => (
                      <button
                        key={r.id}
                        aria-current={room === r.id ? "page" : undefined}
                        className={s.plain + " " + s.child + (room === r.id ? " " + s.active : "")}
                        onClick={() => selectRoom(r.id)}
                      >
                        <span className={s.row}>
                          <span className={s.fill + " " + s.cut}>{r.title}</span>
                          {!connected ? (
                            <span className="text-muted-foreground">{gt`离线`}</span>
                          ) : data.active.includes(r.id) ? (
                            <small className={s.running}>
                              <CircleDot size={13} />
                              {gt`工作中`}
                            </small>
                          ) : (
                            <small>{r.lastAt ? time(r.lastAt) : ""}</small>
                          )}
                        </span>
                        <span className={s.row + " " + s.subline}>
                          <Branch project={p} />
                          <Bot size={14} />
                        </span>
                      </button>
                    ))}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
