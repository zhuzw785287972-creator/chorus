import { type M, msg } from "gt-i18n";
import type { Root } from "mdast";
import {
  collaborationErrorCopy,
  collaborationNotice,
  snapshotErrors,
  snapshotLimitError,
} from "./errors/collaboration.ts";
export { collaborationNotice } from "./errors/collaboration.ts";
export { createChatDraftSync } from "./chatDraftSync.ts";
import type { ProjectGroup } from "./state/projectGrouping.ts";
import { resolveThreadListSection } from "./state/threadList.ts";
import { RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { EnvironmentProject } from "./state/models.ts";
import {
  briefAttachmentError,
  briefSnapshotText,
  snapshotLengthError,
  type CollaborationState,
  type Execution,
  type Profile,
} from "@t3tools/contracts/collaboration";

// 只对原有的「输入 | 预期」验收格式分栏，其他内容按原文显示。
export function planExamples(acceptance: string) {
  const lines = acceptance.trim().split(/\r?\n/u);
  if (lines.length < 2 || lines.length > 3) return;
  const examples: { label: string; expected: string }[] = [];
  for (const line of lines) {
    const [label, expected, extra] = line.split(/\s+\|\s+/u);
    if (!label || !expected || extra !== undefined || label.length > 12 || expected.length > 12)
      return;
    if (examples.some((item) => item.label === label)) return;
    examples.push({ label, expected });
  }
  return examples;
}

// 仅转换回报里明确标出结果的双列表格，普通表格、链接和代码仍走原生 Markdown。
export function parseDeliveryRows(body: string, parse: (body: string) => Root) {
  if (!body.includes("|") || !/[✓✔✅✗✘❌]/u.test(body)) return;
  const lines = body.split(/\r?\n/u);
  const tables = parse(body).children.filter((n) => n.type === "table");
  const table = tables[0];
  if (tables.length !== 1 || !table?.position || table.children.length < 2) return;
  const rows = [];
  for (const row of table.children) {
    if (row.children.length !== 2) return;
    const cells = row.children.map((cell) => {
      const value = cell.children[0];
      return value?.type === "text" && cell.children.length === 1 ? value.value.trim() : "";
    });
    const [label, value] = cells;
    if (!label || !value) return;
    if (rows.length && !/[✓✔✅✗✘❌]\uFE0F?$/u.test(value)) return;
    rows.push([label, value]);
  }
  const { start, end } = table.position;
  return {
    before: lines
      .slice(0, start.line - 1)
      .join("\n")
      .trim(),
    headers: rows[0],
    rows: rows.slice(1),
    after: lines.slice(end.line).join("\n").trim(),
  };
}

// 保留明确标注的结果，长表格继续使用原生 Markdown 布局。
export function resultSummary(report: ReturnType<typeof parseDeliveryRows>) {
  if (
    !report?.headers ||
    report.rows.length > 3 ||
    report.headers.some((title) => title.length > 12)
  )
    return;
  const items: { label: string; description: string; passed: boolean }[] = [];
  for (const [label, value] of report.rows) {
    const marker = value?.match(/([✓✔✅✗✘❌])\uFE0F?$/u)?.[1];
    if (!label || !value || !marker || label.length > 12 || value.length > 14) return;
    if (items.some((item) => item.label === label)) return;
    items.push({
      label,
      description: value.slice(0, value.lastIndexOf(marker)).trimEnd(),
      passed: /[✓✔✅]/u.test(marker),
    });
  }
  return {
    columns: report.headers.join(" · "),
    items,
    passed: items.filter((item) => item.passed).length,
  };
}

export function chatSnapshotFileError(file: Parameters<typeof briefAttachmentError>[0]) {
  return briefAttachmentError(file, snapshotErrors);
}

export async function validateChatSnapshotFiles<FileType extends { name: string }>(
  files: readonly FileType[],
  prompt: string,
  bytes: (file: FileType) => Promise<ArrayBuffer | Uint8Array>,
) {
  const snapshots = [];
  for (const file of files) {
    const error = msg("This recipient only accepts UTF-8 text files. Check the file encoding.");
    try {
      const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
        await bytes(file),
      );
      if (text.includes("\0")) return error;
      snapshots.push({ name: file.name, text });
    } catch {
      return error;
    }
  }
  return snapshotLengthError(briefSnapshotText(prompt, snapshots).length)
    ? snapshotLimitError
    : null;
}

