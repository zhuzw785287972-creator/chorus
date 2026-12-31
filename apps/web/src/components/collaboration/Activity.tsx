import { collaborationNotice } from "@t3tools/client-runtime/collaboration-chat";
import {
  collaborationQueueOnly,
  type CollaborationState,
  type Execution,
  type WorkUpdate,
} from "@t3tools/contracts/collaboration";
import { useGT, useMessages } from "gt-react";
import { Activity, ArrowUpRight, Square, MessageSquarePlus } from "lucide-react";
import { randomUUID } from "../../lib/utils";
import { Button, InlineButton } from "../ui/button";
import { useCompanyProviders } from "./AgentModel";
import { useCompany } from "./Workspace";
import { CheckResults } from "./CheckResults";
import s from "./workspace.module.css";

export function UpdateStatus({ item }: { item: WorkUpdate }) {
  const gt = useGT();
  const m = useMessages();
  const states = {
    pending: gt`Sending`,
    sent:
      item.kind === "stop" ? gt`Stop requested` : gt({ context: "Message delivery status" })`Sent`,
    queued: gt`Queued · Next turn in the original session`,
    read: gt`Delivered`,
    confirmed: gt`Acknowledged by Agent`,
    late: gt`Not delivered`,
    uncertain: gt`Delivery unconfirmed`,
    stopped: gt`Stopped`,
    failed: gt`Action failed`,
  };
  return (
    <span
      className="mt-1 inline-flex items-center gap-1 text-xs text-muted-foreground"
      data-update={item.state}
    >
      {states[item.state]}
      {item.reason && <span> · {collaborationNotice(item.reason, m)}</span>}
    </span>
  );
}

type Actions = {
  run: Pick<Execution, "id" | "name" | "mode" | "runId" | "state">;
  onAppend: (id: string) => void;
  linked?: { room: string; stopping: boolean };
};
export function WorkActions({ run, onAppend, linked }: Actions) {
  const { data, send } = useCompany();
  const gt = useGT();
  if (!data || !run.runId || run.state !== "running") return null;
  const stopping =
    linked?.stopping ||
    data.updates.some(
      (i) =>
        i.execution === run.id &&
        i.kind === "stop" &&
        (i.state === "pending" || i.state === "sent"),
    );
  return (
    <div className="flex flex-wrap items-center gap-1" data-running={run.id}>
      {run.mode !== "supervisor" && data.enabled && !stopping && (
        <Button
          variant="ghost"
          size="xs"
          aria-label={gt`Add instructions for ${{ name: run.name }}`}
          onClick={() => onAppend(run.id)}
        >
          <MessageSquarePlus />
          {gt`Add instructions`}
        </Button>
      )}
      <Button
        variant="ghost-muted"
        size="xs"
        disabled={stopping}
        aria-label={gt`Stop the current turn for ${{ name: run.name }}`}
        onClick={() =>
          void send({
            kind: "adjust",
            action: "stop",
            room: data.room,
            ...(linked ? { targetRoom: linked.room } : {}),
            execution: run.id,
            requestId: randomUUID(),
          })
        }
      >
        <Square />
        {stopping ? gt`Stopping` : gt`Stop this turn`}
      </Button>
    </div>
  );
}
function Evidence({
  run,
  latest,
  jump,
}: {
  run: Execution;
  latest: string | undefined;
  jump: (seq: number) => void;
}) {
  const gt = useGT();
  const item = run.capture;
  if (!item) return null;
  return (
    <div
      className="grid min-w-0 gap-1.5 rounded-md bg-muted/50 p-2 select-text"
      data-version={item.revision}
    >
      {item.subject && <strong className="text-foreground">{item.subject}</strong>}
      <div>
        {gt`Snapshot`} · <code>{item.revision.slice(0, 12)}</code>
        {latest && latest !== item.revision && (
          <span className="ml-1 text-foreground">{gt`Previous version`}</span>
        )}
      </div>
      <span>
        {item.tree.branch} · {item.tree.head.slice(0, 12)}
      </span>
      <span>
        {gt({ context: "Origin of a snapshot" })`From`} {item.origin}
      </span>
      {item.previous && (
        <InlineButton data-link="" onClick={() => jump(item.previous!)}>
          {gt({ context: "Prior Agent report" })`Original report`} #{item.previous}
        </InlineButton>
      )}
      {item.diff && (
        <details>
          <summary className="cursor-pointer text-foreground">{gt`View diff`}</summary>
          <pre className="mt-2 max-h-60 overflow-auto font-mono text-xs">{item.diff}</pre>
        </details>
      )}
      <CheckResults checks={item.checks} />
    </div>
  );
}

