import {
  collaborationQueueOnly,
  type CollaborationState,
  type Execution,
  type WorkUpdate,
} from "@t3tools/contracts/collaboration";
import { useGT } from "gt-react";
import { Activity, ArrowUpRight, Square, MessageSquarePlus } from "lucide-react";
import { randomUUID } from "../../lib/utils";
import { Button, InlineButton } from "../ui/button";
import { useCompanyProviders } from "./AgentModel";
import { useCompany } from "./Workspace";
import { CheckResults } from "./CheckResults";
import s from "./workspace.module.css";

export function UpdateStatus({ item }: { item: WorkUpdate }) {
  const gt = useGT();
  const states = {
    pending: gt`正在发送`,
    sent: item.kind === "stop" ? gt`停止请求已发送` : gt`已发出`,
    queued: gt`已排队 · 原会话下一轮`,
    read: gt`已送达`,
    confirmed: gt`Agent 已确认`,
    late: gt`未送达`,
    uncertain: gt`送达待核实`,
    stopped: gt`已停止`,
    failed: gt`操作失败`,
  };
  return (
    <span
      className="mt-1 inline-flex items-center gap-1 text-xs text-muted-foreground"
      data-update={item.state}
    >
      {states[item.state]}
      {item.reason && <span> · {item.reason}</span>}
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
          aria-label={gt`补充给 ${{ name: run.name }}`}
          onClick={() => onAppend(run.id)}
        >
          <MessageSquarePlus />
          {gt`补充要求`}
        </Button>
      )}
      <Button
        variant="ghost-muted"
        size="xs"
        disabled={stopping}
        aria-label={gt`停止 ${{ name: run.name }} 本轮运行`}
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
        {stopping ? gt`正在停止` : gt`停止本轮`}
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
        {gt`快照`} · <code>{item.revision.slice(0, 12)}</code>
        {latest && latest !== item.revision && (
          <span className="ml-1 text-foreground">{gt`历史版本`}</span>
        )}
      </div>
      <span>
        {item.tree.branch} · {item.tree.head.slice(0, 12)}
      </span>
      <span>
        {gt`取自`} {item.origin}
      </span>
      {item.previous && (
        <InlineButton data-link="" onClick={() => jump(item.previous!)}>
          {gt`原回报`} #{item.previous}
        </InlineButton>
      )}
      {item.diff && (
        <details>
          <summary className="cursor-pointer text-foreground">{gt`查看差异`}</summary>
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
  const { instance, agentName } = useCompanyProviders();
  const global = data.rooms.find((room) => room.id === data.room)?.global;
  const modes: Record<string, string> = {
    read: gt`只读`,
    edit: gt`开发`,
    review: gt`只读评审`,
    test: gt`验收`,
    supervisor: gt`助理`,
  };
  const status = {
    queued: gt`已排队`,
    running: gt`运行中`,
    ended: gt`已结束`,
    error: gt`未正常结束`,
    unknown: gt`待核实`,
    stopped: gt`已停止`,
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
          {gt`运行与交付`}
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
                    {gt`请求模型`} · {x.requested.instanceId} / {x.requested.model}
                  </span>
                  <span>
                    {gt`发送配置`} ·{" "}
                    {x.sent ? x.sent.instanceId + " / " + x.sent.model : gt`尚无记录`}
                    {x.sent?.options?.map(({ id, value }) => (
                      <span key={id}>
                        {" "}
                        · {id}={String(value)}
                      </span>
                    ))}
                  </span>
                  <span>
                    {gt`实际模型`} · {x.actual ?? gt`未回报`}
                  </span>
                  {x.receipts.map(({ id, usage, model, instanceId }) => (
                    <span key={id} data-receipt={id}>
                      {x.receipts.length > 1
                        ? instanceId + " / " + (model ?? gt`未回报`) + " · "
                        : ""}
                      {usage && usage.usageStatus !== "unavailable" ? (
                        <>
                          {gt`输入`} {usage.inputTokens?.toLocaleString() ?? gt`未回报`} ·{" "}
                          {gt`输出`} {usage.outputTokens?.toLocaleString() ?? gt`未回报`} tokens
                          {usage.cachedInputTokens
                            ? ` · ${gt`缓存读取`} ${usage.cachedInputTokens.toLocaleString()}`
                            : null}
                          {usage.usageStatus === "partial" ? " · " + gt`部分用量` : null}
                        </>
                      ) : (
                        gt`用量未回报`
                      )}
                    </span>
                  ))}
                  {!global && collaborationQueueOnly(instance(x.requested)?.snapshot) && (
                    <span>{gt`${{ agent: agentName(x.requested) }} · 支持停止，补充要求排在原会话下一轮。`}</span>
                  )}
                  {x.ruleVersion && <span>{gt`SOUL · v${{ n: x.ruleVersion }}`}</span>}
                  {!global && (
                    <span>
                      {gt`资料范围`} ·{" "}
                      {x.access === "selected"
                        ? gt`指定文件`
                        : x.access === "brief"
                          ? gt`仅指令`
                          : x.access === "project"
                            ? gt`项目只读`
                            : gt`历史记录`}
                    </span>
                  )}
                  {x.materials.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {x.materials.map((seq) => (
                        <InlineButton data-link="" key={seq} onClick={() => jump(seq)}>
                          {gt`材料`} #{seq}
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
                      {gt`原执行人`} · {prior.name} · {x.rationale}
                    </span>
                  )}
                  {x.reason && <span className="text-foreground">{x.reason}</span>}
                  {x.evidence && !x.capture && (
                    <span className="text-foreground">{x.evidence}</span>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <InlineButton data-link="" onClick={() => jump(x.source)}>
                      {gt`来源`} #{x.source}
                    </InlineButton>
                    {plan && (
                      <InlineButton data-link="" onClick={() => jump(plan.seq)}>
                        {gt`方案`} v{plan.version}
                      </InlineButton>
                    )}
                    {x.result && (
                      <InlineButton data-link="" onClick={() => jump(x.result!)}>
                        {gt`原文`} #{x.result}
                      </InlineButton>
                    )}
                    {x.threadId && (
                      <InlineButton data-link="" onClick={() => open(x.threadId!)}>
                        {gt`工作会话`}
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