export function workReplyThread(
  data:
    | {
        messages: readonly Pick<
          CollaborationState["messages"][number],
          "workRequest" | "seq" | "recipient"
        >[];
        executions: readonly Pick<Execution, "source" | "person" | "threadId">[];
      }
    | null
    | undefined,
  request: string | undefined,
) {
  const follow = request ? data?.messages.find((m) => m.workRequest === request) : undefined;
  return follow
    ? data?.executions.find(
        (x) => x.source === follow.seq && x.person === follow.recipient && x.threadId,
      )?.threadId
    : null;
}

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
  // 交付入口跟随原方案的汇总消息。同群并行方案不按时间或文案猜测归属。
  const results = new Map<number, number>();
  for (const [seq, x] of byResult) {
    if (
      x.mode === "supervisor" &&
      x.state === "ended" &&
      x.plan &&
      !jobs.has(seq) &&
      positions.has(seq)
    )
      results.set(x.plan, seq);
  }
  for (const [seq, r] of relays) {
    if (r.kind === "reply" && r.resultOf && positions.has(seq)) results.set(r.resultOf, seq);
  }
  const deliveries = new Map<number, number>();
  for (const [seq, p] of plans) {
    if (!p.approval) continue;
    const result = results.get(p.seq);
    const matches = result && (p.room === data.room || relays.get(result)?.room === p.room);
    deliveries.set(matches ? result : seq, seq);
  }
  const workThread = (person: string, seq?: number) => {
    if (seq === undefined) return byPerson.get(person);
    const run = byResult.get(seq);
    // 早期消息没有执行记录，对应员工加入群聊时的第一个会话。
    return run?.person === person ? run.threadId : firstByPerson.get(person);
  };
  const liveReplies = data.liveReplies
    ? running.flatMap((run) =>
        run.state === "running" && run.runId && run.threadId && current.has(run.threadId)
          ? [{ run, input: { room: data.room, execution: run.id, runId: run.runId } }]
          : [],
      )
    : [];
  const room = data.rooms.find((item) => item.id === data.room);
  const last = data.messages.at(-1);
  const reply = last && byResult.get(last.seq);
  const model = room?.model ?? data.profiles.find((p) => p.id === room?.manager)?.model;
  const sent = reply?.sent ?? reply?.requested;
  const suggestionThread =
    room &&
    !room.archived &&
    !room.deleted &&
    last?.author === room.manager &&
    reply?.mode === "supervisor" &&
    reply.state === "ended" &&
    reply.person === room.manager &&
    reply.threadId &&
    reply.runId &&
    current.has(reply.threadId) &&
    !jobs.has(last.seq) &&
    !running.length &&
    !data.active.includes(data.room) &&
    !data.inbox.length &&
    !data.linkedExecutions?.length &&
    !data.linkedInboxes?.length &&
    sent?.instanceId === model?.instanceId &&
    sent?.model === model?.model
      ? {
          id: ThreadId.make(reply.threadId),
          latestRun: {
            runId: RunId.make(reply.runId),
            status: "completed" as const,
            startedAt: reply.created,
          },
        }
      : undefined;
  const updates = new Map(data.updates.map((u) => [u.seq, u]));
  const messageText = (line: CollaborationState["messages"][number], resolve: M) => {
    if (line.author === "system") return chatSystemNotice(line.body, resolve).text;
    const relay = relays.get(line.seq);
    if (relay?.kind === "routed") return routedChatMessage(line.body, resolve);
    // 按操作记录确认自动消息的身份，不按用户输入的关键词判断。
    if (line.author === "user" && !line.edits?.length && !line.copied) {
      const plan = line.quote === null ? undefined : plans.get(line.quote);
      const target = relay?.target ?? line.seq;
      if (plan && (plan.approval === target || plan.revoked === target)) {
        const { title, version } = plan;
        if (plan.approval === target)
          return resolve(
            msg`Approved “${{ title }}” v${{ version }}. Start development within the scope of this version only.`,
          );
        return plan.approval !== null
          ? resolve(msg`Revoked development approval for “${{ title }}” v${{ version }}.`)
          : resolve(msg`Canceled proposal “${{ title }}” v${{ version }}.`);
      }
      if (updates.get(line.seq)?.kind === "stop") {
        const name = /^@(.+) 停止本轮运行。$/u.exec(line.body)?.[1];
        if (name) return resolve(msg`@${{ name }} Stop this turn.`);
      }
    }
    return displayBody(line);
  };
  return {
    liveReplies,
    suggestionThread,
    messageText,
    authorLabel(line: CollaborationState["messages"][number], resolve: M) {
      if (line.author === "user") return resolve(msg("Me"));
      if (line.author === "system")
        return resolve(msg({ context: "Author of an automated chat notice" })`System`);
      return line.name;
    },
    messages,
    positions,
    threads,
    currentThreads: current,
    workThread,
    running,
    jobs,
    byResult,
    byId: new Map(data.executions.map((x) => [x.id, x])),
    profiles: new Map(data.profiles.map((p) => [p.id, p])),
    updates,
    plans,
    deliveries,
    relays,
    pending,
    approvalTarget,
    inbox: new Set(data.inbox),
  };
}