type Props = {
  data: CollaborationState;
  open: (id: string) => void;
  jump: (seq: number) => void;
  onAppend: (id: string) => void;
};
export function ActivityLog({ data, open, jump, onAppend }: Props) {
  const gt = useGT();
  const m = useMessages();
  const { instance, agentName } = useCompanyProviders();
  const global = data.rooms.find((room) => room.id === data.room)?.global;
  const modes: Record<string, string> = {
    read: gt`Read-only`,
    edit: gt({ context: "Work session mode" })`Development`,
    review: gt({ context: "Work session mode" })`Read-only review`,
    test: gt({ context: "Work session mode" })`Acceptance testing`,
    supervisor: gt`Assistant`,
  };
  const status = {
    queued: gt`Queued`,
    running: gt({ context: "Work session status" })`Running`,
    ended: gt({ context: "Work session status" })`Ended`,
    error: gt`Ended unexpectedly`,
    unknown: gt`Unverified`,
    stopped: gt`Stopped`,
  };
  const runs = [...data.executions]
    .reverse()
    .sort((a, b) => Number(b.state === "running") - Number(a.state === "running"));
  if (!runs.length) return null;
  const byId = new Map(runs.map((x) => [x.id, x]));
  const versions = new Map<number, string>();
  for (const run of runs.filter((x) => x.result !== null).sort((a, b) => b.result! - a.result!))
    if (run.plan && run.revision && !versions.has(run.plan)) versions.set(run.plan, run.revision);
  return (
    <div className={s.rblock} data-activity="">
      <details
        open={runs.some((x) => x.state === "running" || (x === runs[0] && x.state === "error"))}
      >
        <summary className="cursor-pointer text-muted-foreground">
          <Activity className="mr-1 inline size-4" />
          {gt`Runs and deliveries`}
        </summary>
        <div className="mt-2 max-h-80 overflow-auto pr-1 text-xs">
          {runs.map((x) => {
            const prior = x.replaces ? byId.get(x.replaces) : undefined;
            const parent = x.parent ? byId.get(x.parent) : undefined;
            const plan = data.plans.find((p) => p.seq === x.plan);
            return (
              <details
                className="border-b py-2 last:border-b-0"
                key={x.id}
                data-execution={x.id}
                open={x.state === "running"}
              >
                <summary className="cursor-pointer">
                  <span className="float-right text-muted-foreground">{status[x.state]}</span>
                  {x.name} · {modes[x.mode] ?? x.mode}
                </summary>
                <div className="mt-2 grid gap-1.5 text-muted-foreground [overflow-wrap:anywhere]">
                  <span>{new Date(x.created).toLocaleString()}</span>
                  {x.mode !== "supervisor" && (
                    <span className="whitespace-pre-wrap select-text">{x.instruction}</span>
                  )}
                  <span>
                    {gt`Requested model`} · {x.requested.instanceId} / {x.requested.model}
                  </span>
                  <span>
                    {gt`Settings sent`} ·{" "}
                    {x.sent ? x.sent.instanceId + " / " + x.sent.model : gt`No records yet`}
                    {x.sent?.options?.map(({ id, value }) => (
                      <span key={id}>
                        {" "}
                        · {id}={String(value)}
                      </span>
                    ))}
                  </span>
                  <span>
                    {gt`Actual model`} ·{" "}
                    {x.actual ??
                      gt({ context: "Model or usage not supplied by the Agent" })`Not reported`}
                  </span>
                  {x.receipts.map(({ id, usage, model, instanceId }) => (
                    <span key={id} data-receipt={id}>
                      {x.receipts.length > 1
                        ? instanceId +
                          " / " +
                          (model ??
                            gt({
                              context: "Model or usage not supplied by the Agent",
                            })`Not reported`) +
                          " · "
                        : ""}
                      {usage && usage.usageStatus !== "unavailable" ? (
                        <>
                          {gt`Input`}{" "}
                          {usage.inputTokens?.toLocaleString() ??
                            gt({
                              context: "Model or usage not supplied by the Agent",
                            })`Not reported`}{" "}
                          · {gt`Output`}{" "}
                          {usage.outputTokens?.toLocaleString() ??
                            gt({
                              context: "Model or usage not supplied by the Agent",
                            })`Not reported`}{" "}
                          tokens
                          {usage.cachedInputTokens
                            ? ` · ${gt`Cache read`} ${usage.cachedInputTokens.toLocaleString()}`
                            : null}
                          {usage.usageStatus === "partial" ? " · " + gt`Partial usage` : null}
                        </>
                      ) : (
                        gt`Usage not reported`
                      )}
                    </span>
                  ))}
                  {!global && collaborationQueueOnly(instance(x.requested)?.snapshot) && (
                    <span>{gt`${{ agent: agentName(x.requested) }} · You can stop the run. Additional instructions are queued for the next turn in the original session.`}</span>
                  )}
                  {x.ruleVersion && <span>{gt`SOUL · v${{ n: x.ruleVersion }}`}</span>}
                  {!global && (
                    <span>
                      {gt`Access scope`} ·{" "}
                      {x.access === "selected"
                        ? gt`Selected files`
                        : x.access === "brief"
                          ? gt`Instructions only`
                          : x.access === "project"
                            ? gt`Read-only project access`
                            : gt`History`}
                    </span>
                  )}
                  {x.materials.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {x.materials.map((seq) => (
                        <InlineButton data-link="" key={seq} onClick={() => jump(seq)}>
                          {gt`Materials`} #{seq}
                        </InlineButton>
                      ))}
                    </div>
                  )}
                  {parent && (
                    <div className="flex items-center gap-1" data-from={parent.id} data-to={x.id}>
                      {parent.threadId ? (
                        <InlineButton data-link="" onClick={() => open(parent.threadId!)}>
                          {parent.name}
                        </InlineButton>
                      ) : (
                        parent.name
                      )}
                      <span className="h-px min-w-3 flex-1 bg-current" aria-hidden />
                      <span aria-hidden>›</span>
                      {x.threadId ? (
                        <InlineButton data-link="" onClick={() => open(x.threadId!)}>
                          {x.name}
                        </InlineButton>
                      ) : (
                        x.name
                      )}
                    </div>
                  )}
                  {!global && <code className="select-text">{x.workspace}</code>}
                  <Evidence
                    run={x}
                    latest={x.plan ? versions.get(x.plan) : undefined}
                    jump={jump}
                  />
                  {x.files.length > 0 && <span>{x.files.join(" · ")}</span>}
                  {prior && (
                    <span>
                      {gt`Original assignee`} · {prior.name} · {x.rationale}
                    </span>
                  )}
                  {x.reason && (
                    <span className="text-foreground">{collaborationNotice(x.reason, m)}</span>
                  )}
                  {x.evidence && !x.capture && (
                    <span className="text-foreground">{x.evidence}</span>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <InlineButton data-link="" onClick={() => jump(x.source)}>
                      {gt({ context: "Origin of a work session" })`Source`} #{x.source}
                    </InlineButton>
                    {plan && (
                      <InlineButton data-link="" onClick={() => jump(plan.seq)}>
                        {gt`Proposal`} v{plan.version}
                      </InlineButton>
                    )}
                    {x.result && (
                      <InlineButton data-link="" onClick={() => jump(x.result!)}>
                        {gt({ context: "Original message" })`Original`} #{x.result}
                      </InlineButton>
                    )}
                    {x.threadId && (
                      <InlineButton data-link="" onClick={() => open(x.threadId!)}>
                        {gt`Work session`}
                        <ArrowUpRight size={12} />
                      </InlineButton>
                    )}
                  </div>
                  {data.updates
                    .filter((u) => u.execution === x.id)
                    .map((u) => (
                      <button className="text-left" key={u.seq} onClick={() => jump(u.seq)}>
                        #{u.seq} · <UpdateStatus item={u} />
                      </button>
                    ))}
                  <WorkActions run={x} onAppend={onAppend} />
                </div>
              </details>
            );
          })}
        </div>
      </details>
    </div>
  );
}
