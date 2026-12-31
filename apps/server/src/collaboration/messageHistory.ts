import {
  CollaborationError,
  messageAttachmentText,
  messageEdits,
  messageFiles,
  type CollaborationCommand,
  type CollaborationState,
} from "@t3tools/contracts/collaboration";
import { ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type { ManagedProjectFolders } from "../project/ManagedProjectFolders.ts";
import { json } from "./journal.ts";
import { userBody, userPrompt } from "./messageText.ts";

const fail = (message: string) => new CollaborationError({ message });
const decodeFiles = Schema.decodeEffect(Schema.fromJsonString(messageFiles));
const decodeEdits = Schema.decodeEffect(Schema.fromJsonString(messageEdits));
const decodeRecipients = Schema.decodeEffect(Schema.fromJsonString(Schema.Array(Schema.String)));
type Line = CollaborationState["messages"][number];
type Stored = Pick<Line, "seq" | "author" | "name" | "body" | "at" | "quote"> & {
  files: string;
  edits: string;
  workRequest: string | null;
  recipient: string | null;
  targetRoom: string | null;
  recipients: string | null;
  originalText: string | null;
  canceled: number;
  copied: number;
};

export const makeMessageHistory = Effect.fn("MessageHistory.make")(function* (
  folders?: ManagedProjectFolders["Service"],
) {
  const sql = yield* SqlClient.SqlClient;
  const timeline = Effect.fn("MessageHistory.timeline")(function* (
    id: string,
    { ids, after, limit }: { ids?: readonly number[]; after?: number; limit?: number } = {},
    owner?: string,
  ) {
    const selected = ids
      ? sql`AND m.seq IN (SELECT value FROM json_each(${yield* json(ids)}))`
      : after !== undefined
        ? sql`AND m.seq > ${after}`
        : sql``;
    const rows = yield* sql<Stored>`
      SELECT m.seq,m.author,m.name,${owner === undefined ? sql`coalesce(m.delivered_body,m.body)` : sql`m.body`} AS body,
        m.at,m.quote,m.files,m.edits,m.canceled,(m.copied_from IS NOT NULL) AS copied,
        CASE WHEN w.operator=${owner ?? null} AND w.reply_to IS NOT NULL THEN m.request_id END AS "workRequest",
        CASE WHEN w.operator=${owner ?? null} THEN w.manager
          WHEN m.direct_owner=${owner ?? null} AND m.direct_room IS NOT NULL THEN (SELECT manager FROM collaboration_rooms WHERE id=m.room)
        END AS recipient,m.direct_room AS "targetRoom",
        coalesce(w.original_text,json_extract(m.copied_recipients,'$.originalText')) AS "originalText",
        coalesce(w.recipients,json_extract(m.copied_recipients,'$.ids')) AS recipients
      FROM collaboration_messages m LEFT JOIN collaboration_wakes w ON w.source=m.seq AND w.room=m.room
      WHERE m.room=${id} ${selected} ORDER BY m.seq DESC LIMIT ${limit ?? -1}`;
    return yield* Effect.forEach(
      rows.toReversed(),
      ({
        files,
        edits,
        canceled,
        copied,
        recipient,
        workRequest,
        originalText,
        recipients,
        targetRoom,
        ...line
      }) =>
        Effect.gen(function* () {
          return {
            ...line,
            files: yield* decodeFiles(files),
            ...(edits !== "[]" && { edits: yield* decodeEdits(edits) }),
            ...(recipient && !canceled && { recipient }),
            ...(workRequest && !canceled && { workRequest }),
            ...(targetRoom && { targetRoom }),
            ...(originalText !== null && { originalText }),
            ...(recipients && { recipients: yield* decodeRecipients(recipients) }),
            ...(canceled && { canceled: true }),
            ...(copied && { copied: true }),
          } satisfies Line;
        }),
    );
  });

  const change = Effect.fn("MessageHistory.change")(function* (
    input: Extract<CollaborationCommand, { kind: "editMessage" | "queueMessage" }>,
    owner: string,
    running: number | undefined,
  ) {
    const { room, seq } = input;
    const [row] = yield* sql<{
      person: string;
      manager: string;
      recipients: string | null;
      queued: number;
      revision: number;
      files: string;
      quoteName: string | null;
      quoteBody: string | null;
    }>`SELECT coalesce(w.manager,r.manager) AS person,r.manager,w.recipients,
      (w.source IS NOT NULL AND w.consumed IS NULL AND w.failure IS NULL) AS queued,json_array_length(m.edits) AS revision,
      m.files,q.name AS "quoteName",coalesce(q.delivered_body,q.body) AS "quoteBody"
      FROM collaboration_messages m JOIN collaboration_rooms r ON r.id=m.room AND r.archived=0 AND r.deleted=0
      LEFT JOIN collaboration_wakes w ON w.source=m.seq AND w.room=m.room AND w.operator=${owner}
      JOIN projection_projects p ON p.project_id=r.project_id AND p.deleted_at IS NULL
      LEFT JOIN collaboration_messages q ON q.room=m.room AND q.seq=m.quote
      WHERE m.room=${room} AND m.seq=${seq} AND m.author='user' AND m.request_id IS NOT NULL
        AND m.canceled=0 AND w.plan IS NULL AND (w.original_text IS NOT NULL OR
          (r.is_global=1 AND m.direct_room IS NOT NULL AND m.direct_owner=${owner}))`;
    if (!row) return yield* fail("只能修改本人在当前会话发送的普通消息。");
    if (
      (input.revision !== undefined || input.kind === "editMessage" || input.action === "edit") &&
      row.revision !== input.revision
    )
      return yield* fail("消息已被修改，请重新打开后再操作。");
    const queued = !!row.queued && running !== seq;
    if (input.kind === "queueMessage") {
      if (!queued) return yield* fail("这条消息已开始处理或已取消，请刷新后再试。");
      if (input.action === "next") {
        yield* sql`UPDATE collaboration_wakes SET priority=1+coalesce((
          SELECT max(priority) FROM collaboration_wakes WHERE room=${room} AND consumed IS NULL AND failure IS NULL
        ),0) WHERE source=${seq}`;
        return { room, person: row.person };
      }
    } else if (queued) return yield* fail("这条消息正在排队，请在队列中修改。");
    if (input.kind === "queueMessage" && input.action === "cancel") {
      yield* sql`UPDATE collaboration_wakes SET failure='用户已取消' WHERE source=${seq}`;
      yield* sql`UPDATE collaboration_messages SET canceled=1 WHERE seq=${seq}`;
    } else {
      const files = yield* decodeFiles(row.files);
      if (input.text === undefined || (!input.text.trim() && !files.length))
        return yield* fail("消息不能为空。");
      const text = input.text.trim() || messageAttachmentText(files);
      // 只有尚未出队的消息能改变即将送给 Agent 的内容。发送后的更正仅供会话展示。
      if (queued) {
        const recipients = row.recipients ? yield* decodeRecipients(row.recipients) : [row.person];
        const addressed = yield* sql<{
          name: string;
        }>`SELECT p.name FROM json_each(${yield* json(recipients)}) j
          JOIN collaboration_profiles p ON p.id=j.value AND p.id<>${row.manager}
          JOIN collaboration_members m ON m.person=p.id AND m.room=${room} ORDER BY j.key`;
        if (row.person !== row.manager && addressed.length !== recipients.length)
          return yield* fail("收件人已变化，请取消排队后重新发送。");
        const quote =
          row.quoteName !== null && row.quoteBody !== null
            ? { name: row.quoteName, body: row.quoteBody }
            : undefined;
        const prompt = userPrompt(
          text,
          quote,
          files.filter((file) => typeof file === "string"),
        );
        yield* sql`UPDATE collaboration_wakes SET prompt=${prompt} WHERE source=${seq}`;
        yield* sql`UPDATE collaboration_messages SET delivered_body=${userBody(text, addressed)} WHERE seq=${seq}`;
      }
      const at = DateTime.formatIso(yield* DateTime.now);
      yield* sql`UPDATE collaboration_messages SET edits=json_insert(edits,'$[#]',json_object('text',${text},'at',${at})) WHERE seq=${seq}`;
    }
    yield* sql`UPDATE collaboration_rooms SET message_version=message_version+1 WHERE id=${room}`;
  });

  const fork = Effect.fn("MessageHistory.fork")(function* ({
    room,
    seq,
    id,
  }: Extract<CollaborationCommand, { kind: "forkRoom" }>) {
    const [source] = yield* sql<{
      project: string;
      root: string;
      global: number;
      title: string;
      manager: string;
    }>`
      SELECT r.project_id AS project,p.workspace_root AS root,r.is_global AS "global",r.title,r.manager
      FROM collaboration_rooms r JOIN collaboration_messages m ON m.room=r.id AND m.seq=${seq}
      JOIN projection_projects p ON p.project_id=r.project_id AND p.deleted_at IS NULL AND p.archived_at IS NULL
      WHERE r.id=${room} AND r.deleted=0 AND NOT EXISTS(SELECT 1 FROM collaboration_rooms WHERE id=${id})`;
    if (!source) return yield* fail("原消息或项目已不可用，未创建会话分支。");
    const title = Array.from(source.title).slice(0, 110).join("") + " · 分支";
    let directory: string | null = null;
    if (source.global) {
      if (!folders || !Option.contains(yield* folders.scratchRoot, source.root))
        return yield* fail("全局对话目录不可用。");
      const next = yield* folders.folderForThread({
        projectId: ProjectId.make(source.project),
        threadId: ThreadId.make(id),
        text: "Chorus",
      });
      if (Option.isNone(next)) return yield* fail("无法为分支创建独立目录。");
      directory = next.value;
    }
    yield* sql`INSERT INTO collaboration_rooms(id,project_id,title,custom_title,manager,is_global,model,branch,worktree_path,workspace_version)
      SELECT ${id},project_id,${title},1,manager,is_global,model,branch,coalesce(${directory},worktree_path),workspace_version
      FROM collaboration_rooms WHERE id=${room}`;
    yield* sql`INSERT INTO collaboration_members(room,person)
      SELECT ${id},person FROM collaboration_members WHERE room=${room}`;
    // 缺少范围记录会默认开放项目。分支成员从仅接收指令开始，不继承原来的授权。
    yield* sql`INSERT INTO collaboration_scopes(room,person,version,access,files,messages,images)
      SELECT ${id},person,1,'brief','[]',0,0 FROM collaboration_members WHERE room=${id} AND person<>${source.manager}`;
    yield* sql`INSERT INTO collaboration_messages(room,author,name,body,at,files,edits,canceled,delivered_body,copied_from,copied_recipients)
      SELECT ${id},m.author,m.name,m.body,m.at,
        (SELECT json_group_array(CASE WHEN f.type='text' THEN f.value ELSE substr(json_extract(f.value,'$.name'),1,255) END)
          FROM json_each(m.files) f),
        m.edits,m.canceled,m.delivered_body,m.seq,
        CASE WHEN w.original_text IS NOT NULL THEN json_object('originalText',w.original_text,'ids',json(w.recipients))
          ELSE m.copied_recipients END
      FROM collaboration_messages m LEFT JOIN collaboration_wakes w ON w.source=m.seq
      WHERE m.room=${room} AND m.seq<=${seq} ORDER BY m.seq`;
    yield* sql`UPDATE collaboration_messages AS dst SET quote=(
      SELECT q.seq FROM collaboration_messages src JOIN collaboration_messages q
        ON q.room=${id} AND q.copied_from=src.quote WHERE src.seq=dst.copied_from)
      WHERE dst.room=${id}`;
    yield* sql`UPDATE collaboration_rooms SET read_seq=(SELECT max(seq) FROM collaboration_messages WHERE room=${id}) WHERE id=${id}`;
  });
  return { timeline, change, fork };
});
