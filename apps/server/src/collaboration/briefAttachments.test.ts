import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import type { MessageAttachment } from "@t3tools/contracts/collaboration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { attachmentRelativePath, createAttachmentId } from "../attachmentStore.ts";
import { briefAttachmentPrompt } from "./briefAttachments.ts";

const room = "7b6403de-055d-409d-b241-01c7a8d0edcc";
const other = "9812f24a-ab50-45c7-a3fb-f62aa1f4b691";
const file = (name = "需求.txt") => ({
  name,
  type: "file" as const,
  id: createAttachmentId(room, name.split(".").at(-1))!,
  mimeType: "text/plain",
  sizeBytes: 5,
});

it.effect("opens only text snapshots attached to this room without exposing disk paths", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
    const files = [file(), file("说明.MD"), file("要求.json")];
    for (const [index, data] of files.entries())
      yield* fs.writeFileString(path.join(root, attachmentRelativePath(data)!), "机密-" + index);
    const prompt = yield* briefAttachmentPrompt(root, room, files, "核对");
    for (const [index, data] of files.entries()) {
      assert.include(prompt, data.name);
      assert.include(prompt, "机密-" + index);
      assert.notInclude(prompt, data.id);
    }
    assert.notInclude(prompt, root);
    assert.include(
      (yield* Effect.flip(briefAttachmentPrompt(root, other, files, "核对"))).message,
      "本会话",
    );
    const fail = (value: MessageAttachment) =>
      Effect.flip(briefAttachmentPrompt(root, room, [value], "核对"));
    assert.include((yield* fail({ ...files[0]!, name: "../路径.txt" })).message, "UTF-8");
    assert.include(
      (yield* fail({ ...files[0]!, name: "照片.png", mimeType: "image/png", type: "image" }))
        .message,
      "图片",
    );
    assert.include((yield* fail({ ...files[0]!, name: "a.md" })).message, "本会话");
    assert.include((yield* fail(file())).message, "不可用");
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect(
  "checks the actual snapshot bytes and encoded model input, not just client metadata",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
      const data = file();
      const source = path.join(root, attachmentRelativePath(data)!);
      const fail = Effect.flip(briefAttachmentPrompt(root, room, [data], "核对"));
      yield* fs.writeFile(source, new Uint8Array([255, 249]));
      assert.include((yield* fail).message, "UTF-8");
      yield* fs.writeFileString(source, "a\0b");
      assert.include((yield* fail).message, "UTF-8");
      yield* fs.writeFileString(source, "\n".repeat(61000));
      assert.include((yield* fail).message, "输入上限");
      yield* fs.writeFileString(source, "a".repeat(2 * 1024 * 1024 + 1));
      assert.include((yield* fail).message, "过大");
      const otherFile = path.join(root, "other.txt");
      yield* fs.writeFileString(otherFile, "禁止读取");
      yield* fs.remove(source);
      yield* fs.symlink(otherFile, source);
      assert.include((yield* fail).message, "链接");
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