// 只在展示时解析服务端生成的群通知，原文仍用于历史记录和成员匹配。
export function chatSystemNotice(body: string, resolve: M): { text: string; invited?: string } {
  const invitation = /^(?:(.+?) 邀请|你邀请) (.+) 加入群聊$/u.exec(body);
  const name = invitation?.[2];
  if (name) {
    const inviter = invitation?.[1];
    return {
      invited: name,
      text: inviter
        ? resolve(msg`${{ inviter }} invited ${{ name }} to the group chat`)
        : resolve(msg`You invited ${{ name }} to the group chat`),
    };
  }
  const removed = /^你将 (.+) 移出群聊$/u.exec(body)?.[1];
  if (removed) return { text: resolve(msg`You removed ${{ name: removed }} from the group chat`) };
  const updated = /^你更新了 (.+) 的资料范围，下次使用新会话。$/u.exec(body)?.[1];
  if (updated)
    return {
      text: resolve(
        msg`You updated access for ${{ name: updated }}. Their next assignment will start a new session.`,
      ),
    };
  const [, agent, failure] = /^(.+)未能交付：(.+)$/u.exec(body) ?? [];
  if (agent && failure) {
    const reason = collaborationNotice(failure, resolve);
    return { text: resolve(msg`${{ name: agent }} couldn’t deliver: ${{ reason }}`) };
  }
  // 多人派工的失败回执由服务端按姓名合并，未知内容保留原文。
  if (body.includes("：")) {
    const parts = body.split("；").map((part) => {
      const [, person, detail] = /^(.+?)：(.+)$/u.exec(part) ?? [];
      const reason = detail && collaborationErrorCopy(detail);
      return person && reason
        ? resolve(msg`${{ name: person }}: ${{ reason: resolve(reason) }}`)
        : part;
    });
    return { text: parts.join("；") };
  }
  return { text: collaborationNotice(body, resolve) };
}

export function routedChatMessage(body: string, resolve: M) {
  const created = /^已新建项目会话「(.+)」并转交需求。$/u.exec(body)?.[1];
  if (created)
    return resolve(msg`Created project chat “${{ name: created }}” and forwarded your request.`);
  const linked = /^已将补充要求转交原会话「(.+)」。$/u.exec(body)?.[1];
  return linked ? resolve(msg`Forwarded your follow-up to “${{ name: linked }}”.`) : body;
}

export function displayBody(m: CollaborationState["messages"][number]) {
  const latest = m.edits?.at(-1);
  if (!latest) return m.body;
  const original = m.originalText;
  return (
    (original && m.body.endsWith(original) ? m.body.slice(0, -original.length) : "") + latest.text
  );
}

type Person = { readonly id: string; readonly name: string };
const separator = /^[\s,，、:：]+/u;

export function memberAt<T extends Person>(text: string, members: readonly T[]) {
  return members.find(
    (p) =>
      text.startsWith("@" + p.name) &&
      (text.length === p.name.length + 1 || separator.test(text.slice(p.name.length + 1))),
  );
}

