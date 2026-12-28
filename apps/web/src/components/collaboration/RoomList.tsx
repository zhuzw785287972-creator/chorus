import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import * as Schema from "effect/Schema";
import { useGT, useMessages } from "gt-react";
import {
  Archive,
  ArrowLeft,
  Bot,
  CheckCheck,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  CircleDot,
  Clock,
  Ellipsis,
  FolderPlus,
  ListFilter,
  Pin,
  Plus,
  Search,
  SquarePen,
  Trash2,
  X,
} from "lucide-react";
import { useState } from "react";
import { openContextMenuFromKeyboard } from "../../contextMenuSource";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { usePrimarySettings } from "../../hooks/useSettings";
import { shortcutLabelForCommand } from "../../keybindings";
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
import { ProjectActions, ProjectList } from "./ProjectActions";
import { useRoomActions } from "./RoomListActions";
import { Branch, ProjectLabel, type useCompany, useGroupKeybindings } from "./Workspace";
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
  | "send"
> & { data: Pick<NonNullable<Workspace["data"]>, "rooms" | "active"> };

export function RoomList({ state }: { state: RoomListState }) {
  const gt = useGT();
  const shortcut = shortcutLabelForCommand(useGroupKeybindings(), "chat.new");
  const messages = useMessages();
  const settings = usePrimarySettings();
  const {
    addProject,
    projects,
    room,
    selectRoom,
    open,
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
  const [workingFirst, setWorkingFirst] = useLocalStorage(
    `chorus:working-first:${environmentId}`,
    true,
    Schema.Boolean,
  );
  const now = useSnoozeWakeClock(data.rooms);
  const { showMenu, clean, dialog, apply } = useRoomActions(state, setSelection);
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
    const later = r.snoozedUntil && Date.parse(r.snoozedUntil) > now ? r.snoozedUntil : null;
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
            aria-label={gt`选择 · ${{ title }}`}
            checked={!!checked}
            onCheckedChange={() => choose(r.id)}
          />
        )}
        <button
          disabled={trash && !operate}
          aria-current={room === r.id && !selection ? "page" : undefined}
          aria-label={trash ? gt`恢复会话 · ${{ title }}` : title}
          className={
            s.plain +
            " " +
            s.child +
            " min-w-0 flex-1" +
            ((selection ? checked : room === r.id) ? " " + s.active : "")
          }
          onClick={click}
        >
          <span className={s.row}>
            {r.pinned && live && (
              <Pin size={12} aria-label={gt`已置顶`} className="text-muted-foreground" />
            )}
            {r.unread && (
              <span
                role="img"
                aria-label={gt`未读`}
                className="size-1.5 shrink-0 rounded-full bg-info-foreground"
              />
            )}
            <SharedTooltipTrigger
              side="right"
              label={title}
              render={
                <span dir="auto" className={s.fill + " " + s.cut}>
                  {title}
                </span>
              }
            />
            {!!r.pending && (
              <span className="shrink-0 rounded bg-warning/10 px-1 text-2xs text-warning-foreground">{gt`待确认 ${{ count: r.pending }}`}</span>
            )}
            <span
              className={
                selection
                  ? ""
                  : "min-w-5 group-hover/room:invisible group-focus-within/room:invisible pointer-coarse:invisible"
              }
            >
              {!connected ? (
                <small>{gt`离线`}</small>
              ) : active.has(r.id) ? (
                <small className={s.running}>
                  <CircleDot size={13} />
                  {gt`工作中`}
                </small>
              ) : trash ? (
                <small>{gt`恢复`}</small>
              ) : (
                <small>
                  {later && <Clock size={12} aria-label={gt`稍后处理`} />}
                  {later ? time(later) : r.lastAt ? time(r.lastAt) : ""}
                </small>
              )}
            </span>
          </span>
          {p && (
            <span className={s.row + " " + s.subline}>
              {live ? <Branch project={p} room={r} /> : <ProjectLabel project={p} />}
              <Bot size={14} />
            </span>
          )}
        </button>
        {!selection && (
          <span className="absolute top-1 right-1 opacity-0 group-hover/room:opacity-100 group-focus-within/room:opacity-100 pointer-coarse:opacity-100">
            <Button
              size="icon-sm"
              variant="ghost-muted"

              aria-label={gt`会话操作 · ${{ title }}`}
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
    const parts = roomSections(entries, active, workingFirst, now);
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
        {sub("later", gt`稍后处理`, parts.snoozed)}
        {sub("done", gt`已完成`, parts.settled)}
      </>
    );
  };
  const globalRooms = byProject.get("") ?? [];
  const approvals = live
    ? rooms
        .flatMap((r) => (r.approvals ?? []).map((plan) => ({ r, plan })))
        .sort((a, b) => b.plan.seq - a.plan.seq)
    : [];
  return (
    <div className={s.collaborationWorkspace + " " + s.sidebarRoot}>
      <div className={s.rail}>
        <div className={s.row + " " + s.railTools}>
          {selection ? (
            <>
              <Checkbox
                checked={!!rooms.length && selected.length === rooms.length}
                indeterminate={!!selected.length && selected.length !== rooms.length}
                aria-label={gt`全选`}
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
                {gt`批量操作 (${{ count: selected.length }})`} <ChevronDown />
              </Button>
              <Button
                size="icon-sm"
                variant="ghost-muted"
                aria-label={gt`取消多选`}
                onClick={() => setSelection(null)}
              >
                <X />
              </Button>
            </>
          ) : (
            <>
              {live ? (
                <>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="flex-1 justify-start"
                    title={shortcut ? gt`新建对话 (${{ shortcut }})` : gt`新建对话`}
                    onClick={() => selectRoom("")}
                  >
                    <SquarePen />
                    {gt`新建对话`}
                  </Button>
                  <Button
                    size="icon-sm"
                    variant="ghost-muted"
                    aria-label={gt`搜索会话`}
                    onClick={() => open("search")}
                  >
                    <Search />
                  </Button>
                </>
              ) : (
                <Button
                  size="sm"
                  variant="ghost"
                  className="flex-1 justify-start"
                  title={gt`返回对话`}
                  onClick={() => setView("live")}
                >
                  <ArrowLeft />
                  {trash ? gt`回收站` : gt`已归档`}
                </Button>
              )}
              <Menu>
                <MenuTrigger
                  render={
                    <Button
                      size="icon-sm"
                      variant="ghost-muted"
                      aria-label={gt`管理会话`}
                      title={gt`管理会话`}
                    />
                  }
                >
                  <ListFilter />
                </MenuTrigger>
                <MenuPopup align="end">
                  {live && (
                    <MenuCheckboxItem
                      checked={workingFirst}
                      onCheckedChange={setWorkingFirst}
                    >{gt`工作中优先`}</MenuCheckboxItem>
                  )}
                  {operate && (
                    <MenuItem disabled={!rooms.length} onClick={() => setSelection([])}>
                      <CheckSquare />
                      {gt`多选会话`}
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
                      {gt`全部标为已读`}
                    </MenuItem>
                  )}
                  <MenuSeparator />
                  {!live && (
                    <MenuItem onClick={() => setView("live")}>
                      <ArrowLeft />
                      {gt`返回对话`}
                    </MenuItem>
                  )}
                  {view !== "archive" && (
                    <MenuItem onClick={() => setView("archive")}>
                      <Archive />
                      {gt`已归档 (${{ archiveCount }})`}
                    </MenuItem>
                  )}
                  {!trash && (
                    <MenuItem onClick={() => setView("trash")}>
                      <Trash2 />
                      {gt`回收站 (${{ trashCount }})`}
                    </MenuItem>
                  )}
                  {live && operate && <MenuItem onClick={clean}>{gt`清理空白会话…`}</MenuItem>}
                </MenuPopup>
              </Menu>
            </>
          )}
        </div>
        {!!approvals.length && !selection && (
          <Menu>
            <MenuTrigger
              render={<Button className="w-full justify-start" size="sm" variant="ghost" />}
            >
              <CheckSquare />
              {gt`待我确认 (${{ count: approvals.length }})`}
              <ChevronDown className="ml-auto" />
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
                      {projects.find((p) => p.id === r.projectId)?.title ?? gt`项目会话`} ·{" "}
                      {r.title}
                    </span>
                  </span>
                </MenuItem>
              ))}
            </MenuPopup>
          </Menu>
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
                {trash ? gt`回收站为空` : gt`暂无归档会话`}
              </p>
            )
          ) : (
            <>
              {globalRooms.length > 0 && (
                <>
                  <button
                    className={s.plain + " " + s.project}
                    aria-expanded={!collapsed.includes("global")}
                    onClick={() => toggle("global")}
                  >
                    {gt`全局对话`}
                    {collapsed.includes("global") ? (
                      <ChevronRight size={13} />
                    ) : (
                      <ChevronDown size={13} />
                    )}
                  </button>
                  {!collapsed.includes("global") && section(globalRooms)}
                </>
              )}
              <div className="mt-3 flex items-center justify-between px-2.5 pr-1 text-xs text-muted-foreground">
                {gt`项目`}
                <Button
                  size="icon-sm"
                  variant="ghost-muted"
                  aria-label={gt`添加项目`}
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
                            <ProjectLabel project={p} />
                            {folded ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                          </button>
                        </ProjectActions>
                        {!p.archivedAt && (
                          <Button
                            variant="ghost-muted"
                            size="icon-sm"
                            aria-label={gt`${{ project: p.title }} 新建会话`}
                            onClick={() => void create(p.id)}
                          >
                            <Plus />
                          </Button>
                        )}
                      </div>
                      {!folded && section(byProject.get(p.id) ?? [], p)}
                    </div>
                  );
                }}
              </ProjectList>
            </>
          )}
        </div>
      </div>
      {dialog}
    </div>
  );
}
