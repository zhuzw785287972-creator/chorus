import { useDebouncedValue } from "@tanstack/react-pacer";
import { useGT, useMessages } from "gt-react";
import { MessageSquare, MessagesSquare } from "lucide-react";
import { useState, useEffect, useEffectEvent } from "react";
import { useAtomCommand } from "../../state/use-atom-command";
import { atomCommandFailureMessage } from "@t3tools/client-runtime/state/runtime";
import { serverEnvironment } from "../../state/server";
import { Command, CommandInput, CommandItem, CommandList } from "../ui/command";
import { useCompany } from "./Workspace";

export function RoomSearch() {
  const gt = useGT();
  const { environmentId, data, projects, selectRoom, search, setSearch } = useCompany();
  const term = search.trim();
  const [query] = useDebouncedValue(term, { wait: 220 });
  const [pages, setPages] = useState<number[]>([]);
  const before = pages.at(-1);
  const command = useAtomCommand(serverEnvironment.collaborationSearch, { reportFailure: false });
  const messages = useMessages();
  type Result = Awaited<ReturnType<typeof command>>;
  const [found, setFound] = useState<{ key: string; result: Result } | null>(null);
  const key = JSON.stringify([environmentId, term, before]);
  const load = useEffectEvent((signal: AbortSignal, requestKey: string, keyword: string) => {
    if (!environmentId || !keyword || term !== keyword) return;
    void command(
      { environmentId, input: { query: keyword, ...(before && { before }) } },
      { signal },
    ).then((result) => {
      if (!signal.aborted) setFound({ key: requestKey, result });
    });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- 搜索使用需要权限的原生命令，切换关键词或页码时取消旧请求。
  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal, key, query);
    return () => controller.abort();
  }, [key, query]);
  const result = found?.key === key ? found.result : null;
  const hits = result?._tag === "Success" ? result.value : null;
  const error = result?._tag === "Failure" ? atomCommandFailureMessage(result, messages) : null;
  const isPending = !result;
  const keyword = term.toLowerCase();
  const rooms = new Map(data?.rooms.filter((r) => !r.deleted).map((r) => [r.id, r]));
  const projectsById = new Map(projects.map((p) => [String(p.id), p.title]));
  const results = before
    ? []
    : [...rooms.values()].filter(
        (r) =>
          r.title.toLowerCase().includes(keyword) ||
          (r.global ? gt`全局对话` : projectsById.get(r.projectId))
            ?.toLowerCase()
            .includes(keyword),
      );
  const busy = term && (term !== query || isPending);
  return (
    <Command
      mode="none"
      value={search}
      onValueChange={(x) => {
        setPages([]);
        setSearch(x);
      }}
      aria-label={gt`搜索会话`}
    >
      <CommandInput autoFocus maxLength={200} placeholder={gt`搜索会话、项目或消息`} />
      <CommandList className="max-h-[min(56dvh,28rem)] overflow-y-auto">
        {results.map((r) => (
          <CommandItem key={r.id} value={r.id} onClick={() => selectRoom(r.id)}>
            <MessageSquare size={16} />
            <span className="min-w-0 truncate">{r.title}</span>
            <small className="ml-auto text-muted-foreground">
              {r.archived && gt`已归档 · `}
              {r.global ? gt`全局对话` : projectsById.get(r.projectId)}
            </small>
          </CommandItem>
        ))}
        {!!pages.length && (
          <CommandItem
            value="prev"
            onClick={() => setPages(pages.slice(0, -1))}
          >{gt`上一页`}</CommandItem>
        )}
        {hits?.slice(0, 40).map((hit) => {
          const room = rooms.get(hit.room);
          return (
            room && (
              <CommandItem
                key={hit.seq}
                value={"msg-" + hit.seq}
                onClick={() => selectRoom(hit.room, hit.seq)}
              >
                <MessagesSquare size={16} />
                <span className="min-w-0">
                  <small className="block truncate text-muted-foreground">
                    {room.archived && gt`已归档 · `}
                    {room.title} · {hit.name}
                  </small>
                  <span className="line-clamp-2 whitespace-normal break-words">{hit.excerpt}</span>
                </span>
              </CommandItem>
            )
          );
        })}
        {hits?.[40] && (
          <CommandItem
            value="next"
            onClick={() => setPages([...pages, hits[39]!.seq])}
          >{gt`下一页`}</CommandItem>
        )}
        {(busy || error || (!results.length && !hits?.length)) && (
          <div className="p-4 text-center text-sm text-muted-foreground">
            {busy ? gt`正在搜索消息…` : (error ?? gt`没有匹配的会话或消息`)}
          </div>
        )}
      </CommandList>
    </Command>
  );
}