// 只认消息开头连续的收件人，引用、代码和正文里的 @ 不会触发派工。
export function roomRecipients<T extends Person>(text: string, byName: readonly T[]) {
  const recipients: T[] = [];
  let body = text.trimStart();
  while (body.startsWith("@")) {
    const found = memberAt(body, byName);
    if (!found) break;
    if (!recipients.some((p) => p.id === found.id)) recipients.push(found);
    body = body.slice(1 + found.name.length).replace(separator, "");
  }
  return { recipients, body, start: text.length - body.length };
}

type Room = CollaborationState["rooms"][number];

// 服务端保留原始标题，只有尚未命名的会话跟随当前客户端语言。
export function localizeChatTitles(state: CollaborationState, resolve: M): CollaborationState {
  if (!state.rooms.some((room) => room.defaultTitle)) return state;
  const title = resolve(msg("New chat"));
  return {
    ...state,
    rooms: state.rooms.map((room) => (room.defaultTitle ? { ...room, title } : room)),
  };
}

// 每个连接单独记住已观察的序号。派工期间保留最新回报，待群聊空闲再提醒。
export function createRoomAlerts() {
  const seen = new Map<string, number>();
  let ready = false;
  return ({ rooms, active }: Pick<CollaborationState, "rooms" | "active">) => {
    const alerts: Room[] = [];
    for (const room of rooms) {
      const seq = room.lastSeq ?? 0;
      if (seq <= (seen.get(room.id) ?? 0)) continue;
      if (
        ready &&
        room.lastAlert &&
        room.unread &&
        !room.deleted &&
        !room.archived &&
        !room.done &&
        !(
          room.snoozedUntil &&
          (!room.lastAt || Date.parse(room.snoozedUntil) > Date.parse(room.lastAt))
        )
      ) {
        if (room.lastAlert === "reply" && active.includes(room.id)) continue;
        alerts.push(room);
      }
      seen.set(room.id, seq);
    }
    ready = true;
    return alerts;
  };
}

export function showsRoomAlert(data: Pick<CollaborationState, "room" | "relays">, target: Room) {
  return (
    data.room === target.id ||
    !!data.relays?.some((r) => r.seq === target.lastSeq && r.room === data.room)
  );
}

export function projectTargets(
  projects: readonly EnvironmentProject[],
  rooms: readonly Room[],
  origin: string,
  manager: string,
  selected: string | undefined,
) {
  const available = projects.filter((p) => !p.archivedAt && !p.isScratch);
  const byId = new Map<string, EnvironmentProject>(projects.map((p) => [p.id, p]));
  const linked: { room: Room; project: EnvironmentProject }[] = [];
  const choices = new Map<string, Room[]>();
  for (const r of rooms) {
    const p = byId.get(r.projectId);
    if (!p || p.isScratch || r.global || r.deleted || r.manager !== manager) continue;
    if (origin && r.origin === origin) linked.push({ room: r, project: p });
    else if (!r.origin && !r.archived && !p.archivedAt) {
      const list = choices.get(p.id);
      if (list) list.push(r);
      else choices.set(p.id, [r]);
    }
  }
  const target = linked.find(
    ({ room, project }) => room.id === selected && !room.archived && !project.archivedAt,
  );
  return { available, linked, choices, target };
}

export function defaultFace(p: Profile) {
  if (p.avatar) return p.avatar;
  if (p.lead) return 1;
  const role = p.name + p.role;
  if (/测试|质量|验收/.test(role)) return 8;
  if (/评审|审核/.test(role)) return 6;
  if (/前端/.test(role)) return 4;
  if (/后端|java/i.test(role)) return 5;
  if (/调查|bug/i.test(role)) return 9;
  if (/接口|设计师\s*2/.test(role)) return 3;
  if (/设计|方案/.test(role)) return 2;
  return 7;
}

export function recentGlobalChat(rooms: readonly Room[], recent?: string | null) {
  const available = rooms.filter((room) => room.global && !room.archived && !room.deleted);
  return (
    available.find((room) => room.id === recent) ??
    available.reduce<Room | undefined>(
      (latest, room) => (!latest || (room.lastAt ?? "") > (latest.lastAt ?? "") ? room : latest),
      undefined,
    )
  );
}

