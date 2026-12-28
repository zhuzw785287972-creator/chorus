import * as NodeServices from "@effect/platform-node/NodeServices";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { layerMemory } from "../persistence/Sqlite.ts";
import { assert, it } from "@effect/vitest";
import { CommandId, MessageId, ThreadId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as Ref from "effect/Ref";
import {
  makeCapturingCodexAdapter,
  type CapturedTurn,
} from "../../testkit/CapturingCodexAdapter.ts";
import { layerWithRegistry } from "../../testkit/ProviderReplayHarness.ts";
import { OrchestratorV2 } from "../orchestration-v2/Orchestrator.ts";
import { layerSingle } from "../orchestration-v2/ProviderAdapterRegistry.ts";
import { prepareNativePrompt } from "./nativeThreads.ts";
import { clearPrompt, ManagedThread } from "./managed.ts";
import { employeePrompt } from "./instructions.ts";

it.live(
  "compacts only after a successful attempt on the same native thread and keeps the full transcript",
  () =>
    Effect.gen(function* () {
      const turns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
      const modelSelection = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" };
      const databaseLayer = Layer.effectDiscard(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const root = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
          yield* sql`INSERT INTO projection_projects(project_id,title,workspace_root,scripts_json,created_at,updated_at) VALUES('test','test',${root},'[]','2026-12-01','2026-12-01')`;
        }),
      ).pipe(Layer.provideMerge(layerMemory), Layer.provide(NodeServices.layer));
      const layer = layerWithRegistry(
        { name: "chorus-continuation" },
        layerSingle(
          makeCapturingCodexAdapter(turns, {
            response: "ok",
            modelSelection,
            // 只通过原生轮次事件报告用量。第 3 次缺失，第 4 次达到窗口的一半。
            contextUsage: (ordinal) =>
              ordinal === 3
                ? undefined
                : { usedTokens: ordinal === 4 ? 500 : 100, maxTokens: 1000 },
          }),
        ),
        { databaseLayer },
      );
      const threadId = ThreadId.make("collab-continuation");
      yield* Effect.gen(function* () {
        const engine = yield* OrchestratorV2;
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO collaboration_rooms(id,project_id,title) VALUES ('room','test','A')`;
        yield* sql`INSERT INTO collaboration_messages(seq,room,author,name,body,at)
          VALUES (1,'room','user','me','test','now')`;
        const base = { createdBy: "agent" as const, creationSource: "server" as const, threadId };
        yield* engine.dispatch({
          ...base,
          type: "thread.create",
          commandId: CommandId.make("create"),
          projectId: ProjectId.make("test"),
          title: "test",
          modelSelection,
          runtimeMode: "full-access",
          interactionMode: "default",
          branch: null,
          worktreePath: null,
        });
        const send = Effect.fn("send")(function* (ordinal: number, text: string) {
          yield* engine.dispatch({
            ...base,
            type: "message.dispatch",
            commandId: CommandId.make("cmd-" + ordinal),
            messageId: MessageId.make("msg-" + ordinal),
            text,
            attachments: [],
            dispatchMode: { type: "start_immediately" },
          });
          return yield* engine.streamStoredEvents.pipe(
            Stream.filter((s) => s.event.threadId === threadId),
            Stream.mapEffect(() => engine.getThreadProjection(threadId)),
            Stream.filter(
              (p) => p.runs.length === ordinal && p.runs.at(-1)?.status === "completed",
            ),
            Stream.runHead,
            Effect.flatMap(Effect.fromOption),
          );
        });
        const agent = { id: "reader", name: "甲", role: "检查", soul: "只读", model: null };
        const make = (question: string, prior?: string) =>
          employeePrompt(
            agent,
            "主助理",
            question,
            { "package.json": "内容".repeat(200) },
            false,
            null,
            prior,
          );
        let previous: string | undefined;
        const cases = [
          "initial",
          "same",
          "same",
          "noUsage",
          "atLimit",
          "same",
          "changed",
          "missing",
          "failed",
        ];
        for (const [index, scenario] of cases.entries()) {
          const ordinal = index + 1;
          const id = "msg-" + ordinal;
          const question = "问题 " + ordinal;
          const full = make(question);
          yield* sql`INSERT INTO collaboration_executions(id,room,person,name,source,mode,requested,state,created,updated,files,workspace,profile,instruction,grant_version,context_key)
            VALUES (${id},'room','reader','甲',1,'read','{}','queued','now','now','[]','','{"ruleVersion":1}',${question},1,'context')`;
          if (previous) {
            if (["changed", "missing", "failed"].includes(scenario)) {
              yield* sql`UPDATE orchestration_v2_projection_run_attempts
                SET payload_json=CASE ${scenario}
                  WHEN 'changed' THEN json_set(payload_json,'$.nativeThreadId','another-thread')
                  WHEN 'missing' THEN json_remove(payload_json,'$.nativeThreadId')
                  ELSE payload_json END,
                  status=CASE WHEN ${scenario}='failed' THEN 'failed' ELSE status END
                WHERE run_id=(SELECT run_id FROM collaboration_executions WHERE id=${"msg-" + index})`;
            }
            yield* prepareNativePrompt(sql, threadId, id, full, (prior) => {
              assert.equal(prior, previous);
              return make(question, prior);
            });
          }
          const projection = yield* send(ordinal, full).pipe(
            Effect.ensuring(Effect.sync(() => clearPrompt(id))),
          );
          const run = projection.runs.at(-1)!;
          yield* sql`UPDATE collaboration_executions SET state='ended', thread_id=${threadId},run_id=${run.id} WHERE id=${id}`;
          assert.equal(projection.messages.find((m) => m.id === id)?.text, full);
          const captured = yield* Ref.get(turns);
          assert.lengthOf(captured, ordinal);
          const expected = scenario === "same" ? make(question, previous) : full;
          if (scenario === "same") assert.isBelow(expected.length, full.length);
          assert.equal(captured[index]!.text, expected, scenario);
          previous = full;
        }
      }).pipe(
        Effect.provideService(ManagedThread, threadId),
        Effect.provide(Layer.merge(layer, databaseLayer)),
      );
    }),
);
