import { WorkActions } from "./Activity";
import { Tabs } from "@base-ui/react/tabs";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/shell";
import { hasUnseenCompletion } from "@t3tools/client-runtime/state/thread-status";
import { type EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { Execution, Profile } from "@t3tools/contracts/collaboration";
import { useGT } from "gt-react";
import { Check, ChevronDown, Maximize2, Minimize2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { observeResize } from "../../lib/observeResize";
import { useQuietThreadShell } from "../../state/entities";
import { useUiStateStore } from "../../uiStateStore";
import { resolveThreadLastVisitedAt } from "../Sidebar.logic";
import { PreviewPanelShell } from "../preview/PreviewPanelShell";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { PanelTabCloseButton } from "../ui/panel-tab-close-button";
import WorkflowThreadPane from "../workflows/WorkflowThreadPane";
import { Avatar } from "./Directory";

export type Selection = { ids: string[]; current: string | null; hidden: boolean };

export function useWorkSessions(
  room: string,
  [rooms, setRooms]: [
    Record<string, Selection>,
    React.Dispatch<React.SetStateAction<Record<string, Selection>>>,
  ],
) {
  const selection = rooms[room] ?? { ids: [], current: null, hidden: true };
  const save = (next: Selection) => setRooms((old) => ({ ...old, [room]: next }));
  const [compact, setCompact] = useState(false);
  const measure = (element: HTMLElement | null) => {
    if (!element) return;
    // Measure the space left after the project sidebar, including when the user drags it.
    const update = () => setCompact(element.clientWidth < 840);
    update();
    return observeResize(element, update);
  };
  return {
    ...selection,
    compact,
    measure,
    show(id: string) {
      save({
        ids: selection.ids.includes(id) ? selection.ids : [...selection.ids, id],
        current: id,
        hidden: false,
      });
    },
    hide() {
      save({ ...selection, hidden: true });
    },
    close(id: string) {
      const ids = selection.ids.filter((key) => key !== id);
      const current =
        selection.current === id
          ? (ids[selection.ids.indexOf(id)] ?? ids.at(-1) ?? null)
          : selection.current;
      save({ ids, current, hidden: current === null });
    },
  };
}

function WorkTab({
  person,
  suffix,
  instruction,
  environmentId,
  threadId,
  selected,
  working,
  close,
}: {
  person: Profile;
  suffix: string;
  instruction: string | undefined;
  environmentId: EnvironmentId;
  threadId: string;
  selected: boolean;
  working: boolean;
  close: () => void;
}) {
  const gt = useGT();
  const ref = scopeThreadRef(environmentId, ThreadId.make(threadId));
  const key = scopedThreadKey(ref);
  const shell = useQuietThreadShell(ref);
  const lastVisit = useUiStateStore((s) => s.threadLastVisitedAtById[key]);
  const name = <span className="max-w-32 truncate">{person.name}</span>;
  const completed = shell?.latestRun?.completedAt;
  const busy = working || (shell && threadRuntimeIsActive(shell.runtime));
  const unread =
    !selected &&
    shell &&
    hasUnseenCompletion({
      ...shell,
      lastVisitedAt: resolveThreadLastVisitedAt(shell.lastVisitedAt, lastVisit),
    });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mark only the visible native thread's completed replies as read in T3's shared sidebar.
  useEffect(() => {
    if (selected && completed) useUiStateStore.getState().markThreadVisited(key, completed);
  }, [selected, completed, key]);
  return (
    <div
      className={`group/tab flex shrink-0 items-center gap-1 rounded-md pr-1.5 ${selected ? "bg-accent text-foreground" : "text-muted-foreground hover:bg-muted"}`}
    >
      <Tabs.Tab
        value={threadId}
        aria-label={person.name + suffix}
        className="flex h-8 min-w-0 items-center gap-1.5 rounded-md pl-2 text-xs font-medium"
        ref={(node) => {
          if (node && selected) node.scrollIntoView({ block: "nearest", inline: "nearest" });
        }}
      >
        <Avatar person={person} size={19} />
        {instruction ? (
          <SharedTooltipTrigger render={name} label={instruction.slice(0, 160)} side="bottom" />
        ) : (
          name
        )}
        {suffix && <span className="shrink-0 tabular-nums text-muted-foreground">{suffix}</span>}
        {busy ? (
          <span
            role="status"
            aria-label={gt`工作中`}
            className="size-2 rounded-full bg-success-foreground"
          />
        ) : unread ? (
          <span
            role="status"
            aria-label={gt`有新回复`}
            className="size-2 rounded-full bg-info-foreground"
          />
        ) : null}
      </Tabs.Tab>
      <PanelTabCloseButton label={gt`关闭标签 · ${{ name: person.name + suffix }}`} onClick={close}>
        <X />
      </PanelTabCloseButton>
    </div>
  );
}

export function WorkSessions({
  sessions,
  environmentId,
  members,
  threads,
  executions,
  onAppend,
  responders,
  active,
}: {
  sessions: ReturnType<typeof useWorkSessions>;
  environmentId: EnvironmentId;
  members: Profile[];
  threads: Map<string, string>;
  executions: readonly Execution[];
  onAppend: (id: string) => void;
  responders: Set<string>;
  active: string;
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const popup = sessions.compact || expanded;

  const sessionsById = new Map(executions.filter((x) => x.threadId).map((x) => [x.threadId, x]));
  // 同名标签按工作会话的创建顺序编号，切换、追加和收到新回复时保持不变。
  const counts = new Map<string, number>();
  const entries = Array.from(threads)
    .flatMap(([id, person]) => {
      const last = sessionsById.get(id);
      const worker: Profile | undefined =
        members.find((m) => m.id === person) ??
        (last
          ? { id: person, name: last.name, role: gt`已移除`, soul: "", model: last.requested }
          : undefined);
      if (!worker) return [];
      const index = (counts.get(worker.name) ?? 0) + 1;
      counts.set(worker.name, index);
      return [{ id, person: worker, last, index }];
    })
    .map((item) => ({
      ...item,
      suffix: counts.get(item.person.name) === 1 ? "" : " #" + item.index,
    }))
    .sort(
      (a, b) =>
        Number(responders.has(b.id)) - Number(responders.has(a.id)) ||
        (b.last?.updated ?? "").localeCompare(a.last?.updated ?? ""),
    );
  const current = sessionsById.get(active);
  const threadId = ThreadId.make(active);
  const content = (
    <Tabs.Root
      className="flex min-h-0 flex-1 flex-col bg-background"
      value={active}
      onValueChange={(id) => {
        if (typeof id === "string" && threads.has(id)) sessions.show(id);
      }}
    >
      <div className="flex h-[var(--workspace-topbar-height,52px)] min-h-11 shrink-0 items-center gap-1 border-b px-2 [-webkit-app-region:no-drag]">
        <Tabs.List
          aria-label={gt`工作会话`}
          className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:thin]"
        >
          {sessions.ids.map((id) => {
            const p = entries.find((entry) => entry.id === id);
            return p ? (
              <WorkTab
                key={id}
                person={p.person}
                suffix={p.suffix}
                instruction={p.last?.instruction}
                environmentId={environmentId}
                threadId={id}
                selected={id === active}
                working={responders.has(id)}
                close={() => sessions.close(id)}
              />
            ) : null;
          })}
        </Tabs.List>
        <Menu>
          <MenuTrigger
            render={<Button size="icon-sm" variant="ghost-muted" aria-label={gt`切换工作会话`} />}
          >
            <ChevronDown />
          </MenuTrigger>
          <MenuPopup align="end">
            {entries.map((p) => (
              <MenuItem key={p.id} onClick={() => sessions.show(p.id)}>
                <Avatar person={p.person} size={20} />
                <span className="max-w-56 truncate">
                  {p.person.name}
                  {p.suffix}
                  {p.last?.instruction && (
                    <small className="block truncate text-muted-foreground">
                      {p.last.instruction}
                    </small>
                  )}
                  {p.last && (
                    <small className="block text-muted-foreground">
                      {p.last.state === "running" ? gt`工作中` : gt`最近活动`} ·{" "}
                      {new Date(p.last.updated).toLocaleString()}
                    </small>
                  )}
                </span>
                {p.id === active && <Check className="ml-auto" />}
              </MenuItem>
            ))}
          </MenuPopup>
        </Menu>
        <Button
          size="icon-sm"
          variant="ghost-muted"
          aria-label={expanded ? gt`还原工作会话` : gt`最大化工作会话`}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? <Minimize2 /> : <Maximize2 />}
        </Button>
        <Button
          size="icon-sm"
          variant="ghost-muted"
          aria-label={gt`收起工作会话`}
          onClick={sessions.hide}
        >
          <X />
        </Button>
      </div>
      <Tabs.Panel
        key={threadId}
        value={active}
        className="relative flex min-h-0 flex-1 flex-col overflow-hidden"
      >
        {current?.state === "running" && (
          <div className="flex items-center justify-between border-b px-3 py-1 text-xs">
            <span>{current.name}</span>
            <WorkActions run={current} onAppend={onAppend} />
          </div>
        )}
        <WorkflowThreadPane
          viaEnvironmentId={environmentId}
          threadRef={scopeThreadRef(environmentId, threadId)}
        />
      </Tabs.Panel>
    </Tabs.Root>
  );
  if (popup)
    return (
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open) sessions.hide();
        }}
      >
        <DialogPopup
          showCloseButton={false}
          bottomStickOnMobile={false}
          className={
            expanded
              ? "h-[calc(100dvh-2rem)] max-w-full overflow-hidden"
              : "h-[86dvh] max-w-3xl overflow-hidden"
          }
        >
          <DialogTitle className="sr-only">{gt`工作会话`}</DialogTitle>
          {content}
        </DialogPopup>
      </Dialog>
    );
  return (
    <PreviewPanelShell
      mode="inline"
      workspaceArea
      workspaceLabel={gt`工作会话`}
      widthStorageKey="t3code:collaboration-work-width"
      defaultWidth={500}
    >
      {content}
    </PreviewPanelShell>
  );
}
