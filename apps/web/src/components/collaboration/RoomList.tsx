import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import * as Schema from "effect/Schema";
import { useGT, useMessages } from "gt-react";
import {
  Archive,
  ArrowLeft,
  MessageCircle,
  MessagesSquare,
  CheckCheck,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  CircleDot,
  Clock,
  Ellipsis,
  GitBranch,
  Monitor,
  FolderPlus,
  Pin,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { openContextMenuFromKeyboard } from "../../contextMenuSource";
import { readLocalStorageValue, writeLocalStorageValue } from "../../hooks/useLocalStorage";
import {
  updateClientSettings,
  useClientSettingsHydrated,
  usePrimarySettings,
} from "../../hooks/useSettings";
import { formatDayAwareTimestamp } from "../../timestampFormat";
import { useSnoozeWakeClock } from "../Sidebar.logic";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Checkbox } from "../ui/checkbox";
import {
  Menu,
  MenuCheckboxItem,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "../ui/menu";
import { useEnvironmentLabel } from "../../state/environments";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { ProjectFavicon } from "../ProjectFavicon";
import {
  isDefaultSidebarRowLayout,
  resolveSidebarRowLayout,
  resolveSidebarRowLines,
  sidebarRowItemFlexClassName,
  type SidebarRowLayout,
  type SidebarRowToken,
} from "../sidebar/sidebarRowLayout";
import { useCompanyProviders } from "./AgentModel";
import { ProjectActions, ProjectList } from "./ProjectActions";
import { useRoomActions } from "./RoomListActions";
import { ProjectLabel, type useCompany } from "./Workspace";
import {
  projectRemovalBlock,
  roomSections,
  roomView,
  type Room,
  type RoomView,
} from "./roomSections";
import s from "./workspace.module.css";

type Workspace = ReturnType<typeof useCompany>;
export type RoomListState = Pick<
  Workspace,
  | "addProject"
  | "projects"
  | "room"
  | "selectRoom"
  | "open"
  | "create"
  | "connected"
  | "collapsed"
  | "setCollapsed"
  | "operate"
  | "environmentId"
  | "draftRef"
  | "draftActionRef"
  | "globalDraft"
  | "send"
> & {
  data: Pick<NonNullable<Workspace["data"]>, "rooms" | "active"> &
    Partial<Pick<NonNullable<Workspace["data"]>, "profiles">>;
};

export function RoomList({
  state,
  header,
  search,
  searching,
}: {
  state: RoomListState;
  header?: (actions: ReactNode) => ReactNode;
  search?: ReactNode;
  searching?: boolean;
}) {
  const gt = useGT();
  const messages = useMessages();
  const settings = usePrimarySettings();
  const {
    addProject,
    projects,
    room,
    selectRoom,
    create,
    data,
    connected,
    collapsed,
    setCollapsed,
    operate,
    environmentId,
  } = state;
  const [view, setView] = useState<RoomView>("live");
  const [selection, setSelection] = useState<string[] | null>(null);
  const workingFirst = settings.sidebarWorkingShelfEnabled;
  const environment = useEnvironmentLabel(environmentId);
  const { instance } = useCompanyProviders();
  const nativeLayout = resolveSidebarRowLayout(settings.sidebarRowLayout);
  const layout = isDefaultSidebarRowLayout(nativeLayout) ? null : nativeLayout;
  const hydrated = useClientSettingsHydrated();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- 在本机设置加载后迁移一次旧侧栏的本地偏好。
  useEffect(() => {
    if (!hydrated || !environmentId) return;
    const key = `chorus:working-first:${environmentId}`;
    if (!readLocalStorageValue(key, true, Schema.Boolean)) {
      void updateClientSettings({ sidebarWorkingShelfEnabled: false });
      writeLocalStorageValue(key, null, null, Schema.NullOr(Schema.Boolean));
    }
  }, [environmentId, hydrated]);
  const now = useSnoozeWakeClock(data.rooms);
  const { showMenu, showDraftMenu, clean, dialog, apply } = useRoomActions(state, setSelection);
  const active = new Set(connected ? data.active : []);
  // 项目移除事件来自原生项目订阅，协作订阅要等下次对话变化才刷新。
  const projectIds = new Set<string>(projects.map((p) => p.id));
  const trashRooms = data.rooms.filter(
    (r) => r.deleted && (r.global || projectIds.has(r.projectId)),
  );
  const rooms = view === "trash" ? trashRooms : data.rooms.filter((r) => roomView(r) === view);
  const byProject = Map.groupBy(rooms, (r) => (r.global ? "" : r.projectId));
  const selected = rooms.filter((r) => selection?.includes(r.id));
  const toggle = (key: string) =>
    setCollapsed((old) => (old.includes(key) ? old.filter((id) => id !== key) : [...old, key]));
  const choose = (id: string) =>
    setSelection((old) => (old?.includes(id) ? old.filter((x) => x !== id) : [...(old ?? []), id]));
  const time = (at: string) =>
    formatDayAwareTimestamp(at, settings.timestampFormat, undefined, undefined, messages);
  const trash = view === "trash";
  const live = view === "live";
  const archiveCount = data.rooms.filter((r) => roomView(r) === "archive").length;
  const trashCount = trashRooms.length;
  const renderRoom = (r: Room, p?: EnvironmentProject) => {
    const checked = selection?.includes(r.id);
    const title = r.title;
    const draft = state.draftRef.current[r.id];
    const hasDraft = room !== r.id && (draft?.text || draft?.files.length);
    const later = r.snoozedUntil && Date.parse(r.snoozedUntil) > now ? r.snoozedUntil : null;
    const model = r.model ?? data.profiles?.find((person) => person.id === r.manager)?.model;
    const icon = r.global ? <MessageCircle size={15} /> : <MessagesSquare size={15} />;
    const titleNode = (wrap: boolean) => (
      <>
        {r.pinned && live && (
          <Pin size={12} aria-label={gt`Pinned`} className="text-muted-foreground" />
        )}
        {r.unread && (
          <span
            role="img"
            aria-label={gt`Unread`}
            className="size-1.5 shrink-0 rounded-full bg-info-foreground"
          />
        )}
        <SharedTooltipTrigger
          side="right"
          label={title}
          render={
            <span
              dir="auto"
              className={
                s.fill + (wrap ? " line-clamp-2 whitespace-normal wrap-anywhere" : " " + s.cut)
              }
            >
              {!!hasDraft && (
                <span className="mr-1 text-xs text-warning-foreground">{gt`Draft`}</span>
              )}
              {title}
            </span>
          }
        />
        {!!r.pending && (
          <span
            role="img"
            aria-label={gt`Pending approval: ${{ count: r.pending }}`}
            className="size-1.5 shrink-0 rounded-full bg-warning-foreground"
          />
        )}
      </>
    );
    const status = (
      <span
        className={
          selection
            ? ""
            : "min-w-5 group-hover/room:invisible group-focus-within/room:invisible pointer-coarse:invisible"
        }
      >
        {!connected ? (
          <small>{gt`Offline`}</small>
        ) : active.has(r.id) ? (
          <small className={s.running}>
            <CircleDot size={13} />
            {gt`Working`}
          </small>
        ) : trash && selection ? null : trash ? (
          <small>{gt({ context: "Restore an archived or deleted chat" })`Restore`}</small>
        ) : (
          <small>
            {later && <Clock size={12} aria-label={gt`Snooze`} />}
            {later ? time(later) : r.lastAt ? time(r.lastAt) : ""}
          </small>
        )}
      </span>
    );
    const click = () => {
      if (selection) choose(r.id);
      else if (trash) {
        if (operate) void apply([r], "restore");
      } else {
        if (r.id === room && r.unread && operate) void apply([r], "read");
        selectRoom(r.id);
      }
    };
    return (
      <div
        key={r.id}
        className="group/room relative flex min-w-0 items-center gap-1"
        onContextMenu={(event) => void showMenu(event, checked ? selected : [r])}
        onKeyDown={openContextMenuFromKeyboard}
      >
        {selection && (
          <Checkbox
            aria-label={gt`Select · ${{ title }}`}
            checked={!!checked}
            onCheckedChange={() => choose(r.id)}
          />
        )}
        <button
          disabled={trash && !operate}
          aria-current={room === r.id && !selection ? "page" : undefined}
          aria-label={trash && !selection ? gt`Restore chat · ${{ title }}` : title}
          className={
            s.plain +
            " " +
            s.child +
            " min-w-0 flex-1" +
            ((selection ? checked : room === r.id) ? " " + s.active : "")
          }
          onClick={click}
        >
          {layout ? (
            <RoomRow
              room={r}
              layout={layout}
              project={p}
              title={titleNode}
              status={status}
              icon={icon}
              environment={environment}
              entry={model ? instance(model) : undefined}
            />
          ) : (
            <span className={s.row}>
              {icon}
              {titleNode(false)}
              {status}
            </span>
          )}
          {p && !live && (
            <span className={s.row + " " + s.subline}>
              <ProjectLabel project={p} />
            </span>
          )}
        </button>
        {!selection && (
          <span className="absolute top-1 right-1 opacity-0 group-hover/room:opacity-100 group-focus-within/room:opacity-100 pointer-coarse:opacity-100">
            <Button
              size="icon-sm"
              variant="ghost-muted"

              aria-label={gt`Chat actions · ${{ title }}`}
              aria-haspopup="menu"
              onClick={(event) => void showMenu(event, [r])}
            >
              <Ellipsis />
            </Button>
          </span>
        )}
      </div>
    );
  };

  const section = (entries: Room[], project?: EnvironmentProject) => {
    const ordered =
      settings.sidebarThreadSortOrder === "created_at"
        ? entries.toSorted((a, b) => (b.creationOrder ?? 0) - (a.creationOrder ?? 0))
        : entries;
    const parts = roomSections(ordered, active, workingFirst, now);
    const render = (r: Room) => renderRoom(r, project);
    const sub = (id: string, name: string, rows: Room[]) => {
      if (!rows.length) return null;
      const key = JSON.stringify([project?.id ?? "", id]);
      const folded = collapsed.includes(key);
      return (
        <div key={key}>
          <button
            className={s.plain + " " + s.project}
            aria-expanded={!folded}
            onClick={() => toggle(key)}
          >
            {folded ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
            <span dir="auto" className={s.cut}>
              {name}
            </span>
            <span>{rows.length}</span>
          </button>
          {!folded && rows.map(render)}
        </div>
      );
    };
    const entry = (r: Room) =>
      r.group ? sub("group:" + r.group, r.group, parts.groups.get(r.group)!) : render(r);
    return (
      <>
        {parts.pinned.map(entry)}
        {parts.working.map(render)}
        {parts.active.map(entry)}
        {sub("later", gt`Snooze`, parts.snoozed)}
        {sub("done", gt`Completed`, parts.settled)}
      </>
    );
  };
  const globalRooms = byProject.get("") ?? [];
  const draft = state.draftRef.current[""];
  const hasDraft = !!(draft?.text || draft?.files.length || draft?.model || draft?.targetRoom);
  const approvals = live
    ? rooms
        .flatMap((r) => (r.approvals ?? []).map((plan) => ({ r, plan })))
        .sort((a, b) => b.plan.seq - a.plan.seq)
    : [];
  const actions = (
    <div className="flex min-w-0 items-center gap-1">
      {selection ? (
        <>
          <Checkbox
            checked={!!rooms.length && selected.length === rooms.length}
            indeterminate={!!selected.length && selected.length !== rooms.length}
            aria-label={gt`Select all`}
            onCheckedChange={(checked) => setSelection(checked ? rooms.map((r) => r.id) : [])}
          />
          <Button
            size="sm"
            variant="ghost"
            disabled={!selected.length}
            className="flex-1"
            aria-haspopup="menu"
            onClick={(event) => void showMenu(event, selected)}
          >
            {gt`Actions (${{ count: selected.length }})`} <ChevronDown />
          </Button>
          <Button
            size="icon-sm"
            variant="ghost-muted"
            aria-label={gt`Cancel selection`}
            onClick={() => setSelection(null)}
          >
            <X />
          </Button>
        </>
      ) : (
        <>
          <Menu>
            <MenuTrigger
              render={
                <Button
                  size="icon-sm"
                  variant="ghost-muted"
                  aria-label={gt`Manage chats`}
                  title={gt`Manage chats`}
                />
              }
            >
              <Ellipsis />
            </MenuTrigger>
            <MenuPopup align="end">
              {live && (
                <MenuCheckboxItem
                  checked={workingFirst}
                  onCheckedChange={(checked) =>
                    void updateClientSettings({ sidebarWorkingShelfEnabled: checked })
                  }
                >{gt`Active first`}</MenuCheckboxItem>
              )}
              {operate && (
                <MenuItem disabled={!rooms.length} onClick={() => setSelection([])}>
                  <CheckSquare />
                  {gt`Select chats`}
                </MenuItem>
              )}
              {live && operate && (
                <MenuItem
                  disabled={!rooms.some((r) => r.unread)}
                  onClick={() =>
                    void apply(
                      rooms.filter((r) => r.unread),
                      "read",
                    )
                  }
                >
                  <CheckCheck />
                  {gt`Mark all as read`}
                </MenuItem>
              )}
              <MenuSeparator />
              {!live && (
                <MenuItem onClick={() => setView("live")}>
                  <ArrowLeft />
                  {gt`Back to chats`}
                </MenuItem>
              )}
              {view !== "archive" && (
                <MenuItem onClick={() => setView("archive")}>
                  <Archive />
                  {gt`Archived (${{ archiveCount }})`}
                </MenuItem>
              )}
              {!trash && (
                <MenuItem onClick={() => setView("trash")}>
                  <Trash2 />
                  {gt`Trash (${{ trashCount }})`}
                </MenuItem>
              )}
              {live && operate && <MenuItem onClick={clean}>{gt`Clean up empty chats…`}</MenuItem>}
            </MenuPopup>
          </Menu>
        </>
      )}
    </div>
  );
  return (
    <>
      {header?.(selection ? null : actions)}
      <div className={s.collaborationWorkspace + " " + s.sidebarRoot}>
        <div className={s.rail}>
          {(selection || !header) && actions}
          {live && !selection && search}
          {!(live && searching && !selection) && (
            <>
              {!live && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="w-full justify-start"
                  title={gt`Back to chats`}
                  onClick={() => setView("live")}
                >
                  <ArrowLeft />
                  {trash ? gt`Trash` : gt`Archived`}
                </Button>
              )}
              <div className={s.fill + " " + s.y}>
                {!live ? (
                  rooms.length ? (
                    rooms.map((r) =>
                      renderRoom(
                        r,
                        projects.find((p) => p.id === r.projectId),
                      ),
                    )
                  ) : (
                    <p className="p-4 text-center text-xs text-muted-foreground">
                      {trash ? gt`Trash is empty` : gt`No archived chats`}
                    </p>
                  )
                ) : (
                  <>
                    <div className="mt-4.5 mb-1 flex items-center justify-between pr-0.5 font-semibold text-muted-foreground">
                      <button
                        className={s.plain + " " + s.project + " " + s.fill}
                        aria-expanded={!collapsed.includes("global")}
                        onClick={() => toggle("global")}
                      >
                        {gt`Global chats`}
                        {collapsed.includes("global") ? (
                          <ChevronRight size={13} />
                        ) : (
                          <ChevronDown size={13} />
                        )}
                      </button>{" "}
                      {!!approvals.length && !selection && (
                        <Menu>
                          <MenuTrigger
                            render={
                              <Button
                                size="xs"
                                variant="ghost-muted"
                                aria-label={gt`Awaiting my approval (${{ count: approvals.length }})`}
                                title={gt`Awaiting my approval`}
                              />
                            }
                          >
                            <CheckSquare />
                            {approvals.length}
                          </MenuTrigger>
                          <MenuPopup align="start" className="w-72">
                            {approvals.map(({ r, plan }) => (
                              <MenuItem
                                key={plan.seq}
                                onClick={() =>
                                  r.origin && plan.mirror
                                    ? selectRoom(r.origin, plan.mirror)
                                    : selectRoom(r.id, plan.seq)
                                }
                              >
                                <span className="flex min-w-0 flex-col">
                                  <span className="truncate">{plan.title}</span>
                                  <span className="truncate text-xs text-muted-foreground">
                                    {projects.find((p) => p.id === r.projectId)?.title ??
                                      gt`Project chats`}{" "}
                                    · {r.title}
                                  </span>
                                </span>
                              </MenuItem>
                            ))}
                          </MenuPopup>
                        </Menu>
                      )}
                      <Button
                        variant="ghost-muted"
                        size="icon-sm"
                        aria-label={gt`New global chat`}
                        onClick={() => selectRoom("")}
                      >
                        <Plus />
                      </Button>
                    </div>
                    {!collapsed.includes("global") && (
                      <>
                        {section(globalRooms)}
                        {!selection && (!room || state.globalDraft || hasDraft) && (
                          <button
                            className={
                              s.plain +
                              " " +
                              s.child +
                              " w-full select-none" +
                              (!room ? " " + s.active : "")
                            }
                            aria-current={!room ? "page" : undefined}
                            aria-label={gt`New chat`}
                            onContextMenu={(event) => void showDraftMenu(event)}
                            onKeyDown={openContextMenuFromKeyboard}
                            onClick={() => selectRoom("")}
                          >
                            <span className={s.row}>
                              <MessageCircle size={15} />
                              <span className={s.fill + " " + s.cut}>{gt`New chat`}</span>
                              <small>{hasDraft ? gt`Draft` : !room ? gt`Just now` : null}</small>
                            </span>
                          </button>
                        )}
                      </>
                    )}
                    <div className="mt-4.5 flex items-center justify-between pr-0.5 pl-2.25 text-xs font-semibold text-muted-foreground">
                      {gt`Projects`}
                      <Button
                        size="icon-sm"
                        variant="ghost-muted"
                        aria-label={gt`Add project`}
                        onClick={addProject}
                      >
                        <FolderPlus />
                      </Button>
                    </div>
                    <ProjectList projects={projects}>
                      {(p) => {
                        const folded = collapsed.includes(p.id);
                        return (
                          <div className={s.pgroup} key={p.id}>
                            <div className={s.row + " " + s.projectTitle}>
                              <ProjectActions
                                project={p}
                                removalBlock={() =>
                                  projectRemovalBlock(p.id, data, state.draftRef.current)
                                }
                              >
                                <button
                                  aria-expanded={!folded}
                                  className={s.plain + " " + s.project + " " + s.fill}
                                  onClick={() => toggle(p.id)}
                                >
                                  {folded ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                                  <ProjectLabel project={p} folded={folded} />
                                </button>
                              </ProjectActions>
                              {!p.archivedAt && (
                                <Button
                                  variant="ghost-muted"
                                  size="icon-sm"
                                  aria-label={gt`New chat in ${{ project: p.title }}`}
                                  onClick={() => void create(p.id)}
                                >
                                  <Plus />
                                </Button>
                              )}
                            </div>
                            {!folded && (
                              <div className="pl-3.75">{section(byProject.get(p.id) ?? [], p)}</div>
                            )}
                          </div>
                        );
                      }}
                    </ProjectList>
                  </>
                )}
              </div>
            </>
          )}
        </div>
      </div>
      {dialog}
    </>
  );
}

function RoomRow({
  room,
  project,
  layout,
  status,
  icon,
  title,
  environment,
  entry,
}: {
  room: Room;
  project: EnvironmentProject | undefined;
  layout: SidebarRowLayout;
  status: ReactNode;
  icon: ReactNode;
  title: (wrap: boolean) => ReactNode;
  environment: string | null;
  entry: ReturnType<ReturnType<typeof useCompanyProviders>["instance"]>;
}) {
  const gt = useGT();
  const node = (t: SidebarRowToken) => {
    switch (t.id) {
      case "title":
        return title(t.form === "wrap");
      case "projectIcon":
        return project ? <ProjectFavicon project={project} className="size-4" /> : icon;
      case "projectName":
        return room.global ? gt`Global chats` : project?.title;
      case "environment":
        return t.form === "compact" && environment ? (
          <Monitor size={13} aria-label={environment} />
        ) : (
          environment
        );
      case "branch":
        return t.form === "compact" && room.branch ? (
          <GitBranch size={13} aria-label={room.branch} />
        ) : (
          room.branch
        );
      case "time":
        return status;
      case "spacer":
        return "";
      case "agents":
        return entry ? (
          <ProviderInstanceIcon
            driverKind={entry.driverKind}
            displayName={entry.displayName}
            accentColor={entry.accentColor}
            acpRegistryAgentId={entry.acpRegistryAgentId}
            acpRegistryIconUrl={entry.acpRegistryIconUrl}
            size="compact"
            className="size-4"
          />
        ) : null;
      default:
        return null;
    }
  };
  const lanes = ["top", "middle", "bottom"] as const;
  const lines = resolveSidebarRowLines({
    lines: layout,
    keepLines: layout.keepLines,
    titleLine: lanes.find((k) => layout[k].some((t) => t.id === "title")) ?? "top",
    hasContent: (t) => node(t) != null,
  });
  return lanes.map((lane) => {
    const tokens = lines[lane];
    if (!tokens) return null;
    const stretch = !tokens.some((t) => t.id === "spacer");
    return (
      <span className={s.row + " min-h-4"} key={lane}>
        {tokens.map((t) => {
          const value = node(t);
          return value == null ? null : (
            <span
              key={t.key}
              className={
                sidebarRowItemFlexClassName(t, stretch) +
                (t.id === "title"
                  ? " flex items-center gap-1.5"
                  : " truncate text-xs text-muted-foreground")
              }
            >
              {value}
            </span>
          );
        })}
      </span>
    );
  });
}
