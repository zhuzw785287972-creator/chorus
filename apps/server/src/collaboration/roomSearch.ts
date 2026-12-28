import { CollaborationError } from "@t3tools/contracts/collaboration";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export const searchRoomMessages = Effect.fn("Collaboration.search")(function* ({
  query,
  before,
}: {
  query: string;
  before?: number;
}) {
  const sql = yield* SqlClient.SqlClient;
  // 按消息游标分页，正文留在服务端，百分号和下划线按原文匹配。
  return yield* sql<{ seq: number; room: string; name: string; excerpt: string }>`
    SELECT m.seq, m.room, m.name,
      substr(m.body, max(1,instr(lower(m.body),lower(${query}))-24),length(${query})+72) AS excerpt
    FROM (SELECT seq,room,name,coalesce(json_extract(edits,'$[#-1].text'), body) AS body FROM collaboration_messages) m
    JOIN collaboration_rooms r ON r.id=m.room AND r.deleted=0
    JOIN projection_projects p ON p.project_id=r.project_id AND p.deleted_at IS NULL
    WHERE m.seq < ${before ?? Number.MAX_SAFE_INTEGER} AND instr(lower(m.body),lower(${query})) > 0
    ORDER BY m.seq DESC LIMIT 41`.pipe(
    Effect.tapError(Effect.logError),
    Effect.mapError(() => new CollaborationError({ message: "消息搜索失败，请重试。" })),
  );
});
