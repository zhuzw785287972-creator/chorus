import {
  CollaborationError,
  ModelReceipts,
  type UsageEntry,
} from "@t3tools/contracts/collaboration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

export const decodeReceipts = Schema.decodeEffect(Schema.fromJsonString(ModelReceipts));
export const modelReceipts = (
  sql: SqlClient.SqlClient,
) => sql`(SELECT json_group_array(json_object('id',t.provider_turn_id,'instanceId',a.provider_instance_id,
              'model',json_extract(t.payload_json,'$.model'),'usage',json_extract(t.payload_json,'$.turnTokenUsage'))
              ORDER BY a.attempt_ordinal,t.ordinal)
      FROM orchestration_v2_projection_run_attempts a JOIN orchestration_v2_projection_provider_turns t
      ON t.run_attempt_id=a.attempt_id AND t.thread_id=a.thread_id
      WHERE a.run_id=x.run_id AND a.thread_id=x.thread_id AND a.provider_instance_id IS NOT NULL)`;

const pageSize = 200;
export const readCollaborationUsage = Effect.fn("Collaboration.usage")(function* ({
  room,
  scope,
  before,
}: {
  room: string;
  scope: "current" | "linked" | "all";
  before?: number;
}) {
  const sql = yield* SqlClient.SqlClient;
  // 只统计关联之后的执行。按执行翻页，保证一次执行的所有原生轮次一起返回。
  const filter =
    scope === "all"
      ? sql`1`
      : scope === "linked"
        ? sql`(x.room=${room} OR (r.origin=${room} AND x.source>r.linked_after))`
        : sql`x.room=${room}`;
  return yield* sql<
    Omit<UsageEntry, "global" | "receipts"> & { cursor: number; global: number; receipts: string }
  >`
    SELECT x.rowid AS cursor, x.id,x.room,r.title,p.project_id AS "projectId",p.title AS project,
    r.is_global AS "global", x.person,x.name,x.mode,x.created,x.state,x.source, ${modelReceipts(sql)} AS receipts
    FROM collaboration_executions x JOIN collaboration_rooms r ON r.id=x.room
    JOIN projection_projects p ON p.project_id=r.project_id
    WHERE x.rowid < ${before ?? Number.MAX_SAFE_INTEGER} AND ${filter}
    ORDER BY x.rowid DESC LIMIT ${pageSize + 1}`.pipe(
    Effect.flatMap((rows) =>
      Effect.forEach(rows.slice(0, pageSize), ({ cursor: _cursor, global, receipts, ...entry }) =>
        decodeReceipts(receipts).pipe(
          Effect.map((decoded) => ({ ...entry, global: global === 1, receipts: decoded })),
        ),
      ).pipe(
        Effect.map((entries) => ({
          entries,
          next: rows.length > pageSize ? rows[pageSize - 1]!.cursor : null,
        })),
      ),
    ),
    Effect.tapError(Effect.logError),
    Effect.mapError(() => new CollaborationError({ message: "用量读取失败，请重试。" })),
  );
});
