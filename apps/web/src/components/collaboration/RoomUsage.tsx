import { collaborationUsage, type UsageGroup } from "@t3tools/client-runtime/collaboration-usage";
import { atomCommandFailureMessage } from "@t3tools/client-runtime/state/runtime";
import type { UsageEntry } from "@t3tools/contracts/collaboration";
import { formatPercent, formatTokens } from "@t3tools/shared/usageFormat";
import { useGT, useLocale, useMessages } from "gt-react";
import { ChartColumn, RefreshCw } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { formatFullTimestamp } from "../../timestampFormat";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Modal } from "./Directory";
import { useCompany } from "./Workspace";

type Scope = "current" | "linked" | "all";
type Page = { entries: readonly UsageEntry[]; next: number | null };
type Request = (
  input: { room: string; scope: Scope; before?: number },
  signal: AbortSignal,
) => Promise<Page | string>;

export function RoomUsage() {
  const { environmentId, room, current, connected, allowed } = useCompany();
  const command = useAtomCommand(serverEnvironment.collaborationUsage, { reportFailure: false });
  const messages = useMessages();
  if (!environmentId || !connected || !allowed) return null;
  return (
    <UsageControl
      key={JSON.stringify([environmentId, room])}
      room={room}
      global={!!current?.global}
      request={async (input, signal) => {
        const result = await command({ environmentId, input }, { signal });
        return result._tag === "Failure"
          ? atomCommandFailureMessage(result, messages)
          : result.value;
      }}
    />
  );
}

