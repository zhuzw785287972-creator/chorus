import {
  CollaborationError,
  PendingApprovals,
  type CollaborationCommand,
  type CollaborationState,
} from "@t3tools/contracts/collaboration";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

type Organize = Extract<CollaborationCommand, { kind: "organize" }>;
type Room = CollaborationState["rooms"][number];
type Flag = "global" | "pinned" | "deleted" | "archived" | "empty" | "unread" | "done";
type Row = Omit<Room, Flag | "model" | "approvals"> &
  Record<Flag, number> & { model: string | null; summaries: string | null };
const decodeApprovals = Schema.decodeEffect(Schema.fromJsonString(PendingApprovals));
const fail = (message: string) => new CollaborationError({ message });

// 列表已关联最后一条消息，项目移除则单独检查消息，两处共用其余空会话条件。
export const emptyRoomState = (sql: SqlClient.SqlClient) =>
  sql`r.custom_title=0 AND r.workspace_version=0 AND r.model IS NULL
    AND NOT EXISTS (SELECT 1 FROM collaboration_threads t WHERE t.room=r.id)
    AND NOT EXISTS (SELECT 1 FROM collaboration_members b WHERE b.room=r.id AND b.person<>r.manager)
    AND NOT EXISTS (SELECT 1 FROM collaboration_executions x WHERE x.room=r.id)
    AND NOT EXISTS (SELECT 1 FROM collaboration_wakes w WHERE w.room=r.id AND w.failure IS NULL)`;

