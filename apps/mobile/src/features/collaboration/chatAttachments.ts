import {
  chatSnapshotFileError,
  validateChatSnapshotFiles,
} from "@t3tools/client-runtime/collaboration-chat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { getProviderAttachmentLimitError } from "@t3tools/contracts/chatAttachment";
import type { MessageAttachment } from "@t3tools/contracts/collaboration";
import * as Effect from "effect/Effect";
import { getMessages, type M, msg } from "gt-react-native";
import {
  convertPastedFilesToAttachments,
  convertPastedImagesToAttachments,
  isPastedFileUri,
  pickComposerFiles,
  pickComposerMedia,
  type DraftComposerAttachment,
} from "../../lib/composerImages";
import {
  prepareTurnAttachments,
  uploadComposerAttachment,
  releasePendingAttachmentUploads,
} from "../../lib/attachmentUpload";
import { releaseUnusedComposerAttachmentFiles } from "../../state/use-composer-drafts";
import { loadResizeImageAttachments } from "../../state/preferences";

export function discardChatFiles(files: readonly DraftComposerAttachment[]) {
  void releaseUnusedComposerAttachmentFiles(files).catch((error) =>
    console.warn("[chorus] failed to release attachments", error),
  );
}

export async function pickChatFiles(
  source: "files" | "library" | readonly string[],
  existingCount: number,
  maxBytes: number | undefined,
) {
  const resizeImages = await loadResizeImageAttachments();
  if (source === "files") {
    const { files, error } = await pickComposerFiles({ existingCount, resizeImages, maxBytes });
    return { attachments: files, error };
  }
  if (source === "library")
    return pickComposerMedia({ source, existingCount, resizeImages, maxVideoBytes: maxBytes });
  const images = await convertPastedImagesToAttachments({
    uris: source.filter((uri) => !isPastedFileUri(uri)),
    resizeImages,
    existingCount,
  });
  const files = await convertPastedFilesToAttachments({
    uris: source.filter(isPastedFileUri),
    maxBytes,
  });
  return {
    attachments: [...images.attachments, ...files.attachments],
    error: [images.error, files.error].filter(Boolean).join("\n"),
  };
}

export function chatFileError(
  files: readonly DraftComposerAttachment[],
  textOnly: boolean,
  resolve: M,
) {
  if (files.length > 12 || files.some((f) => f.name.length > 255))
    return resolve(msg("Attach up to 12 files with names of 255 characters or less."));
  const limit = getProviderAttachmentLimitError(files);
  if (limit || !textOnly) return limit;
  const error = files.map(chatSnapshotFileError).find(Boolean);
  return error ? resolve(error) : undefined;
}

export async function sendChatFiles(
  environmentId: EnvironmentId,
  files: readonly DraftComposerAttachment[],
  textOnly: boolean,
  prompt: string,
  send: (attachments: readonly MessageAttachment[]) => Promise<boolean>,
) {
  if (!files.length) return send([]);
  if (textOnly) {
    const { File } = await import("expo-file-system");
    const invalid = await validateChatSnapshotFiles(files, prompt, (f) =>
      new File(f.fileUri!).bytes(),
    );
    if (invalid) throw new Error((await getMessages())(invalid));
  }
  const result = await Effect.runPromise(
    prepareTurnAttachments({
      environmentId,
      attachments: files,
      supportsImageUploads: true,
      uploadAttachment: (attachment) => uploadComposerAttachment(environmentId, attachment),
    }),
  );
  if (result.status !== "ready") return false;
  try {
    const refs = result.attachments.filter((f): f is MessageAttachment => !("dataUrl" in f));
    if (refs.length !== files.length) return false;
    return await send(refs);
  } finally {
    // 已发附件已复制到会话。只释放临时上传，失败时保留手机上的草稿。
    void releasePendingAttachmentUploads(environmentId, result.pendingAttachmentIds).catch(
      (error) => console.warn("[chorus] could not release pending uploads", error),
    );
  }
}