export function conversationList(
  rooms: readonly Room[],
  projects: readonly EnvironmentProject[],
  query: string,
  projectGroups?: readonly ProjectGroup[],
) {
  const search = query.trim().toLowerCase();
  const matches = (label: string) => label.toLowerCase().includes(search);
  const groups = new Map<string, { title: string; rooms: Room[]; canCreate: boolean }>();
  const representative = new Map<string, string>();
  if (projectGroups) {
    for (const group of projectGroups) {
      const id = group.representative.id;
      for (const ref of group.memberProjectRefs) representative.set(ref.projectId, id);
      groups.set(id, { title: group.label, rooms: [], canCreate: !group.archived });
    }
  } else
    for (const project of projects) {
      if (!project.isScratch)
        groups.set(project.id, { title: project.title, rooms: [], canCreate: !project.archivedAt });
    }
  const global: Room[] = [];
  const visible = rooms
    .filter((r) => !r.deleted && !r.archived)
    .sort(
      (a, b) =>
        Number(!!b.pinned) - Number(!!a.pinned) || (b.lastAt ?? "").localeCompare(a.lastAt ?? ""),
    );
  for (const room of visible) {
    if (room.global) {
      if (matches(room.title)) global.push(room);
    } else {
      const id = representative.get(room.projectId) ?? room.projectId;
      let group = groups.get(id);
      if (!group) {
        group = { title: "", rooms: [], canCreate: false };
        groups.set(id, group);
      }
      if (matches(room.title) || matches(group.title) || (!!room.group && matches(room.group)))
        group.rooms.push(room);
    }
  }
  return {
    global,
    groups: [...groups].filter(([, g]) => g.rooms.length || (g.canCreate && matches(g.title))),
  };
}

export function chatMembers(data: Pick<CollaborationState, "members" | "profiles">, room: Room) {
  const profiles = new Map(data.profiles.map((p) => [p.id, p]));
  return [
    ...new Set([
      room.manager,
      ...data.members.filter((m) => m.room === room.id).map((m) => m.person),
    ]),
  ].flatMap((id) => profiles.get(id) ?? []);
}

// 同一条群聊需求可唤醒助理多轮，只展示上次派工收到的实际回报。
export function workReports(
  jobs: readonly Execution[],
  group: ReturnType<typeof indexGroupMessages>,
) {
  const previous = new Map<number, Execution>();
  const reports = new Map<string, { person: string; name: string; body: string }[]>();
  for (const job of jobs) {
    if (job.mode !== "supervisor") continue;
    const prior = previous.get(job.source);
    previous.set(job.source, job);
    if (!prior?.result || job.replaces) continue;
    const replies = (group.jobs.get(prior.result) ?? []).flatMap((task) => {
      const message = task.result && group.messages.get(task.result);
      return task.parent === prior.id && message && message.author === task.person
        ? [{ person: task.person, name: task.name, body: message.body }]
        : [];
    });
    if (replies.length) reports.set(job.id, replies);
  }
  return reports;
}

export function roomSections(
  rooms: readonly Room[],
  active: ReadonlySet<string>,
  workingFirst: boolean,
  now: number,
) {
  const sections: Record<ReturnType<typeof resolveThreadListSection>, Room[]> = {
    pinned: [],
    working: [],
    active: [],
    snoozed: [],
    settled: [],
  };
  const groups = new Map<string, Room[]>();
  for (const room of rooms) {
    const section = resolveThreadListSection({
      snoozed: !!room.snoozedUntil && Date.parse(room.snoozedUntil) > now,
      settled: !!room.done,
      pinned: !!room.pinned,
      working: workingFirst && !room.group && active.has(room.id),
    });
    // 与原生列表一致，分组按首个成员的位置显示，单独完成或稍后处理的会话离开分组。
    if (room.group && (section === "pinned" || section === "active")) {
      const group = groups.get(room.group);
      if (group) {
        group.push(room);
        continue;
      }
      groups.set(room.group, [room]);
    }
    sections[section].push(room);
  }
  return { ...sections, groups };
}