export const makeRoomOrganization = Effect.fn("RoomOrganization.make")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const list = Effect.fn("RoomOrganization.list")(function* (ids?: readonly string[]) {
    const rows = yield* sql<Row>`
      WITH pending AS (
        SELECT p.seq,p.room,r.origin,json_extract(p.document,'$.title') AS title,l.seq AS mirror
        FROM collaboration_plans p
        JOIN collaboration_rooms r ON r.id=p.room AND r.deleted=0
        LEFT JOIN collaboration_project_relays l ON l.target=p.seq AND l.kind='reply' AND l.seq>r.linked_after AND r.origin IS NOT NULL
        JOIN projection_projects project ON project.project_id=r.project_id AND project.deleted_at IS NULL
        WHERE p.approval IS NULL AND p.revoked IS NULL AND p.replaced_by IS NULL
      ), counts AS (
        SELECT room,count(*) AS n,
          json_group_array(json_object('seq',seq,'title',title,'mirror',mirror)) FILTER (WHERE seq IS NOT NULL) AS summaries
        FROM (
          SELECT room,seq,title,mirror FROM pending
          UNION ALL
          SELECT origin,NULL,NULL,NULL FROM pending WHERE mirror IS NOT NULL
        ) GROUP BY room
      )
      SELECT r.id,r.project_id AS "projectId",r.is_global AS "global",r.title,r.model,r.manager,
        r.worktree_path AS "worktreePath",r.branch,r.workspace_version AS "workspaceVersion",
        r.message_version AS "messageVersion",r.pinned,r.archived,r.deleted,r.room_group AS "group",r.snoozed_until AS "snoozedUntil",
        g.id AS origin,m.at AS "lastAt",coalesce(m.seq,0) AS "lastSeq",coalesce(c.n,0) AS pending,c.summaries,
        (r.read_seq<0 OR (m.seq>r.read_seq AND m.author<>'user')) AS unread,
        (r.done_seq=coalesce(m.seq,0)) AS done,
        (m.seq IS NULL AND ${emptyRoomState(sql)}) AS empty
      FROM collaboration_rooms r
      JOIN projection_projects p ON p.project_id=r.project_id AND p.deleted_at IS NULL
      LEFT JOIN collaboration_rooms g ON g.id=r.origin AND g.deleted=0
      LEFT JOIN counts c ON c.room=r.id
      LEFT JOIN collaboration_messages m ON m.seq=(SELECT max(seq) FROM collaboration_messages WHERE room=r.id)
      ${ids ? sql`WHERE r.id IN ${sql.in(ids)}` : sql``}
      ORDER BY r.pinned DESC,"lastSeq" DESC,r.rowid DESC`;
    return yield* Effect.forEach(rows, ({ summaries, ...r }) =>
      Effect.gen(function* () {
        const approvals =
          summaries && summaries !== "[]" ? yield* decodeApprovals(summaries) : undefined;
        return {
          ...r,
          ...(approvals && { approvals }),
          global: !!r.global,
          archived: !!r.archived,
          deleted: !!r.deleted,
          pinned: !!r.pinned,
          unread: !!r.unread,
          done: !!r.done,
          empty: !!r.empty,
        };
      }),
    );
  });

  const ensureIdle = Effect.fn("RoomOrganization.ensureIdle")(function* (
    affected: readonly string[],
    busy: ReadonlySet<string>,
  ) {
    const ongoing = yield* sql`SELECT 1 FROM collaboration_executions x
          WHERE x.room IN ${sql.in(affected)} AND (x.state IN ('queued','running') OR EXISTS (
            SELECT 1 FROM collaboration_updates u WHERE u.execution=x.id AND u.state IN ('queued','pending')))
        UNION ALL SELECT 1 FROM collaboration_threads t WHERE t.room IN ${sql.in(affected)} AND (
          EXISTS (SELECT 1 FROM orchestration_v2_projection_runs run WHERE run.thread_id=t.thread_id
            AND run.status IN ('queued','preparing','starting','running','waiting'))
          OR EXISTS (SELECT 1 FROM orchestration_v2_projection_runtime_requests req
            WHERE req.thread_id=t.thread_id AND req.status='pending'))
        LIMIT 1`;
    if (ongoing.length || affected.some((id) => busy.has(id)))
      return yield* fail("当前或关联会话正在运行、排队或等待确认，请先处理。");
  });
  const organize = Effect.fn("RoomOrganization.organize")(function* (
    input: Organize,
    busy: ReadonlySet<string>,
  ) {
    const ids = [...new Set(input.rooms)];
    if (!ids.length) return yield* fail("请选择会话。");
    const { action, through } = input;
    const value = input.value?.trim();
    if (action === "delete" || action === "archive") {
      const rows = yield* list(ids);
      if (
        input.emptyOnly &&
        rows.some(
          (r) =>
            !r.empty ||
            r.archived ||
            r.pinned ||
            r.group ||
            r.snoozedUntil ||
            r.done ||
            r.origin ||
            (!r.global && r.worktreePath),
        )
      )
        return yield* fail("所选会话已变化，请重新选择空会话。");
      if (rows.some((r) => r.pending)) return yield* fail("有待确认的方案，请先处理或取消方案。");
      // 全局对话和关联项目分开保留，不能在项目尚未回传时隐藏接收方。
      const linked = yield* sql<{ id: string }>`SELECT id FROM collaboration_rooms
        WHERE origin IN ${sql.in(ids)} AND deleted=0`;
      const affected = [...ids, ...linked.map((r) => r.id)];
      yield* ensureIdle(affected, busy);
    }
    const last = sql`coalesce((SELECT max(seq) FROM collaboration_messages WHERE room=collaboration_rooms.id),0)`;
    let change;
    switch (action) {
      case "rename":
        if (ids.length !== 1 || !value || Array.from(value).length > 120 || /[\r\n]/u.test(value))
          return yield* fail("请为单个会话填写 1 到 120 字的标题。");
        change = sql`title=${value},custom_title=1`;
        break;
      case "group":
        if (value === undefined || Array.from(value).length > 60 || /[\r\n]/u.test(value))
          return yield* fail("分组名称不能超过 60 字。");
        change = sql`room_group=${value || null}`;
        break;
      case "snooze": {
        if (value === undefined) return yield* fail("请选择稍后处理时间。");
        if (!value) {
          change = sql`snoozed_until=NULL`;
          break;
        }
        const until = DateTime.make(value);
        if (Option.isNone(until) || !(yield* DateTime.isFuture(until.value)))
          return yield* fail("请选择未来的时间。");
        change = sql`snoozed_until=${DateTime.formatIso(until.value)}`;
        break;
      }
      case "pin":
      case "unpin":
        change = sql`pinned=${Number(action === "pin")}`;
        break;
      case "archive":
        change = sql`archived=1`;
        break;
      case "delete":
        change = sql`deleted=1,archived=0`;
        break;
      case "restore":
        change = sql`archived=0,deleted=0`;
        break;
      case "done":
        change = sql`done_seq=${last}`;
        break;
      case "undone":
        change = sql`done_seq=NULL`;
        break;
      case "read":
        change = sql`read_seq=max(read_seq,min(${through ?? Number.MAX_SAFE_INTEGER},${last}))`;
        break;
      case "unread":
        change = sql`read_seq=-1`;
        break;
    }
    const updated = yield* sql`UPDATE collaboration_rooms SET ${change}
      WHERE id IN ${sql.in(ids)} AND (deleted=0 OR ${action}='restore')
      AND EXISTS (SELECT 1 FROM projection_projects p WHERE p.project_id=collaboration_rooms.project_id AND p.deleted_at IS NULL)
      RETURNING id`;
    if (updated.length !== ids.length) return yield* fail("会话已变更，请刷新后再试。");
  });
  return { list, organize, ensureIdle };
});
