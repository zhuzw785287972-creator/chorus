import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { CollaborationCommand, type MessageAttachment } from "@t3tools/contracts/collaboration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as ServerConfig from "../config.ts";
import * as DocumentText from "../provider/DocumentText.ts";
import {
  createPendingAttachmentId,
  resolveAttachmentPath,
  parseThreadSegmentFromAttachmentId,
} from "../attachmentStore.ts";
import * as Sqlite from "../persistence/Sqlite.ts";
import { makeCompany } from "./company.ts";
import {
  canReceiveAttachments,
  sharedAttachments,
  withAttachmentClaims,
} from "./messageAttachments.ts";

const isCommand = Schema.is(CollaborationCommand);
const room = "7b6403de-055d-409d-b241-01c7a8d0edcc";
const first = "9812f24a-ab50-45c7-a3fb-f62aa1f4b691";
const second = "1673ad00-8585-4355-9732-c61ee69f9f82";
const layer = Layer.mergeAll(
  Sqlite.layerMemory,
  DocumentText.layer,
  NodeCrypto.layerSecureRandom,
).pipe(
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "chorus-attachments-" })),
  Layer.provideMerge(NodeServices.layer),
);

it.effect(
  "binds mixed uploads to their room, keeps original bytes for two recipients and removes rejected copies",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const sql = yield* SqlClient.SqlClient;
      const { attachmentsDir } = yield* ServerConfig.ServerConfig;
      yield* fs.makeDirectory(attachmentsDir, { recursive: true });
      yield* sql`INSERT INTO projection_projects(project_id,title,workspace_root,scripts_json,created_at,updated_at)
      VALUES ('a','alpha',${attachmentsDir},'[]','2026-12-01','2026-12-01')`;
      const received = new Map<string, string[]>();
      const company = yield* makeCompany((_text, _model, _project, files, ctx) =>
        Effect.gen(function* () {
          const texts: string[] = [];
          for (const file of files) {
            const filePath = resolveAttachmentPath({ attachmentsDir, attachment: file });
            assert.equal(parseThreadSegmentFromAttachmentId(file.id), room);
            texts.push(yield* fs.readFileString(filePath!).pipe(Effect.orDie));
          }
          received.set(ctx.person.id, texts);
          return { reply: "收到", invitations: [] };
        }),
      );
      const dispatch = yield* withAttachmentClaims(company.command);
      const send = (input: CollaborationCommand) =>
        dispatch(input, "desktop-session-one", "desktop-bootstrap");
      yield* send({ kind: "create", projectId: "a", room });
      yield* send({ kind: "grant", enabled: true });
      for (const [id, name] of [
        [first, "设计"],
        [second, "验收"],
      ] as const) {
        yield* send({
          kind: "save",
          profile: { id, name, role: name, soul: "核实附件", model: null },
        });
        yield* send({ kind: "member", room, person: id, join: true });
      }
      const files: MessageAttachment[] = [
        {
          type: "file",
          id: createPendingAttachmentId("txt"),
          name: "需求.txt",
          mimeType: "text/plain",
          sizeBytes: 5,
        },
        {
          type: "image",
          id: createPendingAttachmentId(),
          name: "图.png",
          mimeType: "image/png",
          sizeBytes: 3,
        },
      ];
      yield* fs.writeFileString(path.join(attachmentsDir, files[0]!.id + ".txt"), "hello");
      yield* fs.writeFileString(path.join(attachmentsDir, files[1]!.id + ".png"), "png");
      const request = {
        kind: "send",
        requestId: "4cfad617-5db4-4827-b421-c57eb47bca43",
        room,
        to: first,
        recipients: [first, second],
        text: "",
        files,
      } as const;
      assert.isTrue(isCommand(request));
      const list = fs
        .readDirectory(attachmentsDir)
        .pipe(Effect.map((items) => items.filter((f) => f.startsWith(room))));
      assert.isTrue(yield* Effect.isFailure(send({ ...request, files: [] })));
      const scope = {
        access: "brief",
        person: second,
        version: 0,
        files: [],
        messages: false,
        images: true,
      } as const;
      yield* send({ kind: "scope", room, scope });
      assert.isTrue(yield* Effect.isFailure(send(request)));
      assert.isEmpty(yield* list);
      assert.equal(received.size, 0);
      yield* send({ kind: "scope", room, scope: { ...scope, version: 1, messages: true } });
      yield* send(request);
      const idle = company.subscribe(room, undefined, "desktop-bootstrap").pipe(
        Stream.filter((s) => !s.active.includes(room)),
        Stream.runHead,
        Effect.flatMap(Effect.fromOption),
      );
      const result = yield* idle;
      const message = result.messages.find((m) => m.author === "user")!;
      assert.include(message.body, "需求.txt");
      assert.equal(message.recipient, first);
      const change = {
        kind: "editMessage",
        room,
        seq: message.seq,
        text: "补正说明",
        revision: 0,
      } as const;
      assert.isTrue(yield* Effect.isFailure(dispatch(change, "other-session", "other-device")));
      yield* dispatch(change, "desktop-session-two", "desktop-bootstrap");
      assert.equal(
        (yield* idle).messages.find((m) => m.seq === message.seq)?.edits?.[0]?.text,
        "补正说明",
      );
      assert.deepEqual(received.get(first), ["hello", "png"]);
      assert.deepEqual(received.get(second), ["hello", "png"]);
      const saved = yield* list;
      assert.isAtLeast(saved.length, 2);
      yield* send(request);
      assert.deepEqual(yield* list, saved);
      const original = message.files;
      yield* send({ ...request, requestId: first, files: original });
      assert.equal((yield* idle).messages.findLast((m) => m.author === "user")?.recipient, first);
      assert.deepEqual(yield* list, saved);
      yield* send({ kind: "send", text: "HELLODEMO", to: "supervisor", room, requestId: second });
      assert.equal(
        (yield* idle).messages.find((m) => m.body === "HELLODEMO")?.recipient,
        "supervisor",
      );
      yield* send({ kind: "create", projectId: "a", room: second });
      assert.isTrue(
        yield* Effect.isFailure(
          send({
            kind: "send",
            to: "supervisor",
            text: "",
            room: second,
            requestId: room,
            files: original,
          }),
        ),
      );
      const selected = sharedAttachments([message], [message.seq], []);
      assert.deepEqual(
        selected.map((f) => f.name),
        ["需求.txt"],
      );
      assert.isFalse(canReceiveAttachments(scope, selected));
      const images = sharedAttachments([message], [], [message.seq]);
      assert.deepEqual(
        images.map((f) => f.name),
        ["图.png"],
      );
      assert.isTrue(canReceiveAttachments(scope, images));
    }).pipe(Effect.provide(layer)),
);
