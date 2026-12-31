import {
  chatSnapshotFileError,
  validateChatSnapshotFiles,
} from "@t3tools/client-runtime/collaboration-chat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
  getProviderAttachmentLimitError,
} from "@t3tools/contracts/chatAttachment";
import type { MessageAttachment } from "@t3tools/contracts/collaboration";
import { getMessages, type M, msg } from "gt-react";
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
  normalizeComposerImageFileMimeType,
  composerFileAttachmentMimeType,
  environmentFileUploadLimit,
  fileAttachmentCapabilityBlockReason,
} from "../chat/composerAttachmentFiles";

export function briefFileError(file: File) {
  return chatSnapshotFileError({
    type: classifyComposerAttachmentFile(file) === "file" ? "file" : "image",
    name: file.name,
    mimeType: file.type,
    sizeBytes: file.size,
  });
}

export async function validateBriefAttachments(files: readonly File[], prompt: string) {
  const error =
    files.map(briefFileError).find(Boolean) ??
    (await validateChatSnapshotFiles(files, prompt, (file) => file.arrayBuffer()));
  return error ? (await getMessages())(error) : null;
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
      if (!result.ok) return fail(m(msg("Couldn’t process the image. Check its format or size.")));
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
      return fail(m(msg("Attachment upload failed. Your draft was saved.")));
    }
    const attachments = uploaded.filter(
      (f): f is MessageAttachment => f.type === "image" || f.type === "file",
    );
    if (attachments.length !== files.length) return fail(m(msg("Unsupported attachment type.")));
    await send(attachments);
  } finally {
    // 服务器已将成功发送的附件复制到会话。失败时保留原始 File，重试时重新上传。
    for (const item of prepared) releaseAttachmentUpload(item.id);
  }
}

export function roomFilePicker(
  resolve: M,
  selected: readonly File[],
  briefRecipient: boolean,
  save: (files: readonly File[]) => void,
  setFailure: (error: string) => void,
) {
  return (files: FileList | readonly File[]) => {
    const next = [...selected];
    for (const file of files) {
      if (next.includes(file)) continue;
      if (!file.size)
        return setFailure(
          resolve(msg("Empty files and folders can’t be uploaded. Choose a nonempty file.")),
        );
      const kind = classifyComposerAttachmentFile(file);
      if (kind === "unsupported-image")
        return setFailure(
          resolve(msg("Unsupported image format. Convert the image and try again.")),
        );
      next.push(kind === "image" ? normalizeComposerImageFileMimeType(file) : file);
    }
    if (next.length > 12 || next.some((f) => f.name.length > 255))
      return setFailure(
        resolve(msg("Choose up to 12 files at a time. File names can’t exceed 255 characters.")),
      );
    const error = briefRecipient && next.map(briefFileError).find(Boolean);
    setFailure(error ? resolve(error) : "");
    save(next);
  };
}
