import { planExamples, type resultSummary } from "@t3tools/client-runtime/collaboration-chat";
import type { CollaborationState, Plan } from "@t3tools/contracts/collaboration";
import { useGT } from "gt-react";
import {
  Check,
  Pencil,
  FileText,
  ListChecks,
  ChevronRight,
  FileDiff,
  FileCode,
  GitBranch,
  Folder,
  ShieldCheck,
} from "lucide-react";
import { randomUUID } from "../../lib/utils";
import ChatMarkdown from "../ChatMarkdown";
import { Button, InlineButton } from "../ui/button";
import { useCompany } from "./Workspace";
import { ReviewPanel, type ReviewLayout } from "./ReviewPanel";
import { Delivery } from "./Delivery";
import s from "./workspace.module.css";

type Jump = (source: number) => void;
type References = {
  sources: ReadonlyMap<number, CollaborationState["messages"][number]>;
  jump: Jump;
};
type Chat = References & { data: CollaborationState };
function Sources({ sources, ids, jump }: References & { ids: readonly number[] }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
      {[...new Set(ids)].map((id) => {
        const m = sources.get(id);
        return (
          <InlineButton key={id} title={m?.body} data-link="" onClick={() => jump(id)}>
            {m && m.name + " · "}#{id}
          </InlineButton>
        );
      })}
    </div>
  );
}
export function Proposal({
  plan,
  compact,
  show,
  revise,
  locked,
}: {
  plan: Plan;
  compact: boolean;
  show: () => void;
  revise: () => void;
  locked: boolean;
}) {
  const gt = useGT();
  const pending = !plan.approval && !plan.revoked && !plan.replacedBy;
  const examples = pending && !compact ? planExamples(plan.acceptance) : undefined;
  return (
    <div className={s.planCard} data-plan={plan.seq} data-compact={compact || undefined}>
      <button
        type="button"
        className={s.planTitle}
        onClick={show}
        aria-label={gt`View proposal`}
        aria-description={plan.title}
      >
        <FileText size={18} className="text-muted-foreground" />
        <strong className="min-w-0 truncate">{plan.title}</strong>
        <span className="text-xs text-muted-foreground">v{plan.version}</span>
        <span
          className="ml-auto shrink-0 text-xs text-muted-foreground"
          data-pending={pending || undefined}
        >
          {plan.replacedBy
            ? gt`New version available`
            : plan.revoked
              ? gt`Revoked`
              : pending
                ? gt`Awaiting your approval`
                : gt`Approved`}
        </span>
        <ChevronRight size={14} className="text-muted-foreground" />
      </button>
      {pending && !compact && (
        <>
          {examples ? (
            <dl className="flex divide-x">
              {examples.map(({ label, expected }) => (
                <div className="min-w-0 flex-1 px-2 text-center wrap-anywhere" key={label}>
                  <dt className="font-semibold tabular-nums">{label}</dt>
                  <dd className="mt-1 text-xs text-muted-foreground">{expected}</dd>
                </div>
              ))}
            </dl>
          ) : (
            <p className="line-clamp-3 text-sm whitespace-pre-line text-muted-foreground">
              {plan.acceptance}
            </p>
          )}
          {!locked && (
            <div className="flex flex-wrap justify-end gap-2.5">
              <Button variant="outline" size="lg" onClick={revise}>
                <Pencil />
                {gt({ context: "Ask for a revised proposal" })`Request changes`}
              </Button>
              <Button size="lg" onClick={show}>
                <Check />
                {gt`Approve and develop`}
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
export function DeliveryLink({
  show,
  summary,
}: {
  show: () => void;
  summary?: ReturnType<typeof resultSummary>;
}) {
  const gt = useGT();
  if (summary)
    return (
      <div className={s.planCard}>
        <div className="flex items-center gap-2 font-semibold">
          <ListChecks size={17} className="text-muted-foreground" />
          {gt`Verification results`}
          <span
            className={
              "ml-auto rounded-full bg-muted px-2 py-1 text-xs " +
              (summary.passed === summary.items.length
                ? "text-success-foreground"
                : "text-destructive")
            }
          >
            {summary.passed} / {summary.items.length}
          </span>
        </div>
        <dl className="flex divide-x">
          {summary.items.map(({ label, description, passed }) => (
            <div className="min-w-0 flex-1 px-2 text-center wrap-anywhere" key={label}>
              <dt className="font-semibold tabular-nums">{label}</dt>
              <dd
                className={
                  "mt-1 text-xs " + (passed ? "text-success-foreground" : "text-destructive")
                }
              >
                {passed ? "✓ " : "✗ "}
                {description}
              </dd>
            </div>
          ))}
        </dl>
        <button
          type="button"
          className="flex items-center gap-2 border-t pt-2 text-sm text-info-foreground"
          onClick={show}
        >
          <FileDiff size={16} className="shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 text-left text-xs wrap-anywhere text-muted-foreground">
            {summary.columns}
          </span>
          {gt`View delivery diff`}
          <ChevronRight size={14} />
        </button>
      </div>
    );
  return (
    <button type="button" className={s.relay} onClick={show}>
      <FileDiff size={16} />
      <strong className="flex-1">{gt`View delivery diff`}</strong>
      <ChevronRight size={15} className="text-muted-foreground" aria-hidden />
    </button>
  );
}
export function ProposalPanel({
  data,
  sources,
  jump: jumpLocal,
  plan: p,
  changingWorkspace,
  revise,
  delivery,
  close,
  compact,
}: Chat &
  ReviewLayout & {
    plan: Plan;
    changingWorkspace: boolean;
    revise: () => void;
    delivery: boolean;
  }) {
  const { send, selectRoom, open, current, projects } = useCompany();
  const projectRoom = data.rooms.find((r) => r.id === p.room);
  const relayed = p.room !== data.room;
  const jump = (seq: number) => {
    if (!relayed) return jumpLocal(seq);
    const linked = data.relays?.find(
      (r) => r.room === p.room && r.target === seq && r.origin === data.room,
    );
    if (linked) jumpLocal(linked.seq);
    else selectRoom(p.room, seq);
  };
  const gt = useGT();
  const act = async (kind: "approve" | "revokePlan") => {
    if (
      await send({ kind, room: data.room, seq: p.seq, digest: p.digest, requestId: randomUUID() })
    )
      close();
  };
  const canAct = !current?.archived && projectRoom && !projectRoom.deleted && !projectRoom.archived;
  if (delivery && p.approval && canAct)
    return (
      <Delivery
        compact={compact}
        close={close}
        plan={p}
        workspaceVersion={projectRoom.workspaceVersion}
        inactive={!!p.revoked || !!p.replacedBy || !data.enabled}
        busy={changingWorkspace || data.active.includes(p.room)}
      />
    );
  const busy = changingWorkspace || data.active.includes(p.room);
  const pending = !p.approval && !p.replacedBy && !p.revoked;
  const projectName = projects.find((project) => project.id === projectRoom?.projectId)?.title;
  return (
    <ReviewPanel
      room={data.room}
      compact={compact}
      title={pending ? gt`Approve proposal` : gt`Proposal details`}
      close={close}
      foot={
        canAct && (p.approval || pending) ? (
          p.approval ? (
            <>
              <InlineButton
                onClick={() => jump(p.approval!)}
              >{gt`View approval history`}</InlineButton>
              {!p.revoked && !p.replacedBy && (
                <Button
                  size="sm"
                  className="ml-auto"
                  variant="ghost-muted"
                  onClick={() => void act("revokePlan")}
                >{gt`Revoke development permission`}</Button>
              )}
            </>
          ) : (
            <>
              <div className="mb-1 flex w-full items-center gap-2 text-xs text-muted-foreground">
                <ShieldCheck className="size-4 shrink-0" />
                {gt`After approval, development takes place in an isolated workspace. You’ll be asked again before changes are applied to the project worktree.`}
              </div>
              <Button variant="secondary" size="lg" onClick={revise}>{gt({
                context: "Ask for a revised proposal",
              })`Request changes`}</Button>
              {data.enabled ? (
                <Button
                  className="flex-1"
                  size="lg"
                  disabled={busy}
                  onClick={() => void act("approve")}
                >
                  <Check />
                  {gt`Approve proposal and start development`}
                </Button>
              ) : (
                <Button
                  className="flex-1"
                  onClick={() => {
                    close();
                    open("company");
                  }}
                >{gt`Authorize delegation first`}</Button>
              )}
            </>
          )
        ) : null
      }
    >
      <section className="grid min-w-0 gap-5 p-5 text-left text-sm">
        <header className="flex flex-wrap items-center gap-2">
          <strong className="min-w-0 flex-1 text-lg font-semibold">{p.title}</strong>
          <span className="text-xs text-muted-foreground">v{p.version}</span>
          {p.replacedBy ? (
            <InlineButton
              data-link=""
              onClick={() => jump(p.replacedBy!)}
            >{gt`View latest version`}</InlineButton>
          ) : (
            <span
              className={
                pending
                  ? "rounded-md bg-warning/10 px-2 py-1 text-xs text-warning-foreground"
                  : "rounded-md bg-muted px-2 py-1 text-xs"
              }
            >
              {p.revoked ? gt`Revoked` : p.approval ? gt`Approved` : gt`Awaiting your approval`}
            </span>
          )}
        </header>
        <div className="-mt-3 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <Folder className="size-3.5" />
          {projectName ?? projectRoom?.title}
          <GitBranch className="ml-2 size-3.5" />
          {p.tree?.branch ?? p.head.slice(0, 9)}
        </div>
        <div className={s.markdown}>
          <ChatMarkdown text={p.body} cwd={relayed ? undefined : p.root} lineBreaks />
        </div>
        <dl className="grid grid-cols-[minmax(0,1fr)] gap-2 text-sm [&_dd]:mb-2 [&_dt]:font-medium [&_dt]:text-foreground">
          <dt className="text-muted-foreground">{gt`Scope of changes`}</dt>
          <dd>
            {p.files.map((f) => (
              <code className="flex items-start gap-2 py-1 text-xs" key={f}>
                <FileCode className="size-4 shrink-0 text-muted-foreground" />
                {f}
              </code>
            ))}
          </dd>
          {!!p.inputs?.length && (
            <>
              <dt className="text-muted-foreground">{gt`Read-only dependencies`}</dt>
              <dd>
                {p.inputs.map((f) => (
                  <code className="flex items-start gap-2 py-1 text-xs" key={f}>
                    <FileCode className="size-4 shrink-0 text-muted-foreground" />
                    {f}
                  </code>
                ))}
              </dd>
            </>
          )}
          <dt className="text-muted-foreground">{gt`Acceptance criteria`}</dt>
          <dd className="rounded-lg border bg-muted/50 p-3 whitespace-pre-wrap">{p.acceptance}</dd>
        </dl>
        <details className="text-sm text-muted-foreground">
          <summary className="cursor-pointer">{gt`Test commands and workspace details`}</summary>
          <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-3 text-xs">
            {p.tree && (
              <>
                <dt className="text-muted-foreground">{gt`Code baseline`}</dt>
                <dd className="select-text">
                  {p.tree.branch} · {p.head.slice(0, 12)}
                  {p.tree.staged.length > 0 && (
                    <div>
                      {gt`Staged`} · {p.tree.staged.join("、")}
                    </div>
                  )}
                  {p.tree.unstaged.length > 0 && (
                    <div>
                      {gt`Unstaged`} · {p.tree.unstaged.join("、")}
                    </div>
                  )}
                  {p.tree.untracked.length > 0 && (
                    <div>
                      {gt`Untracked`} · {p.tree.untracked.join("、")}
                    </div>
                  )}
                </dd>
              </>
            )}
            {!!p.checks?.length && (
              <>
                <dt className="text-muted-foreground">{gt`Acceptance test commands`}</dt>
                <dd>
                  {p.checks.map((cmd) => (
                    <code className="block text-xs" key={cmd.join(" ")}>
                      {cmd.join(" ")}
                    </code>
                  ))}
                  <span className="text-muted-foreground">{gt`After approval, commands run in a temporary copy. If you request a retest of the same delivery, the original commands can run again without further approval.`}</span>
                </dd>
              </>
            )}
            <dt className="text-muted-foreground">{gt`Isolated workspace`}</dt>
            <dd className="font-mono text-xs text-muted-foreground select-text">{p.target}</dd>
            <dt className="text-muted-foreground">{gt`Basis for proposal`}</dt>
            <dd>
              <Sources
                sources={sources}
                ids={p.sources}
                jump={relayed ? (seq) => selectRoom(p.room, seq) : jump}
              />
            </dd>
          </dl>
        </details>
        {pending && canAct && (
          <Button
            size="sm"
            variant="ghost-muted"
            className="justify-self-start"
            disabled={data.active.includes(p.room)}
            onClick={() => void act("revokePlan")}
          >{gt`Cancel proposal`}</Button>
        )}
      </section>
    </ReviewPanel>
  );
}
export type PendingPlan = { seq: number; plan: Plan };
export function PendingPlans({ pending, jump }: { pending: readonly PendingPlan[]; jump: Jump }) {
  const gt = useGT();
  if (!pending.length) return null;
  return (
    <div className={s.rblock}>
      <h3>
        {gt`Awaiting your approval`} · {pending.length}
      </h3>
      {pending.map(({ seq, plan: p }) => (
        <button
          key={seq}
          className="mt-2 flex w-full items-center gap-2 text-left hover:underline"
          onClick={() => jump(seq)}
        >
          <FileText size={14} />
          <span className="min-w-0 flex-1 truncate">{p.title}</span>
          <span>v{p.version}</span>
        </button>
      ))}
    </div>
  );
}

export function FollowUp({
  data,
  sources,
  jump,
  pending,
}: Chat & { pending: readonly PendingPlan[] }) {
  const gt = useGT();
  const list = data.checklist;
  return (
    <>
      <PendingPlans pending={pending} jump={jump} />
      {list?.text && (
        <section className={s.rblock} data-checklist={list.version}>
          <h3 className="flex items-center gap-2">
            <ListChecks size={15} />
            {gt`Assistant checklist`} <span className="ml-auto text-xs">v{list.version}</span>
          </h3>
          <div className="my-2 min-w-0 overflow-x-auto break-words [&_table]:text-xs">
            <ChatMarkdown text={list.text} cwd={undefined} lineBreaks />
          </div>
          <time className="mb-2 block text-xs text-muted-foreground" dateTime={list.at}>
            {new Date(list.at).toLocaleString()}
          </time>
          <Sources sources={sources} ids={list.sources} jump={jump} />
        </section>
      )}
    </>
  );
}
