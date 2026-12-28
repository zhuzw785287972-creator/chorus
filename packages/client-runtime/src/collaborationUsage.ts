import type { UsageEntry } from "@t3tools/contracts/collaboration";
import { formatUsageDay } from "@t3tools/shared/usageFormat";

export type UsageGroup = "agent" | "project" | "model" | "day" | "turn";
type Receipt = UsageEntry["receipts"][number];

function summarize(receipts: readonly (Receipt | null)[]) {
  let input: number | null = null;
  let output: number | null = null;
  let cached: number | null = 0;
  let incomplete = 0;
  for (const receipt of receipts) {
    const usage = receipt?.usage;
    if (!usage || usage.usageStatus === "unavailable") {
      incomplete++;
      continue;
    }
    const { inputTokens, outputTokens, cachedInputTokens } = usage;
    if (outputTokens !== undefined) output = (output ?? 0) + outputTokens;
    const cacheKnown =
      inputTokens !== undefined &&
      cachedInputTokens !== undefined &&
      cachedInputTokens <= inputTokens;
    if (inputTokens !== undefined) {
      input = (input ?? 0) + inputTokens;
      // 缓存未回报时，不能把这部分输入全部算作未命中。
      if (!cacheKnown) cached = null;
      else if (cached !== null) cached += cachedInputTokens;
    }
    if (usage.usageStatus === "partial" || !cacheKnown) incomplete++;
  }
  return {
    input,
    output,
    incomplete,
    uncached: input !== null && cached !== null ? input - cached : null,
    hitRate: input && cached !== null ? cached / input : null,
  };
}

export function collaborationUsage(entries: readonly UsageEntry[], group: UsageGroup) {
  const seen = new Set<string>();
  const calendar = new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const turns = entries.flatMap((entry) => {
    const receipts = entry.receipts.length ? entry.receipts : [null];
    return receipts.flatMap((receipt) => {
      if (receipt && (seen.has(receipt.id) || receipt.usage?.localCommand)) return [];
      if (receipt) seen.add(receipt.id);
      const model = receipt?.model ?? (receipt?.usage?.models?.join("、") || null);
      return [{ entry, receipt, model }];
    });
  });
  const groups = Map.groupBy(turns, ({ entry, receipt, model }) => {
    switch (group) {
      case "agent":
        return entry.person;
      case "project":
        return entry.global ? null : entry.projectId;
      case "model":
        return model;
      case "day":
        return formatUsageDay(calendar, Date.parse(entry.created));
      case "turn":
        return receipt ? "turn:" + receipt.id : "execution:" + entry.id;
    }
  });
  return {
    total: summarize(turns.map((turn) => turn.receipt)),
    rows: Array.from(groups, ([key, items]) => ({
      key,
      ...items[0]!,
      stats: summarize(items.map((turn) => turn.receipt)),
    })),
  };
}
