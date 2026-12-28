import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
  getProviderAttachmentLimitError,
} from "@t3tools/contracts/chatAttachment";
import {
  briefAttachmentError,
  briefSnapshotText,
  snapshotLengthError,
  type MessageAttachment,
} from "@t3tools/contracts/collaboration";
import { getMessages, msg } from "gt-react";
import type { ComposerImageAttachment, ComposerFileAttachment } from "../../composerDraftStore";
import { readResizeImageAttachments } from "../../hooks/useResizeImageAttachments";
import { prepareImageForAttachment } from "../../lib/imageCompression";
import { randomUUID } from "../../lib/utils";
import {
  awaitAttachmentUploads,
  getUploadedAttachments,
  readAttachmentUpload,
  releaseAttachmentUpload,
  startAttachmentUpload,
} from "../../lib/attachmentUploadQueue";
import { attachmentUploadFailureText } from "../../lib/attachmentUploadState";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { environmentServerConfigsAtom } from "../../state/server";
import { readPreparedConnection } from "../../state/session";
import {
  classifyComposerAttachmentFile,
  composerFileAttachmentMimeType,
  environmentFileUploadLimit,
  fileAttachmentCapabilityBlockReason,
} from "../chat/composerAttachmentFiles";

export function briefFileError(file: File) {
  return briefAttachmentError({
    type: classifyComposerAttachmentFile(file) === "file" ? "file" : "image",
    name: file.name,
    mimeType: file.type,
    sizeBytes: file.size,
  });
}

export async function validateBriefAttachments(files: readonly File[], prompt: string) {
  const invalid = files.map(briefFileError).find(Boolean);
  if (invalid) return invalid;
  const snapshots = [];
  for (const file of files) {
    const error = "当前收件人仅支持 UTF-8 文本附件，请检查文件编码。";
    try {
      const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
        await file.arrayBuffer(),
      );
      if (text.includes("\0")) return error;
      snapshots.push({ name: file.name, text });
    } catch {
      return error;
    }
  }
  return snapshotLengthError(briefSnapshotText(prompt, snapshots).length);
}

export async function withMessageAttachments(
  environmentId: EnvironmentId,
  files: readonly File[],
  fail: (message: string) => void,
  send: (attachments: readonly MessageAttachment[]) => Promise<void>,
) {
  if (!files.length) return send([]);
  const m = await getMessages();
  const prepared: Array<ComposerImageAttachment | ComposerFileAttachment> = [];
  for (const file of files) {
    const kind = classifyComposerAttachmentFile(file);
    if (kind === "file") {
      prepared.push({
        type: "file",
        id: randomUUID(),
        name: file.name,
        file,
        mimeType: composerFileAttachmentMimeType(file),
        sizeBytes: file.size,
      });
    } else {
      const result = await prepareImageForAttachment(file, PROVIDER_SEND_TURN_MAX_IMAGE_BYTES, {
        resize: readResizeImageAttachments(),
      });
      if (!result.ok) return fail(m(msg("图片处理失败，请检查图片格式或大小。")));
      const image = result.file;
      prepared.push({
        type: "image",
        id: randomUUID(),
        name: image.name,
        file: image,
        previewUrl: "",
        mimeType: image.type,
        sizeBytes: image.size,
      });
    }
  }
  const config = appAtomRegistry.get(environmentServerConfigsAtom).get(environmentId) ?? null;
  const error =
    getProviderAttachmentLimitError(prepared) ??
    fileAttachmentCapabilityBlockReason(
      {
        files: prepared.filter((f) => f.type === "file"),
        environmentId,
        attachmentUploadsCapabilityKnown: config !== null,
        supportsAttachmentUploads: config !== null,
        ...environmentFileUploadLimit(config, readPreparedConnection(environmentId)),
      },
      m,
    );
  if (error) return fail(error);
  try {
    for (const image of prepared) startAttachmentUpload({ environmentId, image });
    await awaitAttachmentUploads(prepared.map((f) => f.id));
    const uploaded = getUploadedAttachments({ environmentId, images: prepared });
    if (!uploaded) {
      for (const item of prepared) {
        const state = readAttachmentUpload(item.id);
        if (state?.status === "failed") return fail(attachmentUploadFailureText(state, m));
      }
      return fail(m(msg("附件上传失败，草稿已保留。")));
    }
    const attachments = uploaded.filter(
      (f): f is MessageAttachment => f.type === "image" || f.type === "file",
    );
    if (attachments.length !== files.length) return fail(m(msg("附件类型不受支持。")));
    await send(attachments);
  } finally {
    // 服务器已将成功发送的附件复制到会话。失败时保留原始 File，重试时重新上传。
    for (const item of prepared) releaseAttachmentUpload(item.id);
  }
}
