import type { CollaborationState, Execution } from "@t3tools/contracts/collaboration";

export function indexGroupMessages(data: CollaborationState) {
  const messages = new Map((data.relatedMessages ?? []).map((m) => [m.seq, m]));
  const positions = new Map<number, number>();
  data.messages.forEach((m, index) => {
    messages.set(m.seq, m);
    positions.set(m.seq, index);
  });

  // 展示和引用用本地消息序号，确认始终保留原项目的方案序号与摘要。
  const plans = new Map(data.plans.map((p) => [p.seq, p]));
  const relays = new Map<number, NonNullable<CollaborationState["relays"]>[number]>();
  for (const relay of data.relays ?? []) {
    if (relay.origin !== data.room) continue;
    relays.set(relay.seq, relay);
    if (relay.plan) plans.set(relay.seq, relay.plan);
  }
  const pending = [...plans]
    .filter(([, p]) => !p.approval && !p.revoked && !p.replacedBy)
    .map(([seq, plan]) => ({ seq, plan }));
  const approvalTarget = (quote?: number) => {
    if (quote !== undefined) return pending.find((item) => item.seq === quote)?.plan;
    const only = pending.length === 1 ? pending[0] : undefined;
    if (!only || (only.plan.room !== data.room && data.messages.at(-1)?.seq !== only.seq)) return;
    return only.plan;
  };

  const threads = new Map<string, string>();
  const current = new Set<string>();
  const firstByPerson = new Map<string, string>();
  const byPerson = new Map<string, string | null>();
  for (const t of data.workThreads) {
    threads.set(t.threadId, t.person);
    if (!firstByPerson.has(t.person)) firstByPerson.set(t.person, t.threadId);
    if (t.current) {
      current.add(t.threadId);
      byPerson.set(t.person, t.threadId);
    }
  }
  const byResult = new Map<number, Execution>();
  const jobs = new Map<number, Execution[]>();
  const running: Execution[] = [];
  for (const x of data.executions) {
    if (x.result !== null) byResult.set(x.result, x);
    if (x.mode !== "supervisor") {
      const batch = jobs.get(x.source);
      if (batch) batch.push(x);
      else jobs.set(x.source, [x]);
    }
    if (x.threadId && current.has(x.threadId)) byPerson.set(x.person, x.threadId);
    if (x.state === "running" || x.state === "queued") running.push(x);
  }
  // 成员入口优先本轮派工。尚未取得回执时不跳到上次的工作会话。
  for (let i = running.length - 1; i >= 0; i--) {
    const run = running[i]!;
    byPerson.set(run.person, run.threadId);
  }
  const workThread = (person: string, seq?: number) => {
    if (seq === undefined) return byPerson.get(person);
    const run = byResult.get(seq);
    // 早期消息没有执行记录，对应员工加入群聊时的第一个会话。
    return run?.person === person ? run.threadId : firstByPerson.get(person);
  };
  return {
    messages,
    positions,
    threads,
    workThread,
    running,
    jobs,
    byResult,
    byId: new Map(data.executions.map((x) => [x.id, x])),
    profiles: new Map(data.profiles.map((p) => [p.id, p])),
    updates: new Map(data.updates.map((u) => [u.seq, u])),
    plans,
    relays,
    pending,
    approvalTarget,
    inbox: new Set(data.inbox),
  };
}
