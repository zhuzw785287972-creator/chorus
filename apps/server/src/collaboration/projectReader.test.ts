import { expect, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import { McpInvocationContext } from "../mcp/McpInvocationContext.ts";
import { HandlersLayer } from "../mcp/McpToolAccess.ts";
import * as Sqlite from "../persistence/Sqlite.ts";
import { gitAt } from "./files.ts";
import { layer, Reader } from "./projectReader.ts";

const thread = ThreadId.make("collab-room-one");
const deps = HandlersLayer.layer(layer).pipe(
  Layer.provideMerge(Sqlite.layerMemory),
  Layer.provideMerge(NodeServices.layer),
);

it.effect("serves only the room checkout and invalidates access on branch or room changes", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const sql = yield* SqlClient.SqlClient;
    const tmp = yield* fs.realPath(yield* fs.makeTempDirectoryScoped({ prefix: "reader-" }));
    const root = path.join(tmp, "project");
    const selected = path.join(tmp, "selected");
    const git = (cwd: string, ...args: string[]) => Effect.promise(() => gitAt(cwd, args));
    yield* fs.makeDirectory(root);
    yield* git(root, "init", "-b", "main");
    yield* fs.writeFileString(path.join(root, "file.txt"), "original");
    yield* git(root, "add", "file.txt");
    yield* git(root, "-c", "user.name=test", "-c", "user.email=t@t", "commit", "-m", "init");
    yield* git(root, "worktree", "add", "-b", "topic", selected);
    yield* fs.writeFileString(path.join(selected, "file.txt"), "room-only");

    yield* sql`INSERT INTO projection_projects(project_id,title,workspace_root,scripts_json,created_at,updated_at)
      VALUES('p','project',${root},'[]','2026','2026')`;
    yield* sql`INSERT INTO collaboration_rooms(id,project_id,title,worktree_path,workspace_version)
      VALUES('r','p','room',${selected},1)`;
    yield* sql`INSERT INTO collaboration_members(room,person) VALUES('r','supervisor')`;
    yield* sql`INSERT INTO collaboration_messages(seq,room,author,name,body,at) VALUES(1,'r','user','me','read','2026')`;
    yield* sql`INSERT INTO collaboration_executions(id,room,person,name,source,thread_id,mode,requested,state,created,updated,files,workspace,profile,instruction,grant_version,access,workspace_version)
      VALUES('e','r','supervisor','lead',1,${thread},'supervisor','{}','running','2026','2026','[]',${selected},'{}','read',0,'project',1)`;
    yield* sql`INSERT INTO orchestration_v2_projection_threads(thread_id,project_id,title,default_provider,runtime_mode,interaction_mode,created_at,updated_at,payload_json)
      VALUES(${thread},'p','work','codex','approval-required','default','2026','2026',json_object('worktreePath',${selected},'branch','topic'))`;
    const tools = yield* Reader;
    const read = tools.handle("collaboration_read", { file: "file.txt" }).pipe(
      Stream.unwrap,
      Stream.runLast,
      Effect.flatMap(Effect.fromOption),
      Effect.map(({ result }) => result),
    );
    expect(yield* read).toContain("room-only");
    yield* git(selected, "switch", "-c", "other");
    expect(yield* read).toMatchObject({ code: "capability_denied" });
    yield* git(selected, "switch", "topic");
    yield* sql`UPDATE collaboration_rooms SET workspace_version=2 WHERE id='r'`;
    expect(yield* read).toMatchObject({ code: "capability_denied" });
  }).pipe(
    Effect.provide(deps),
    Effect.provideService(McpInvocationContext, {
      environmentId: EnvironmentId.make("local"),
      requestNamespace: "test",
      thread: {
        threadId: thread,
        providerSessionId: "session",
        providerInstanceId: ProviderInstanceId.make("codex"),
      },
      client: undefined,
      capabilities: new Set(["orchestration"] as const),
      issuedAt: 0,
    }),
  ),
);
