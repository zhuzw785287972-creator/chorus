import { collaborationUsage, type UsageGroup } from "@t3tools/client-runtime/collaboration-usage";
import { atomCommandFailureMessage } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { UsageEntry } from "@t3tools/contracts/collaboration";
import { formatPercent } from "@t3tools/shared/usageFormat";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useEffectEvent, useState } from "react";
import { View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { ChatSheet } from "./ChatUI";
import type { Conversation } from "./chatTypes";

type Scope = "linked" | "current" | "all";
export function ChatUsage({
  room,
  environmentId,
  close,
}: {
  room: Conversation;
  environmentId: EnvironmentId;
  close: () => void;
}) {
  const gt = useGT();
  const [scope, setScope] = useState<Scope>(!room.id ? "all" : room.global ? "linked" : "current");
  const scopes: Record<Scope, string> = {
    current: gt`Current chat`,
    linked: gt`Include linked work`,
    all: gt`All chats`,
  };
  return (
    <ChatSheet title={gt`Token usage`} close={close} height="80%">
      {room.id ? (
        <View className="mb-3 flex-row flex-wrap gap-2">
          {(["current", "linked", "all"] as const)
            .filter((s) => s !== "linked" || room.global)
            .map((s) => (
              <Button
                key={s}
                size="compact"
                tone={scope === s ? "primary" : "secondary"}
                label={scopes[s]}
                onPress={() => setScope(s)}
              />
            ))}
        </View>
      ) : null}
      <UsageList key={scope} scope={scope} room={room.id} environmentId={environmentId} />
    </ChatSheet>
  );
}

function UsageList({
  scope,
  room,
  environmentId,
}: {
  scope: Scope;
  room: string;
  environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const messages = useMessages();
  const command = useAtomCommand(serverEnvironment.collaborationUsage, { reportFailure: false });
  const [cursor, setCursor] = useState<{ before?: number }>({});
  const [page, setPage] = useState<{
    cursor: typeof cursor;
    entries: readonly UsageEntry[];
    next: number | null;
    error?: string;
  }>();
  const [group, setGroup] = useState<UsageGroup>("agent");
  const [limit, setLimit] = useState(40);
  const load = useEffectEvent((signal: AbortSignal, target: typeof cursor) => {
    void command({ environmentId, input: { room, scope, ...target } }, { signal }).then(
      (result) => {
        if (signal.aborted) return;
        const entries = target.before === undefined ? [] : (page?.entries ?? []);
        setPage(
          result._tag === "Failure"
            ? {
                cursor: target,
                entries,
                next: target.before ?? null,
                error: atomCommandFailureMessage(result, messages),
              }
            : {
                cursor: target,
                entries: entries.concat(result.value.entries),
                next: result.value.next,
              },
        );
      },
    );
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Closing or changing scope cancels the native usage request.
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal, cursor);
    return () => controller.abort();
  }, [cursor]);
  const pending = page?.cursor !== cursor;
  const { rows, total } = collaborationUsage(page?.entries ?? [], group);
  const groups = {
    agent: gt`Agent`,
    project: gt`Project`,
    model: gt`Model`,
    day: gt`Date`,
    turn: gt`Per turn`,
  };
  const metrics = (stats: typeof total) => (
    <View className="flex-row flex-wrap gap-y-2">
      {[
        [gt`Input`, stats.input],
        [gt`Output`, stats.output],
        [gt`Uncached input`, stats.uncached],
        [gt`Cache hit rate`, stats.hitRate === null ? null : formatPercent(stats.hitRate)],
      ].map(([label, value]) => (
        <View key={String(label)} className="w-1/2">
          <Text className="text-xs text-foreground-muted">{label}</Text>
          <Text selectable className="font-t3-medium text-base tabular-nums">
            {value?.toLocaleString() ?? gt`Unknown`}
          </Text>
        </View>
      ))}
    </View>
  );
  return (
    <View className="gap-3 pb-3">
      <View className="flex-row items-center justify-between gap-1">
        <Text className="shrink text-sm text-foreground-muted">
          {pending
            ? gt`Loading…`
            : (page?.error ??
              (page?.next != null
                ? gt`Partial totals for loaded turns`
                : rows.length
                  ? gt`Reported usage`
                  : gt`No usage reported yet`))}
        </Text>
        <Button
          size="compact"
          tone="text"
          label={gt`Refresh`}
          disabled={pending}
          onPress={() => {
            setLimit(40);
            setCursor({});
          }}
        />
      </View>
      {rows.length > 0 ? (
        <View className="gap-2 rounded-2xl bg-subtle p-4">
          {metrics(total)}
          {total.incomplete > 0 ? (
            <Text className="text-xs text-foreground-muted">{gt`Incomplete usage reports: ${{ count: total.incomplete }}`}</Text>
          ) : null}
        </View>
      ) : null}
      <View className="flex-row flex-wrap gap-1">
        {(["agent", "model", "project", "day", "turn"] as const).map((s) => (
          <Button
            size="compact"
            tone={group === s ? "primary" : "text"}
            key={s}
            label={groups[s]}
            onPress={() => {
              setLimit(40);
              setGroup(s);
            }}
          />
        ))}
      </View>
      {rows.slice(0, limit).map(({ key, stats, entry, model }) => (
        <View key={JSON.stringify(key)} className="gap-2 border-t border-border py-2">
          <Text className="font-t3-medium">
            {group === "agent"
              ? entry.name
              : group === "project"
                ? entry.global
                  ? gt`Global chat`
                  : entry.project
                : group === "turn"
                  ? [entry.name, model, entry.title, new Date(entry.created).toLocaleString()]
                      .filter(Boolean)
                      .join(" · ")
                  : (key ?? gt`Unknown`)}
          </Text>
          {metrics(stats)}
        </View>
      ))}
      {rows.length > limit ? (
        <Button label={gt`Show more`} onPress={() => setLimit(limit + 40)} />
      ) : null}
      {page?.next != null ? (
        <Button
          label={gt`Load earlier records`}
          disabled={pending}
          onPress={() => {
            if (page.next != null) setCursor({ before: page.next });
          }}
        />
      ) : null}
    </View>
  );
}
