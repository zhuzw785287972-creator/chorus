import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as ServerConfig from "../config.ts";
import { withThreadTools } from "../cli/thread.ts";
import { launchCommandId } from "../mcp/threadAccess.ts";
import { teamHome } from "./mode.ts";
import { TeamStore, check, type Job, isServerReady } from "./team.ts";

type Binding = { id: string; job: string };
function update(
  s: TeamStore,
  key: Binding,
  fn: (t: ReturnType<TeamStore["load"]>, j: Job) => void,
) {
  s.tx(() => {
    const t = s.load(key.id);
    const j = t.jobs.find((x) => x.id === key.job);
    check(j && t.state === "active" && s.active(t.supervisor), "Inactive task");
    const before = JSON.stringify(t);
    fn(t, j);
    if (before !== JSON.stringify(t)) s.save(t);
  });
}
function block(s: TeamStore, key: Binding, details: string) {
  const t = s.load(key.id);
  if (t.state !== "active") return;
  update(s, key, (task, j) => {
    j.state = "blocked";
    j.receipt = details;
    if (j.type !== "note") {
      task.state = "blocked";
      task.error = details;
    }
    s.audit(task.id, "blocked", { job: j.id, details });
  });
}

export function reconcile(s: TeamStore, key: Binding) {
  update(s, key, (t, j) => {
    if (j.state === "sending") {
      const receipt = s.native
        .prepare(
          "SELECT run_id, thread_id FROM orchestration_v2_projection_messages WHERE message_id=?",
        )
        .get(j.message!);
      if (!receipt) throw new Error("Receipt unknown. Do not restart automatically.");
      check(
        j.thread === receipt.thread_id && receipt.run_id && (!j.run || j.run === receipt.run_id),
        "Wrong receipt",
      );
      j.run = String(receipt.run_id);
      j.state = j.type === "note" ? "done" : "running";
      j.receipt = "recovered";
      s.audit(t.id, "recovered", { job: j.id, thread: j.thread, run: j.run });
    }
    if (j.state !== "running") return;
    const row = s.native
      .prepare("SELECT status FROM orchestration_v2_projection_runs WHERE thread_id=? AND run_id=?")
      .get(j.thread!, j.run!);
    check(row, "Run missing");
    if (["failed", "cancelled", "interrupted"].includes(String(row.status)))
      throw new Error("Run " + row.status);
    if (row.status !== "completed") return;
    const result = s.native
      .prepare(
        "SELECT payload_json FROM orchestration_v2_projection_messages WHERE run_id=? AND thread_id=? AND role='assistant' AND streaming=0 ORDER BY created_at DESC,rowid DESC LIMIT 1",
      )
      .get(j.run!, j.thread!);
    check(result, "Missing delivery");
    s.finish(t, j, JSON.parse(String(result.payload_json)).text);
  });
}

// Record the native identity before transport. A new MCP connection has a new namespace.
const dispatch = (s: TeamStore, key: Binding, home: string) =>
  withThreadTools(
    { baseDir: Option.some(home), json: true, clientLabel: "Team dispatcher", supervised: true },
    (tools, namespace) =>
      Effect.gen(function* () {
        const command = yield* launchCommandId(namespace, key.job);
        const t = s.load(key.id);
        const j = t.jobs.find((x) => x.id === key.job)!;
        const existing = j.thread;
        const id = existing ?? command;
        const message = existing
          ? "message:mcp:" + encodeURIComponent(namespace) + ":thread-send:" + j.id
          : command;
        update(s, key, (task, entry) => {
          check(
            entry.state === "queued" &&
              task.phase === entry.phase &&
              s.root(task.project) === task.root,
            "Invalid dispatch",
          );
          if (existing) {
            const dest = s.native
              .prepare(
                "SELECT project_id,runtime_mode FROM orchestration_v2_projection_threads WHERE thread_id=? AND deleted_at IS NULL",
              )
              .get(existing);
            check(
              dest?.project_id === task.project && dest.runtime_mode === "approval-required",
              "Untrusted target",
            );
            if (entry.type === "note") {
              const live = s.native
                .prepare(
                  "SELECT status FROM orchestration_v2_projection_runs WHERE thread_id=? AND run_id=?",
                )
                .get(existing, entry.run!);
              check(live?.status === "running", "Target no longer running");
            }
          }
          entry.thread = id;
          entry.message = message;
          entry.state = "sending";
          s.audit(task.id, "sending", { job: entry.id, thread: id, message });
        });
        const common = { clientRequestId: j.id, message: j.prompt };
        const result = yield* tools.call(
          existing ? "t3_thread_send" : "t3_thread_launch",
          existing
            ? { ...common, threadId: existing, mode: j.type === "note" ? "steer" : "queue" }
            : {
                ...common,
                projectId: t.project,
                title: [t.number, j.employee, j.phase].join(" · "),
                runtimeMode: "approval-required",
                workspaceStrategy: { type: "root" },
                modelSelection: { instanceId: "codex", model: t.model },
              },
          Schema.Unknown,
        );
        const response = result as { threadId: string; runId: string; delivery?: string };
        update(s, key, (task, entry) => {
          check(
            response.threadId === id &&
              response.runId &&
              (!entry.run || entry.run === response.runId),
            "Unexpected T3 receipt",
          );
          entry.run = response.runId;
          entry.receipt = response.delivery ?? "started";
          entry.state = entry.type === "note" ? "done" : "running";
          s.audit(task.id, "sent", {
            job: entry.id,
            thread: id,
            run: response.runId,
            receipt: entry.receipt,
          });
        });
      }),
  );

const tick = Effect.fn("team.tick")(function* (store: TeamStore, home: string) {
  const active = store.db
    .prepare("SELECT id FROM tasks WHERE json_extract(body,'$.state')='active'")
    .all();
  for (const row of active) {
    const task = store.load(String(row.id));
    for (const j of task.jobs.toSorted(
      (a, b) => Number(b.type === "note") - Number(a.type === "note"),
    )) {
      if (j.state === "done" || j.state === "blocked") continue;
      const key = { id: task.id, job: j.id };
      const work =
        j.state === "queued"
          ? dispatch(store, key, home)
          : Effect.sync(() => reconcile(store, key));
      yield* work.pipe(
        Effect.catchCause((cause) =>
          Effect.sync(() => {
            const entry = store.load(key.id).jobs.find((job) => job.id === j.id);
            if (entry?.state === "sending" && j.state === "queued") return;
            block(store, key, String(cause).slice(0, 500));
          }),
        ),
      );
      if (store.load(task.id).state !== "active") break;
    }
  }
});

export const start = Effect.fn("team.start")(function* (
  config: ServerConfig.ServerConfig["Service"],
) {
  const home = teamHome;
  check(
    home &&
      home === config.baseDir &&
      config.stateDir === home + "/userdata" &&
      config.host === "127.0.0.1",
    "Team server requires an explicit dedicated loopback home",
  );
  const run = Effect.gen(function* () {
    while (true) {
      yield* Effect.sleep("350 millis");
      if (isServerReady(config.serverRuntimeStatePath)) break;
    }
    const store = new TeamStore(config.stateDir);
    return yield* Effect.forever(
      tick(store, home).pipe(Effect.andThen(Effect.sleep("400 millis"))),
    ).pipe(Effect.ensuring(Effect.sync(() => store.close())));
  });
  yield* Effect.forkChild(
    run.pipe(Effect.tapCause((cause) => Effect.logError("Team dispatcher stopped", cause))),
  );
});
