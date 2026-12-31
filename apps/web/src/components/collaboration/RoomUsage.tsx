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
  const scopes = { current: gt`当前会话`, linked: gt`当前会话及关联派工`, all: gt`所有会话` };
  const [group, setGroup] = useState<UsageGroup>("agent");
  const groups = {
    agent: gt`按 Agent`,
    project: gt`按项目`,
    model: gt`按模型`,
    day: gt`按日期`,
    turn: gt`每轮详情`,
  };
  return (
    <>
      <Button
        size="sm"
        variant="ghost-muted"
        onClick={() => setScope(!room ? "all" : global ? "linked" : "current")}
      >
        <ChartColumn />
        {gt`用量统计`}
      </Button>
      {scope && (
        <Modal size="report" title={gt`用量统计`} close={() => setScope(null)}>
          <div className="@container grid min-w-0 grid-cols-1 gap-3 text-sm">
            <div className="grid grid-cols-1 gap-2 @sm:grid-cols-2">
              <div className="min-w-0">
                <Select value={scope} onValueChange={(value) => value && setScope(value)}>
                  <SelectTrigger aria-label={gt`统计范围`}>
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
                  <SelectTrigger aria-label={gt`分组方式`}>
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
                ? gt`含当前全局对话和项目会话在本次关联期间的全部活动。`
                : scope === "all"
                  ? gt`含已归档和回收站中的协作会话。`
                  : gt`仅统计当前会话，不含其他会话的派工。`}
              <div>{gt`仅计各 Agent 自身回报的 Token。总输入含缓存，输出含推理。`}</div>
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
            ? gt`正在读取用量…`
            : next !== null
              ? gt`统计未完成，仅含已加载的 ${{ n: entries.length }} 次执行。`
              : entries.length
                ? gt`已统计 ${{ n: entries.length }} 次执行`
                : !page?.error && gt`暂无执行记录`}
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
          >{gt`加载更早记录`}</Button>
        )}
        <Button
          size="icon-sm"
          variant="ghost-muted"
          className="ml-auto"
          aria-label={gt`刷新用量`}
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
              {gt`已回报合计`}
              {!!total.incomplete && (
                <div className="text-xs text-warning-foreground">{gt`${{ n: total.incomplete }} 条用量不完整`}</div>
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
        [gt`未缓存输入`, stats.uncached],
        [gt`总输入`, stats.input],
        [
          gt`缓存命中率`,
          stats.input === 0
            ? gt`无输入`
            : stats.hitRate === null
              ? null
              : formatPercent(stats.hitRate, 1, locale),
        ],
        [gt`输出`, stats.output],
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
              (value ?? gt`未知`)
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
                gt`全局对话`
              ) : (
                entry.project
              )
            ) : group === "turn" ? (
              <>
                {entry.name} · {model ?? gt`模型未回报`}
                <div className="text-xs text-muted-foreground">
                  {formatFullTimestamp(entry.created, "locale")} ·{" "}
                  {entry.global ? gt`全局对话` : entry.project} / {entry.title} #{entry.source}
                  {receipt && " · " + receipt.instanceId}
                </div>
              </>
            ) : (
              (key ?? gt`模型未回报`)
            )}
            {!!stats.incomplete && (
              <div className="text-xs text-warning-foreground">{gt`用量不完整`}</div>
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
        >{gt`显示更多`}</Button>
      )}
    </div>
  );
}
