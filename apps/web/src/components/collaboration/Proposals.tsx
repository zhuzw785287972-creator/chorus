import type { CollaborationState, Plan } from "@t3tools/contracts/collaboration";
import { useGT } from "gt-react";
import { Check, FileText, ListChecks } from "lucide-react";
import { randomUUID } from "../../lib/utils";
import ChatMarkdown from "../ChatMarkdown";
import { Button, InlineButton } from "../ui/button";
import { useCompany } from "./Workspace";
import s from "./workspace.module.css";

type Jump = (source: number) => void;
type Chat = { data: CollaborationState; jump: Jump };
export const pendingPlans = (data: CollaborationState) =>
  data.plans.filter((p) => !p.approval && !p.revoked && !p.replacedBy);
function Sources({ data, ids, jump }: Chat & { ids: readonly number[] }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
      {[...new Set(ids)].map((id) => {
        const m = data.messages.find((msg) => msg.seq === id);
        return m ? (
          <InlineButton key={id} title={m.body} data-link="" onClick={() => jump(id)}>
            {m.name} · #{id}
          </InlineButton>
        ) : null;
      })}
    </div>
  );
}
export function Proposal({
  data,
  jump,
  plan: p,
  revise,
}: Chat & { plan: Plan; revise: () => void }) {
  const { send, current, open } = useCompany();
  const gt = useGT();
  const act = (kind: "approve" | "revokePlan") =>
    send({ kind, room: p.room, seq: p.seq, digest: p.digest, requestId: randomUUID() });
  return (
    <section
      className="mt-3 grid min-w-0 gap-3 overflow-hidden rounded-xl border bg-card p-3.5 text-left text-sm [overflow-wrap:anywhere]"
      data-plan={p.seq}
    >
      <header className="flex flex-wrap items-center gap-2">
        <FileText className="size-4 text-muted-foreground" />
        <strong className="min-w-0 flex-1 font-medium">{p.title}</strong>
        <span className="text-xs text-muted-foreground">v{p.version}</span>
        {p.replacedBy ? (
          <InlineButton
            data-link=""
            onClick={() => jump(p.replacedBy!)}
          >{gt`查看新版`}</InlineButton>
        ) : (
          <span className="rounded-md bg-muted px-2 py-1 text-xs">
            {p.revoked ? gt`已撤销` : p.approval ? gt`已确认` : gt`待你确认`}
          </span>
        )}
      </header>
      <div className="text-xs text-muted-foreground">
        {current?.title} · {p.head.slice(0, 9)}
      </div>
      <div className={s.markdown}>
        <ChatMarkdown text={p.body} cwd={p.root} lineBreaks />
      </div>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2 text-xs">
        <dt className="text-muted-foreground">{gt`改动范围`}</dt>
        <dd>
          {p.files.map((f) => (
            <code className="block text-xs" key={f}>
              {f}
            </code>
          ))}
        </dd>
        {!!p.inputs?.length && (
          <>
            <dt className="text-muted-foreground">{gt`只读依赖`}</dt>
            <dd>
              {p.inputs.map((f) => (
                <code className="block text-xs" key={f}>
                  {f}
                </code>
              ))}
            </dd>
          </>
        )}
        {p.tree && (
          <>
            <dt className="text-muted-foreground">{gt`代码基线`}</dt>
            <dd className="select-text">
              {p.tree.branch} · {p.head.slice(0, 12)}
              {p.tree.staged.length > 0 && (
                <div>
                  {gt`已暂存`} · {p.tree.staged.join("、")}
                </div>
              )}
              {p.tree.unstaged.length > 0 && (
                <div>
                  {gt`未暂存`} · {p.tree.unstaged.join("、")}
                </div>
              )}
              {p.tree.untracked.length > 0 && (
                <div>
                  {gt`未跟踪`} · {p.tree.untracked.join("、")}
                </div>
              )}
            </dd>
          </>
        )}
        {!!p.checks?.length && (
          <>
            <dt className="text-muted-foreground">{gt`验收命令`}</dt>
            <dd>
              {p.checks.map((cmd) => (
                <code className="block text-xs" key={cmd.join(" ")}>
                  {cmd.join(" ")}
                </code>
              ))}
              <span className="text-muted-foreground">{gt`确认后在临时副本运行。你要求复测时，同一版交付可重跑原命令，无需再次确认。`}</span>
            </dd>
          </>
        )}
        <dt className="text-muted-foreground">{gt`验收条件`}</dt>
        <dd className="whitespace-pre-wrap">{p.acceptance}</dd>
        <dt className="text-muted-foreground">{gt`独立工作区`}</dt>
        <dd className="font-mono text-xs text-muted-foreground select-text">{p.target}</dd>
        <dt className="text-muted-foreground">{gt`方案依据`}</dt>
        <dd>
          <Sources data={data} ids={p.sources} jump={jump} />
        </dd>
      </dl>
      {!p.replacedBy && !p.revoked && (
        <footer className="flex flex-wrap items-center justify-end gap-2 border-t pt-3">
          {p.approval ? (
            <>
              <InlineButton
                data-link=""
                onClick={() => jump(p.approval!)}
              >{gt`查看确认记录`}</InlineButton>
              <Button
                size="sm"
                variant="ghost-muted"
                onClick={() => void act("revokePlan")}
              >{gt`撤销开发授权`}</Button>
            </>
          ) : (
            <>
              <Button size="sm" variant="outline" onClick={revise}>{gt`提出修改`}</Button>
              {data.enabled ? (
                <Button
                  size="sm"
                  disabled={data.active.includes(p.room)}
                  onClick={() => void act("approve")}
                >
                  <Check />
                  {gt`确认方案并开始开发`}
                </Button>
              ) : (
                <Button size="sm" onClick={() => open("company")}>{gt`先授权主管调度`}</Button>
              )}
            </>
          )}
        </footer>
      )}
    </section>
  );
}
export function FollowUp({ data, jump }: Chat) {
  const gt = useGT();
  const pending = pendingPlans(data);
  const list = data.checklist;
  return (
    <>
      {!!pending.length && (
        <div className={s.rblock}>
          <h3>
            {gt`待你确认`} · {pending.length}
          </h3>
          {pending.map((p) => (
            <button
              key={p.seq}
              className="mt-2 flex w-full items-center gap-2 text-left hover:underline"
              onClick={() => jump(p.seq)}
            >
              <FileText size={14} />
              <span className="min-w-0 flex-1 truncate">{p.title}</span>
              <span>v{p.version}</span>
            </button>
          ))}
        </div>
      )}
      {list?.text && (
        <section className={s.rblock} data-checklist={list.version}>
          <h3 className="flex items-center gap-2">
            <ListChecks size={15} />
            {gt`主管清单`} <span className="ml-auto text-xs">v{list.version}</span>
          </h3>
          <div className="my-2 min-w-0 overflow-x-auto break-words [&_table]:text-xs">
            <ChatMarkdown text={list.text} cwd={undefined} lineBreaks />
          </div>
          <time className="mb-2 block text-xs text-muted-foreground" dateTime={list.at}>
            {new Date(list.at).toLocaleString()}
          </time>
          <Sources data={data} ids={list.sources} jump={jump} />
        </section>
      )}
    </>
  );
}
