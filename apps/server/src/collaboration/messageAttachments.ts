import {
  CollaborationError,
  messageFiles,
  type MessageAttachment,
  type Scope,
} from "@t3tools/contracts/collaboration";
import { imageMimeType } from "@t3tools/shared/image";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as ServerConfig from "../config.ts";
import type * as DocumentText from "../provider/DocumentText.ts";
import {
  attachmentIsPendingUpload,
  claimPendingAttachments,
  releaseClaimedAttachments,
} from "../orchestration-v2/AttachmentClaims.ts";
import type { Company } from "./company.ts";

const isMessageFiles = Schema.is(messageFiles);
const picture = (f: MessageAttachment) => f.type === "image" || imageMimeType(f) !== null;

export function canReceiveAttachments(
  scope: Pick<Scope, "messages" | "images">,
  files: readonly MessageAttachment[],
) {
  return files.every((f) => (picture(f) ? scope.images : scope.messages));
}

// 消息和图片分别授权，不能因为它们来自同一条消息就把另一组附件一并转交。
export function sharedAttachments(
  lines: readonly { seq: number; files: typeof messageFiles.Type }[],
  sources: readonly number[],
  images: readonly number[],
) {
  return lines.flatMap((line) =>
    line.files.filter(
      (f): f is MessageAttachment =>
        typeof f !== "string" && (picture(f) ? images : sources).includes(line.seq),
    ),
  );
}

export const withAttachmentClaims = Effect.fn("Company.withAttachmentClaims")(function* (
  command: Company["Service"]["command"],
) {
  const services = yield* Effect.context<
    FileSystem.FileSystem | ServerConfig.ServerConfig | DocumentText.DocumentText
  >();
  const sql = yield* SqlClient.SqlClient;
  return Effect.fn("Company.claimAttachments")(function* (
    ...[input, ...identity]: Parameters<typeof command>
  ) {
    if (input.kind !== "send" || !input.files?.length) return yield* command(input, ...identity);
    const uploads = input.files.filter((f) => typeof f !== "string");
    if (!uploads.some(attachmentIsPendingUpload)) return yield* command(input, ...identity);
    const files = input.files;
    // 原生上传的临时文件先复制到本群目录，避免在 SQLite 写事务里复制或提取文档。
    yield* Effect.acquireUseRelease(
      claimPendingAttachments({ threadId: input.room, attachments: uploads }).pipe(
        Effect.provideContext(services),
        Effect.mapError((e) => new CollaborationError({ message: e.message })),
      ),
      (claimed) =>
        Effect.gen(function* () {
          let i = 0;
          const stored = files.map((f) => (typeof f === "string" ? f : claimed.attachments[i++]));
          if (!isMessageFiles(stored))
            return yield* new CollaborationError({ message: "附件信息无效，请重新选择。" });
          yield* command({ ...input, files: stored }, ...identity);
        }),
      // 权限发生变化、写入失败或重复请求时，只释放这次未落库的副本。
      ({ attachments, claimedPaths }) =>
        Effect.gen(function* () {
          const id = attachments[uploads.findIndex(attachmentIsPendingUpload)]!.id;
          const saved = yield* sql`SELECT 1 FROM collaboration_messages m, json_each(m.files) a
          WHERE m.room=${input.room} AND m.request_id=${input.requestId} AND a.type='object'
          AND json_extract(a.value,'$.id')=${id} LIMIT 1`;
          if (!saved.length)
            yield* releaseClaimedAttachments(claimedPaths).pipe(Effect.provideContext(services));
        }).pipe(Effect.ignore),
    );
  });
});
