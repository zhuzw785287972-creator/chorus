import type { CollaborationState } from "@t3tools/contracts/collaboration";
import { useGT } from "gt-react";
import { ListChecks, ArrowUpRight, Clock3, LoaderCircle } from "lucide-react";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Button, InlineButton } from "../ui/button";
import { WorkActions } from "./Activity";
import { PendingPlans, type PendingPlan } from "./Proposals";
import { ProjectLabel, useCompany } from "./Workspace";
import s from "./workspace.module.css";

type State = Pick<
  CollaborationState,
  "room" | "enabled" | "rooms" | "linkedExecutions" | "linkedInboxes" | "active"
>;
type Progress = ReturnType<typeof linkedProgress>;

export function linkedProgress(data: State, pending: readonly PendingPlan[], canOperate: boolean) {
  const current = data.rooms.find((room) => room.id === data.room);
  if (!current?.global || current.deleted) return [];
  const permitted = canOperate && data.enabled && !current.archived;
  const active = new Set(data.active);
  const running = Map.groupBy(
    (data.linkedExecutions ?? []).filter(
      (item) => item.execution.state === "running" || item.execution.state === "queued",
    ),
    (item) => item.room,
  );
  const waiting = Map.groupBy(data.linkedInboxes ?? [], (item) => item.room);
  const proposals = Map.groupBy(pending, (item) => item.plan.room);
  return data.rooms
    .filter((room) => room.origin === data.room && !room.deleted && !room.global)
    .map((room) => {
      const runs = running.get(room.id) ?? [];
      const inbox = waiting.get(room.id) ?? [];
      const plans = proposals.get(room.id) ?? [];
      const count = Math.max(plans.length, room.pending ?? 0);
      const busy = active.has(room.id) || runs.length > 0 || inbox.length > 0;
      const canAdjust = permitted && current.manager === room.manager && !room.archived;
      return { room, runs, inbox, plans, count, busy, canAdjust };
    })
    .sort((a, b) => Number(!!b.count) - Number(!!a.count) || Number(b.busy) - Number(a.busy));
}

export function ProgressButton({
  progress,
  onClick,
  expanded,
}: {
  progress: Progress;
  onClick: () => void;
  expanded: boolean;
}) {
  const gt = useGT();
  const pending = progress.reduce((sum, item) => sum + item.count, 0);
  const working = progress.filter((item) => item.busy).length;
  return (
    <Button
      size="sm"
      variant="ghost-muted"
      aria-expanded={expanded}
      onClick={onClick}
      aria-label={gt`Project progress`}
    >
      {working ? <LoaderCircle className="animate-spin" /> : <ListChecks />}
      <span className="hidden sm:inline">{gt`Project progress`}</span>
      {pending ? (
        <span className="text-xs text-muted-foreground">
          {gt`Pending approval`} {pending}
        </span>
      ) : (
        working || progress.length
      )}
    </Button>
  );
}

export function ProjectProgress({
  progress,
  jump,
  onAppend,
}: {
  progress: Progress;
  jump: (seq: number) => void;
  onAppend: (id: string) => void;
}) {
  const gt = useGT();
  const { projects, selectRoom, connected } = useCompany();
  if (!progress.length)
    return (
      <span className="text-muted-foreground">{gt`No project chats are linked to this chat.`}</span>
    );
  return progress.map(({ room, runs, inbox, plans, count, busy, canAdjust }) => {
    const project = projects.find((p) => p.id === room.projectId);
    return (
      <section className={s.rblock} key={room.id} data-progress-room={room.id}>
        <SharedTooltipTrigger
          side="left"
          label={[room.title, room.worktreePath ?? room.branch].filter(Boolean).join(" · ")}
          render={
            <button
              type="button"
              onClick={() => selectRoom(room.id)}
              className="grid w-full min-w-0 gap-1 text-left hover:text-info-foreground"
            >
              <span className="flex min-w-0 items-center gap-1.5 font-medium">
                {project ? <ProjectLabel project={project} /> : gt`Project chats`}
                <span className="ml-auto flex shrink-0 items-center gap-1 text-xs font-normal text-muted-foreground">
                  {room.archived
                    ? gt`Archived`
                    : !connected
                      ? gt`Pending sync`
                      : busy
                        ? gt`Working`
                        : gt({ context: "Project chat status" })`Idle`}
                  <ArrowUpRight size={13} />
                </span>
              </span>
              <span className="truncate">{room.title}</span>
              {room.branch && (
                <span className="truncate text-xs text-muted-foreground">{room.branch}</span>
              )}
            </button>
          }
        />
        <PendingPlans pending={plans} jump={jump} />
        {count > plans.length && (
          <InlineButton data-link="" className="mt-2" onClick={() => selectRoom(room.id)}>
            {gt`View pending proposal in project`} · {count - plans.length}
          </InlineButton>
        )}
        {runs.map((item) => {
          const run = item.execution;
          return (
            <div className="mt-2 grid gap-1 rounded-md bg-muted/50 p-2 text-xs" key={run.id}>
              <InlineButton
                onClick={() => selectRoom(room.id, run.source)}
                className="min-w-0"
                aria-description={gt`View source message`}
              >
                <span className="truncate">{run.name}</span>
                <span className="shrink-0 text-muted-foreground">#{run.source}</span>
                <span className="ml-auto shrink-0 text-muted-foreground">
                  {run.state === "queued"
                    ? gt`Queued`
                    : gt({ context: "Work session status" })`Running`}
                </span>
              </InlineButton>
              {canAdjust && <WorkActions run={run} linked={item} onAppend={onAppend} />}
            </div>
          );
        })}
        {inbox.map(({ source }) => (
          <InlineButton
            key={source}
            data-link=""
            className="mt-2"
            onClick={() => selectRoom(room.id, source)}
          >
            <Clock3 size={13} />
            {gt`Messages queued`} #{source}
          </InlineButton>
        ))}
      </section>
    );
  });
}
