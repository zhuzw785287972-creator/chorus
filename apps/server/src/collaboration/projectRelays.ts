import {
  CollaborationError,
  type CollaborationState,
  type Plan,
} from "@t3tools/contracts/collaboration";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import type { ProjectRouting } from "./projectRouting.ts";

type Relay = NonNullable<CollaborationState["relays"]>[number];
type Room = CollaborationState["rooms"][number];
type Manager = Pick<CollaborationState["profiles"][number], "id" | "name">;
const fail = (message: string) => new CollaborationError({ message });

export const makeProjectRelays = Effect.fn("ProjectRelays.make")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const append = (
    room: string,
    author: string,
    name: string,
    body: string,
    request: string | null = null,
    quote: number | null = null,
    files = "[]",
  ) =>
    DateTime.now.pipe(
      Effect.flatMap(
        (now) => sql<{
          seq: number;
        }>`INSERT INTO collaboration_messages(room,author,name,body,at,request_id,quote,files)
      VALUES (${room},${author},${name},${body},${DateTime.formatIso(now)},${request},${quote},${files}) RETURNING seq`,
      ),
      Effect.map((rows) => rows[0]!.seq),
    );
  const list = Effect.fn("ProjectRelays.list")(function* (room: string, plans: readonly Plan[]) {
    const rows =
      yield* sql<Relay>`SELECT r.id AS room,r.origin,l.seq,l.target,l.kind,x.plan AS "resultOf",
        count(agent.id) AS assigned, count(report.seq) AS reported
      FROM collaboration_rooms r
      JOIN projection_projects p ON p.project_id=r.project_id AND p.deleted_at IS NULL
      JOIN collaboration_messages m ON m.room=r.id
      JOIN collaboration_project_relays l ON l.target=m.seq
      LEFT JOIN collaboration_executions x ON l.kind='reply' AND x.room=r.id AND x.result=l.target
        AND x.mode='supervisor' AND x.state='ended' AND x.plan IS NOT NULL
      JOIN collaboration_rooms g ON g.id=r.origin AND g.deleted=0 AND g.manager=r.manager
      JOIN collaboration_messages shown ON shown.seq=l.seq AND shown.room=g.id AND l.seq>r.linked_after
      LEFT JOIN collaboration_executions lead ON l.kind='routed' AND r.origin=${room}
        AND lead.room=r.id AND lead.source=l.target AND lead.mode='supervisor' AND lead.person=r.manager
      LEFT JOIN collaboration_executions agent ON agent.room=r.id AND agent.source=lead.result AND agent.parent=lead.id
      LEFT JOIN collaboration_messages report ON agent.state='ended' AND report.seq=agent.result
        AND report.room=r.id AND report.author=agent.person
      WHERE r.deleted=0 AND (r.origin=${room} OR r.id=${room})
      GROUP BY l.seq ORDER BY l.seq`;
    if (!plans.length) return rows;
    const byId = new Map(plans.map((p) => [p.seq, p]));
    return rows.map((r) => {
      const plan = byId.get(r.target);
      return plan && r.room === plan.room ? { ...r, plan } : r;
    });
  });

  const targetRoom = Effect.fn("ProjectRelays.targetRoom")(function* (
    origin: string,
    room: string,
    mode: "link" | "unlink" | "send" = "send",
  ) {
    const [row] = yield* sql<{
      id: string;
      title: string;
      manager: string;
      projectId: string;
      workspaceVersion: number;
      linkedAfter: number;
    }>`SELECT r.id,r.title,r.manager,r.project_id AS "projectId",r.workspace_version AS "workspaceVersion",r.linked_after AS "linkedAfter"
      FROM collaboration_rooms r
      JOIN collaboration_rooms g ON g.id=${origin} AND g.manager=r.manager AND g.is_global=1 AND g.deleted=0
      JOIN projection_projects p ON p.project_id=r.project_id AND p.deleted_at IS NULL
      WHERE r.id=${room} AND r.is_global=0 AND r.deleted=0
        AND (${mode}='unlink' OR (r.archived=0 AND g.archived=0 AND p.archived_at IS NULL))
        AND ${mode === "link" ? sql`NOT EXISTS(SELECT 1 FROM collaboration_rooms old WHERE old.id=r.origin AND old.deleted=0)` : sql`r.origin=g.id`}`;
    if (!row) return yield* fail("请核对项目会话的关联、助理和归档状态。");
    return row;
  });
  // 关联只从本次操作起生效，历史回执仍留在当时的全局对话里。
  const link = (room: string, origin: string | null) =>
    sql`UPDATE collaboration_rooms SET origin=${origin},linked_after=coalesce((SELECT max(seq) FROM collaboration_messages),0)
      WHERE id=${room}`;

  const activity = Effect.fn("ProjectRelays.activity")(function* (
    origin: string,
    queueOnly: ReadonlySet<string>,
    processing: ReadonlyMap<string, number>,
  ) {
    const current = sql`FROM collaboration_rooms r
      JOIN collaboration_rooms g ON g.id=r.origin AND g.is_global=1 AND g.deleted=0 AND g.manager=r.manager
      JOIN projection_projects p ON p.project_id=r.project_id AND p.deleted_at IS NULL`;
    const linked = sql`r.origin=${origin} AND r.deleted=0 AND r.archived=0 AND r.is_global=0`;
    const pending = yield* sql<{ room: string; source: number }>`SELECT w.room,w.source ${current}
      JOIN collaboration_wakes w ON w.room=r.id AND w.source>r.linked_after
      WHERE ${linked} AND w.consumed IS NULL AND w.failure IS NULL ORDER BY w.priority DESC,w.source`;
    type Linked = NonNullable<CollaborationState["linkedExecutions"]>[number];
    const runs = yield* sql<
      Linked["execution"] & { room: string; provider: string; stopping: number }
    >`
      SELECT x.room,x.id,x.person,x.name,x.source,x.mode,x.state,x.run_id AS "runId",x.created,x.updated,
        json_extract(x.requested,'$.instanceId') AS provider,
        EXISTS(SELECT 1 FROM collaboration_updates u WHERE u.execution=x.id AND u.kind='stop' AND u.state IN ('sent','pending')) AS stopping
      ${current} JOIN collaboration_executions x ON x.room=r.id AND x.source>r.linked_after
      WHERE ${linked} AND x.state IN ('queued','running') ORDER BY x.created,x.rowid`;
    return {
      linkedInboxes: pending.filter((p) => processing.get(p.room) !== p.source),
      linkedExecutions: runs.map(({ room, provider, stopping, ...execution }) => ({
        room,
        execution,
        queueOnly: queueOnly.has(provider),
        stopping: !!stopping,
      })),
    };
  });

  const checkQuote = Effect.fn("ProjectRelays.checkQuote")(function* (
    origin: string,
    source: number | null,
    expected?: string,
  ) {
    const quotes =
      source === null
        ? []
        : yield* sql<{
            room: string;
            target: number;
            valid: number;
          }>`SELECT t.room,l.target,(r.origin=g.room AND l.seq>r.linked_after) AS valid FROM collaboration_project_relays l
      JOIN collaboration_messages g ON g.seq=l.seq JOIN collaboration_messages t ON t.seq=l.target
      JOIN collaboration_rooms r ON r.id=t.room
      WHERE g.room=${origin} AND (g.seq=${source} OR (l.kind='routed' AND g.quote=${source}))
      ORDER BY g.seq=${source} DESC LIMIT 2`;
    if (quotes.length > 1) return yield* fail("这条消息涉及多个项目，请引用具体的项目回报。");
    const [quote] = quotes;
    if (quote && (!quote.valid || (expected && expected !== quote.room)))
      return yield* fail("引用的项目会话已解除关联或已不可用。");
    if (expected && !quote) return yield* fail("请引用指定项目的回报。");
    return quote;
  });
  const context = Effect.fn("ProjectRelays.context")(function* (
    origin: Room,
    source: number,
    scratch: string,
  ) {
    const [message] = yield* sql<{
      text: string;
      files: string;
      quote: number | null;
      previous: string | null;
    }>`SELECT coalesce(delivered_body,body) AS text,files,quote,
      (SELECT r.id FROM collaboration_project_relays l
       JOIN collaboration_messages m ON m.seq=l.target JOIN collaboration_rooms r ON r.id=m.room
       WHERE l.kind='reply' AND l.seq>r.linked_after AND r.origin=${origin.id} AND l.seq=(
         SELECT max(seq) FROM collaboration_messages WHERE room=${origin.id} AND seq<${source})) AS previous
      FROM collaboration_messages
      WHERE room=${origin.id} AND seq=${source} AND author='user'`;
    if (!message) return yield* fail("未找到原始用户请求，未转交。");
    const projects = yield* sql<{
      projectId: string;
      title: string;
    }>`SELECT project_id AS "projectId",title
      FROM projection_projects WHERE deleted_at IS NULL AND archived_at IS NULL AND workspace_root<>${scratch} ORDER BY title,project_id`;
    const rooms = yield* sql<{
      projectId: string;
      room: string;
      title: string;
    }>`SELECT r.project_id AS "projectId",r.id AS room,r.title
      FROM collaboration_rooms r JOIN projection_projects p ON p.project_id=r.project_id
      WHERE r.deleted=0 AND r.archived=0 AND r.origin=${origin.id} AND r.manager=${origin.manager} AND r.is_global=0 AND p.deleted_at IS NULL AND p.archived_at IS NULL AND p.workspace_root<>${scratch}
      ORDER BY r.rowid DESC`;
    const quote = yield* checkQuote(origin.id, message.quote);
    if (quote && !rooms.some((r) => r.room === quote.room))
      return yield* fail("引用的项目会话已不可用。");
    const routing: ProjectRouting = { projects, rooms, text: message.text, quoteRoom: quote?.room };
    return { routing, message, quote };
  });

  const record = (seq: number, target: number, kind: Relay["kind"]) =>
    sql`INSERT INTO collaboration_project_relays(seq,target,kind) VALUES(${seq},${target},${kind})`;

  const forward = Effect.fn("ProjectRelays.forward")(function* (
    origin: Room,
    source: number,
    manager: Manager,
    version: number,
    destination: {
      room: string;
      projectId: string;
      title: string;
      fresh: boolean;
      request?: string;
    },
    request: Effect.Success<ReturnType<typeof context>>,
    prompt: string,
  ) {
    const { room, title, projectId, fresh } = destination;
    const { routing, message, quote } = request;
    const project = routing.projects.find((p) => p.projectId === projectId);
    if (!project) return yield* fail("找不到这个项目，请重新选择。");
    if (quote && quote.room !== room) return yield* fail("引用属于另一个项目会话，请核对后再发。");
    const part = destination.request;
    if (
      part !== undefined &&
      (!part.trim() ||
        !message.text.includes(part) ||
        message.files !== "[]" ||
        message.quote !== null)
    ) {
      return yield* fail("分项目转交只能使用原文中的独立片段，请分别发送附件或引用。");
    }
    // 只携带用户本次提交的材料，既不转发全局历史，也不把模型生成的文字当作用户指令。
    const target = yield* append(
      room,
      "user",
      "我",
      part ?? message.text,
      null,
      quote?.target ?? null,
      message.files,
    );
    const name = project.title + " / " + title;
    const body = fresh
      ? "已新建项目会话「" + name + "」并转交需求。"
      : "已将补充要求转交原会话「" + name + "」。";
    const seq = yield* append(origin.id, manager.id, manager.name, body, null, source);
    yield* record(seq, target, "routed");
    yield* sql`INSERT INTO collaboration_wakes(source,room,manager,grant_version,prompt)
      VALUES(${target},${room},${manager.id},${version},${part ?? prompt})`;
    return seq;
  });

  // 只回传对用户可见的结论，不创建新的全局唤醒，避免两个助理互相触发。
  const report = Effect.fn("ProjectRelays.report")(function* (
    room: string,
    target: number,
    kind: Exclude<Relay["kind"], "routed">,
  ) {
    const [line] = yield* sql<{
      origin: string;
      author: string;
      name: string;
      body: string;
      quote: number | null;
    }>`
      SELECT r.origin,m.author,m.name,m.body,l.seq AS quote FROM collaboration_rooms r
      JOIN collaboration_rooms g ON g.id=r.origin AND g.is_global=1 AND g.manager=r.manager
      JOIN collaboration_messages m ON m.room=r.id AND m.seq=${target}
      LEFT JOIN collaboration_project_relays l ON l.target=m.quote AND l.seq>r.linked_after
      AND EXISTS(SELECT 1 FROM collaboration_messages original WHERE original.seq=l.seq AND original.room=r.origin)
      WHERE r.id=${room} AND m.seq>r.linked_after AND r.deleted=0 AND g.deleted=0`;
    if (!line) return;
    // 项目继续有新回报时唤回已归档的全局对话，回收站中的对话始终不接收回报。
    yield* sql`UPDATE collaboration_rooms SET archived=0 WHERE id=${line.origin} AND archived=1`;
    const seq = yield* append(line.origin, line.author, line.name, line.body, null, line.quote);
    yield* record(seq, target, kind);
  });

  const failure = Effect.fn("ProjectRelays.failure")(function* (
    room: string,
    source: number,
    reason: string,
  ) {
    const changed = yield* sql`UPDATE collaboration_wakes SET failure=${reason}
      WHERE source=${source} AND room=${room} AND failure IS NULL RETURNING source`;
    if (!changed.length) return;
    const seq = yield* append(room, "system", "系统", reason);
    yield* report(room, seq, "error");
  });

  // 执行状态已落库、回报事务尚未提交时退出。仅补回报，不能重派。
  const recoverFailures = Effect.fn("ProjectRelays.recoverFailures")(function* () {
    const missed = yield* sql<{ room: string; source: number; reason: string | null }>`
      SELECT w.room,w.source,x.reason FROM collaboration_rooms r
      JOIN collaboration_wakes w ON w.room=r.id
      JOIN collaboration_executions x ON x.id=w.consumed
      WHERE r.origin IS NOT NULL AND w.source>r.linked_after AND w.failure IS NULL AND x.state IN ('error','unknown','stopped')`;
    for (const row of missed)
      yield* failure(
        row.room,
        row.source,
        row.reason || "项目执行中断，请查看项目会话，未重新派工。",
      );
  });
  const approvalRoom = Effect.fn("ProjectRelays.approvalRoom")(function* (
    origin: string,
    plan: number,
  ) {
    const [target] = yield* sql<{
      room: string;
    }>`SELECT r.id AS room FROM collaboration_project_relays l
      JOIN collaboration_messages g ON g.seq=l.seq AND g.room=${origin}
      JOIN collaboration_rooms a ON a.id=g.room AND a.is_global=1 AND g.author=a.manager
      JOIN collaboration_plans p ON p.seq=l.target
      JOIN collaboration_rooms r ON r.id=p.room AND r.origin=a.id AND r.manager=a.manager AND r.is_global=0
      JOIN projection_projects project ON project.project_id=r.project_id AND project.deleted_at IS NULL AND project.archived_at IS NULL
      WHERE l.target=${plan} AND l.seq>r.linked_after AND l.kind='reply' AND a.deleted=0 AND a.archived=0 AND r.deleted=0 AND r.archived=0`;
    if (!target) return yield* fail("这份方案不属于当前全局对话，未变更授权。");
    return target.room;
  });
  const forwarded = (source: number) =>
    sql`SELECT 1 FROM collaboration_project_relays WHERE target=${source} AND kind='routed'`;
  return {
    append,
    list,
    checkQuote,
    targetRoom,
    link,
    activity,
    context,
    forward,
    report,
    failure,
    recoverFailures,
    approvalRoom,
    forwarded,
  };
});