export function UsageControl({
  room,
  global,
  request,
}: {
  room: string;
  global: boolean;
  request: Request;
}) {
  const gt = useGT();
  const [scope, setScope] = useState<Scope | null>(null);
  const scopes = {
    current: gt`Current chat`,
    linked: gt`Current chat and linked assignments`,
    all: gt`All chats`,
  };
  const [group, setGroup] = useState<UsageGroup>("agent");
  const groups = {
    agent: gt`By Agent`,
    project: gt`By project`,
    model: gt`By model`,
    day: gt`By date`,
    turn: gt`Turn details`,
  };
  return (
    <>
      <Button
        size="sm"
        variant="ghost-muted"
        onClick={() => setScope(!room ? "all" : global ? "linked" : "current")}
      >
        <ChartColumn />
        {gt`Usage statistics`}
      </Button>
      {scope && (
        <Modal size="report" title={gt`Usage statistics`} close={() => setScope(null)}>
          <div className="@container grid min-w-0 grid-cols-1 gap-3 text-sm">
            <div className="grid grid-cols-1 gap-2 @sm:grid-cols-2">
              <div className="min-w-0">
                <Select value={scope} onValueChange={(value) => value && setScope(value)}>
                  <SelectTrigger aria-label={gt`Usage scope`}>
                    <SelectValue>{scopes[scope]}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup alignItemWithTrigger={false}>
                    {room && <SelectItem value="current">{scopes.current}</SelectItem>}
                    {room && global && <SelectItem value="linked">{scopes.linked}</SelectItem>}
                    <SelectItem value="all">{scopes.all}</SelectItem>
                  </SelectPopup>
                </Select>
              </div>
              <div className="min-w-0">
                <Select value={group} onValueChange={(value) => value && setGroup(value)}>
                  <SelectTrigger aria-label={gt`Group by`}>
                    <SelectValue>{groups[group]}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup alignItemWithTrigger={false}>
                    {Object.entries(groups).map(([key, label]) => (
                      <SelectItem key={key} value={key}>
                        {label}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </div>
            </div>
            <div className="text-pretty text-xs text-muted-foreground">
              {scope === "linked"
                ? gt`Includes all activity in the global chat and project chats while they’re linked.`
                : scope === "all"
                  ? gt`Includes archived collaboration chats and those in Trash.`
                  : gt`Only includes this chat. Assignments in other chats are excluded.`}
              <div>{gt`Only tokens reported by each Agent are counted. Total input includes cached tokens. Output includes reasoning tokens.`}</div>
            </div>
            <UsageReport key={scope} room={room} scope={scope} request={request} group={group} />
          </div>
        </Modal>
      )}
    </>
  );
}

function UsageReport({
  room,
  scope,
  request,
  group,
}: {
  room: string;
  scope: Scope;
  request: Request;
  group: UsageGroup;
}) {
  const gt = useGT();
  const [cursor, setCursor] = useState<{ before?: number }>({});
  const [page, setPage] = useState<Page & { cursor: typeof cursor; error?: string }>();
  const load = useEffectEvent((signal: AbortSignal, target: typeof cursor) => {
    void request({ room, scope, ...target }, signal).then((result) => {
      if (signal.aborted) return;
      const entries = target.before === undefined ? [] : (page?.entries ?? []);
      setPage(
        typeof result === "string"
          ? { cursor: target, entries, next: target.before ?? null, error: result }
          : { cursor: target, entries: entries.concat(result.entries), next: result.next },
      );
    });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- 仅在打开或翻页时查询，切换范围或关闭面板时取消旧请求。
  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal, cursor);
    return () => controller.abort();
  }, [cursor]);
  const pending = page?.cursor !== cursor;
  const next = page?.next ?? null;
  const entries = page?.entries ?? [];
  const { total, rows } = collaborationUsage(entries, group);
  return (
    <>
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <span role="status">
          {pending
            ? gt`Loading usage…`
            : next !== null
              ? gt`Incomplete totals. Runs loaded so far: ${{ n: entries.length }}.`
              : entries.length
                ? gt`Runs counted: ${{ n: entries.length }}`
                : !page?.error && gt`No runs yet`}
        </span>
        {!pending && page?.error && (
          <span role="alert" className="text-destructive-foreground">
            {page.error}
          </span>
        )}
        {next !== null && (
          <Button
            size="sm"
            variant="outline"
            disabled={pending}
            onClick={() => setCursor({ before: next })}
          >{gt`Load earlier records`}</Button>
        )}
        <Button
          size="icon-sm"
          variant="ghost-muted"
          className="ml-auto"
          aria-label={gt`Refresh usage`}
          disabled={pending}
          onClick={() => setCursor({})}
        >
          <RefreshCw />
        </Button>
      </div>
      {rows.length > 0 && (
        <>
          <div className="grid grid-cols-1 gap-2 rounded-lg bg-muted/50 p-3 @lg:grid-cols-[minmax(0,1fr)_minmax(0,3fr)] @lg:items-center">
            <div className="font-medium">
              {gt`Reported total`}
              {!!total.incomplete && (
                <div className="text-xs text-warning-foreground">{gt`Incomplete usage records: ${{ n: total.incomplete }}`}</div>
              )}
            </div>
            <Metrics stats={total} />
          </div>
          <UsageRows key={group} group={group} rows={rows} />
        </>
      )}
    </>
  );
}

function Metrics({ stats }: { stats: ReturnType<typeof collaborationUsage>["total"] }) {
  const gt = useGT();
  const locale = useLocale();
  return (
    <dl className="grid grid-cols-2 gap-2 tabular-nums @sm:grid-cols-4 @lg:text-right">
      {[
        [gt({ context: "Token usage metric" })`Uncached input`, stats.uncached],
        [gt`Total input`, stats.input],
        [
          gt`Cache hit rate`,
          stats.input === 0
            ? gt`No input`
            : stats.hitRate === null
              ? null
              : formatPercent(stats.hitRate, 1, locale),
        ],
        [gt`Output`, stats.output],
      ].map(([label, value]) => (
        <div key={label}>
          <dt className="text-xs text-muted-foreground">{label}</dt>
          <dd>
            {typeof value === "number" ? (
              <SharedTooltipTrigger
                label={value.toLocaleString(locale)}
                render={<span>{formatTokens(value, locale)}</span>}
              />
            ) : (
              (value ?? gt`Unknown`)
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function UsageRows({
  group,
  rows,
}: {
  group: UsageGroup;
  rows: ReturnType<typeof collaborationUsage>["rows"];
}) {
  const gt = useGT();
  const [limit, setLimit] = useState(40);
  return (
    <div className="divide-y">
      {rows.slice(0, limit).map(({ key, stats, entry, model, receipt }) => (
        <div
          key={JSON.stringify(key)}
          className="grid grid-cols-1 gap-2 p-3 @lg:grid-cols-[minmax(0,1fr)_minmax(0,3fr)] @lg:items-center"
        >
          <div className="min-w-0 [overflow-wrap:anywhere]">
            {group === "agent" ? (
              entry.name
            ) : group === "project" ? (
              entry.global ? (
                gt`Global chats`
              ) : (
                entry.project
              )
            ) : group === "turn" ? (
              <>
                {entry.name} · {model ?? gt`Model not reported`}
                <div className="text-xs text-muted-foreground">
                  {formatFullTimestamp(entry.created, "locale")} ·{" "}
                  {entry.global ? gt`Global chats` : entry.project} / {entry.title} #{entry.source}
                  {receipt && " · " + receipt.instanceId}
                </div>
              </>
            ) : (
              (key ?? gt`Model not reported`)
            )}
            {!!stats.incomplete && (
              <div className="text-xs text-warning-foreground">{gt`Incomplete usage`}</div>
            )}
          </div>
          <Metrics stats={stats} />
        </div>
      ))}
      {limit < rows.length && (
        <Button
          variant="ghost-muted"
          size="sm"
          onClick={() => setLimit(limit + 40)}
        >{gt`Show more`}</Button>
      )}
    </div>
  );
}
