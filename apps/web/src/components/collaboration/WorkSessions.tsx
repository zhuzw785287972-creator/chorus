import { workReplyThread } from "@t3tools/client-runtime/collaboration-chat";
import s from "./workspace.module.css";
import type { indexGroupMessages } from "./messageIndex";
import { workReports, WorkThreadContext, type WorkInstruction } from "./WorkThreadContext";
import { WorkComposer } from "./WorkComposer";
import { useCompany } from "./Workspace";
import { useCompanyProviders } from "./AgentModel";
import { WorkActions } from "./Activity";
import { Tabs } from "@base-ui/react/tabs";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/shell";
import { hasUnseenCompletion } from "@t3tools/client-runtime/state/thread-status";
import { type EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { CollaborationState, Profile } from "@t3tools/contracts/collaboration";
import { useGT } from "gt-react";
import {
  Check,
  CheckCheck,
  Cpu,
  ShieldCheck,
  ArrowUpRight,
  ChevronDown,
  Maximize2,
  Minimize2,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { observeResize } from "../../lib/observeResize";
import { useQuietThreadShell } from "../../state/entities";
import { useUiStateStore } from "../../uiStateStore";
import { resolveThreadLastVisitedAt } from "../Sidebar.logic";
import { RoomPanel } from "./ReviewPanel";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { PanelTabCloseButton } from "../ui/panel-tab-close-button";
import WorkflowThreadPane from "../workflows/WorkflowThreadPane";
import { Avatar } from "./Directory";

export type Selection = { ids: string[]; current: string | null; hidden: boolean; follow?: string };

export function useWorkSessions(
  room: string,
  [rooms, setRooms]: [
    Record<string, Selection>,
    React.Dispatch<React.SetStateAction<Record<string, Selection>>>,
  ],
  data: CollaborationState | null | undefined,
) {
  const stored = rooms[room] ?? { ids: [], current: null, hidden: true };
  // 只跟随本人从这个标签发出的追问。切换标签后，稍到的回执不应抢走焦点。
  const opened = workReplyThread(data, stored.follow);
  const selection: Selection = opened
    ? {
        ids: stored.ids.includes(opened) ? stored.ids : [...stored.ids, opened],
        current: opened,
        hidden: false,
      }
    : stored;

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
    followReply(from: string, requestId: string) {
      setRooms((old) =>
        old[room] === stored && selection.current === from && !selection.hidden
          ? { ...old, [room]: { ...selection, follow: requestId } }
          : old,
      );
    },
    show(id: string) {
      save({
        ids: selection.ids.includes(id) ? selection.ids : [...selection.ids, id],
        current: id,
        hidden: false,
      });
    },
    hide() {
      save({ ids: selection.ids, current: selection.current, hidden: true });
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
      className={`group/tab flex shrink-0 items-center gap-1 rounded-lg pr-2 ${selected ? "bg-accent text-foreground" : "text-muted-foreground hover:bg-muted"}`}
    >
      <Tabs.Tab
        value={threadId}
        aria-label={person.name + suffix}
        className="flex h-8.5 min-w-0 items-center gap-1.5 rounded-lg pl-2.5 text-sm font-semibold"
        ref={(node) => {
          if (node && selected) node.scrollIntoView({ block: "nearest", inline: "nearest" });
        }}
      >
        <Avatar person={person} size={22} />
        {instruction ? (
          <SharedTooltipTrigger render={name} label={instruction.slice(0, 160)} side="bottom" />
        ) : (
          name
        )}
        {suffix && <span className="shrink-0 tabular-nums text-muted-foreground">{suffix}</span>}
        {busy ? (
          <span
            role="status"
            aria-label={gt`Working`}
            className="size-2 rounded-full bg-success-foreground"
          />
        ) : unread ? (
          <span
            role="status"
            aria-label={gt`New reply`}
            className="size-2 rounded-full bg-info-foreground"
          />
        ) : null}
      </Tabs.Tab>
      <PanelTabCloseButton
        label={gt`Close tab · ${{ name: person.name + suffix }}`}
        onClick={close}
      >
        <X />
      </PanelTabCloseButton>
    </div>
  );
}

export function WorkSessions({
  sessions,
  environmentId,
  group,
  onAppend,
  onSent,
  jump,
  responders,
  active,
}: {
  sessions: ReturnType<typeof useWorkSessions>;
  environmentId: EnvironmentId;
  group: ReturnType<typeof indexGroupMessages>;
  onAppend: (id: string) => void;
  onSent: () => void;
  jump: (seq: number) => void;
  responders: Set<string>;
  active: string;
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const popup = sessions.compact || expanded;
  const { data, current: room, project } = useCompany();
  const { agentName, modelName } = useCompanyProviders(project?.id);

  if (!room || !data) return null;
  const { threads, profiles, messages } = group;
  const sessionsById = new Map(
    data.executions.filter((x) => x.threadId).map((x) => [x.threadId, x]),
  );
  // 同名标签按工作会话的创建顺序编号，切换、追加和收到新回复时保持不变。
  const counts = new Map<string, number>();
  const entries = Array.from(threads)
    .flatMap(([id, person]) => {
      const last = sessionsById.get(id);
      const worker: Profile | undefined =
        profiles.get(person) ??
        (last
          ? {
              id: person,
              name: last.name,
              role: gt({ context: "Agent removed from a chat" })`Removed`,
              soul: "",
              model: last.requested,
            }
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
  const agent = entries.find((entry) => entry.id === active)?.person;
  const manager = profiles.get(room.manager);
  const profile = (person: Profile, reverse = false) => (
    <span
      className={`flex min-w-0 items-start gap-2.5 text-sm leading-5.5 font-semibold ${reverse ? "flex-row-reverse" : ""}`}
    >
      <Avatar size={32} person={person} />
      <span className="truncate">{person.name}</span>
    </span>
  );
  if (!agent || !manager) return null;
  const model = current?.sent ?? current?.requested;
  const result = current?.result;
  const published = new Map<string, string>();
  const instructions = new Map<string, WorkInstruction>();
  const jobs = data.executions.filter((x) => x.threadId === active);
  const reports = workReports(jobs, group);
  const ids = new Set(jobs.map((job) => job.id));
  for (const update of data.updates) {
    if (!update.messageId || !ids.has(update.execution)) continue;
    const message = messages.get(update.seq);
    if (message?.author === "user")
      instructions.set(update.messageId, { instruction: message.body });
  }
  for (const job of jobs) {
    const replies = reports.get(job.id);
    if (replies) {
      const single = replies.length === 1 ? replies[0] : undefined;
      const author = single && profiles.get(single.person);
      const name = single?.name ?? gt`Agent report`;
      instructions.set(job.id, {
        name,
        sender: author ? (
          profile(author, true)
        ) : (
          <span className="text-sm font-medium">{name}</span>
        ),
        instruction: single?.body ?? replies.map((r) => r.name + " · " + r.body).join("\n\n"),
      });
    } else {
      instructions.set(job.id, {
        instruction: job.instruction,
        first: job === jobs[0],
        ...(job.parent && { name: manager.name, sender: profile(manager, true) }),
      });
    }
    if (!job.runId || job.result === null || job.state !== "ended") continue;
    const reply = messages.get(job.result);
    if (reply?.author === job.person) published.set(job.runId, reply.body);
  }
  const access =
    current?.mode === "edit"
      ? gt`Isolated workspace`
      : current?.access === "selected"
        ? gt`Read-only access to selected files`
        : current?.access === "brief"
          ? gt`Provided materials only`
          : gt`Read-only project access`;
  const content = (
    <Tabs.Root
      className={s.workPane + " flex min-h-0 flex-1 flex-col bg-background"}
      value={active}
      onValueChange={(id) => {
        if (typeof id === "string" && threads.has(id)) sessions.show(id);
      }}
    >
      <div className="flex h-13.5 min-h-11 shrink-0 [@media(max-height:540px)]:h-11 items-center gap-1 border-b px-2 [-webkit-app-region:no-drag]">
        <Tabs.List
          aria-label={gt`Work session`}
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
            render={
              <Button size="icon-sm" variant="ghost-muted" aria-label={gt`Switch work session`} />
            }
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
                      {p.last.state === "running" ? gt`Working` : gt`Recent activity`} ·{" "}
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
          aria-label={expanded ? gt`Restore work session` : gt`Maximize work session`}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? <Minimize2 /> : <Maximize2 />}
        </Button>
        <Button
          size="icon-sm"
          variant="ghost-muted"
          aria-label={gt`Collapse work session`}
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
        {current && model && (
          <div className="flex min-h-9.75 shrink-0 [@media(max-height:540px)]:min-h-8 [@media(max-height:540px)]:py-1 flex-wrap items-center gap-2.25 border-b bg-muted/40 px-4.75 py-2 text-xs text-muted-foreground">
            <Cpu className="size-3.5 shrink-0" />
            <span className="min-w-0 truncate" aria-label={model.model}>
              {agentName(model)} · {modelName(model)}
            </span>
            <span className="flex items-center gap-1 border-l pl-2">
              <ShieldCheck className="size-3.5" />
              {access}
            </span>
            {current.state === "running" && <WorkActions run={current} onAppend={onAppend} />}
          </div>
        )}
        <WorkThreadContext
          value={{
            threadId: active,
            agent: profile(agent),
            published,
            instructions,
          }}
        >
          <WorkflowThreadPane
            viaEnvironmentId={environmentId}
            threadRef={scopeThreadRef(environmentId, threadId)}
          />
        </WorkThreadContext>
        {result != null && current?.state === "ended" && (
          <div className="mx-4.75 flex shrink-0 items-center justify-between border-t py-2 [@media(max-height:540px)]:py-0.5 text-xs text-muted-foreground">
            <span className="flex items-center gap-1.5">
              <CheckCheck className="size-4 text-success-foreground" />
              {gt`Back in group chat`}
            </span>
            <Button
              variant="ghost-muted"
              size="xs"

              onClick={() => {
                if (popup) sessions.hide();
                jump(result);
              }}
            >
              {gt`View message`}
              <ArrowUpRight />
            </Button>
          </div>
        )}
        <WorkComposer
          environmentId={environmentId}
          onSent={(request) => {
            onSent();
            if (request) sessions.followReply(active, request);
          }}
          threadId={active}
          agent={agent}
          run={current}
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
              : "h-[86dvh] [@media(max-height:540px)]:h-[calc(100dvh-2rem)] max-w-3xl overflow-hidden"
          }
        >
          <DialogTitle className="sr-only">{gt`Work session`}</DialogTitle>
          {content}
        </DialogPopup>
      </Dialog>
    );
  return (
    <RoomPanel work room={room.id} title={gt`Work session`}>
      {content}
    </RoomPanel>
  );
}
