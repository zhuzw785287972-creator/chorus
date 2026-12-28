import {
  briefAttachmentError,
  briefSnapshotText,
  CollaborationError,
  snapshotLengthError,
  type MessageAttachment,
} from "@t3tools/contracts/collaboration";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import {
  attachmentRelativePath,
  parseAttachmentFileExtension,
  parseThreadSegmentFromAttachmentId,
  toSafeThreadAttachmentSegment,
} from "../attachmentStore.ts";
import { readMaterials } from "./files.ts";

// 仅使用服务器生成的附件名读取当前群的文件。原始文件名只作为展示信息。
export const briefAttachmentPrompt = Effect.fn("Company.briefAttachmentPrompt")(function* (
  attachmentsDir: string,
  room: string,
  attachments: readonly MessageAttachment[],
  prompt: string,
  relaySql?: SqlClient.SqlClient,
) {
  const paths: string[] = [];
  for (const file of attachments) {
    const error = briefAttachmentError(file);
    if (error) return yield* new CollaborationError({ message: error });
    const path = attachmentRelativePath(file);
    const segment = parseThreadSegmentFromAttachmentId(file.id);
    const rejected = new CollaborationError({ message: "只能读取本会话的附件。" });
    if (!path || !segment || !path.endsWith("." + parseAttachmentFileExtension(file.id)))
      return yield* rejected;
    if (segment !== toSafeThreadAttachmentSegment(room)) {
      if (!relaySql) return yield* rejected;
      // 仅原生执行时接受当前关联期内转交的附件，逐项核对两端记录，不能凭附件 ID 读取。
      const [match] = yield* relaySql<{ origin: string }>`SELECT r.origin FROM collaboration_rooms r
        JOIN collaboration_rooms g ON g.id=r.origin AND g.is_global=1 AND g.manager=r.manager AND g.deleted=0
        JOIN collaboration_messages t ON t.room=r.id AND t.author='user'
        JOIN collaboration_project_relays l ON l.target=t.seq AND l.kind='routed' AND l.seq>r.linked_after
        JOIN collaboration_messages a ON a.seq=l.seq AND a.room=g.id
        JOIN collaboration_messages u ON u.seq=a.quote AND u.room=g.id AND u.author='user' AND u.files=t.files
        JOIN json_each(t.files) f ON f.type='object'
        WHERE r.id=${room} AND r.deleted=0 AND json_extract(f.value,'$.id')=${file.id}
          AND json_extract(f.value,'$.type')=${file.type} AND json_extract(f.value,'$.name')=${file.name}
          AND json_extract(f.value,'$.mimeType')=${file.mimeType} AND json_extract(f.value,'$.sizeBytes')=${file.sizeBytes}
        LIMIT 1`;
      if (!match || toSafeThreadAttachmentSegment(match.origin) !== segment) return yield* rejected;
    }
    paths.push(path);
  }
  const contents = yield* readMaterials(attachmentsDir, [...new Set(paths)]);
  const snapshots = [];
  for (const [i, path] of paths.entries()) {
    const text = contents[path];
    if (text == null)
      return yield* new CollaborationError({ message: "附件已不可用，请重新上传。" });
    snapshots.push({ name: attachments[i]!.name, text });
  }
  const result = briefSnapshotText(prompt, snapshots);
  const error = snapshotLengthError(result.length);
  if (error) return yield* new CollaborationError({ message: error });
  return result;
});
