import { validateChecks } from "./verification.ts";
import { planPaths } from "./trees.ts";
import { selectFiles } from "./quality.ts";
import {
  CollaborationError,
  type CollaborationReply,
  type Execution,
  PlanDocument,
  Capture,
  type Plan,
  type PlanDraft,
  type Checklist,
  type Profile,
} from "@t3tools/contracts/collaboration";
import * as Schema from "effect/Schema";
import { ModelSelection } from "@t3tools/contracts/modelSelection";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as SqlClient from "effect/sql/SqlClient";
import { decodeReceipts, modelReceipts } from "./usage.ts";
import { fingerprint, local } from "./files.ts";
import { resolveGlobalWorkspace, resolveRoomWorkspace } from "./roomWorkspace.ts";
import * as Option from "effect/Option";
import { checkPlan, planBaseline, targetFor } from "./planFiles.ts";

const decodeCapture = Schema.decodeEffect(Schema.fromJsonString(Capture));
const decodePlan = Schema.decodeEffect(Schema.fromJsonString(PlanDocument));
const decodeSources = Schema.decodeEffect(Schema.fromJsonString(Schema.Array(Schema.Int)));
const decodeModel = Schema.decodeEffect(Schema.fromJsonString(ModelSelection));
const decodeFiles = Schema.decodeEffect(Schema.fromJsonString(Schema.Array(Schema.String)));
export const json = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const isFailure = Schema.is(CollaborationError);
const fail = (message: string) => new CollaborationError({ message });
const now = DateTime.now.pipe(Effect.map(DateTime.formatIso));
type Draft = NonNullable<(typeof CollaborationReply.Type)["checklist"]>;
type RunInput = {
  slot?: { parent: string; slot: number } | undefined;
  scopeVersion?: number;
  access?: string;
  materials?: readonly number[];
  replaces?: string | null;
  rationale?: string | null;
} & Pick<Execution, "source" | "parent" | "mode" | "files" | "workspace" | "plan"> & {
    room: string;
    person: Profile;
    model: ModelSelection;
    instruction: string;
    version: number;
  };
type StoredPlan = Pick<Plan, "approval" | "approvedAt" | "revoked" | "replacedBy"> & {
  document: string;
};

export const makeJournal = Effect.fn("Collaboration.journal")(function* (
  directory: string,
  scratchRoot?: Effect.Effect<Option.Option<string>>,
) {
  const sql = yield* SqlClient.SqlClient;
  const random = yield* SecureRandom.SecureRandom;
  const binding = Effect.fn("Collaboration.binding")(function* (room: string) {
    const [row] = yield* sql<{
      project: string;
      projectRoot: string;
      global: number;
      origin: string | null;
      worktreePath: string | null;
      branch: string | null;
      workspaceVersion: number;
    }>`SELECT p.project_id AS project,p.workspace_root AS "projectRoot",r.is_global AS "global",r.origin,
      r.worktree_path AS "worktreePath",
      r.branch,r.workspace_version AS "workspaceVersion" FROM collaboration_rooms r
      JOIN projection_projects p ON p.project_id=r.project_id WHERE r.id=${room} AND p.deleted_at IS NULL`;
    if (!row) return yield* fail("当前会话的项目不存在。");
    return row;
  });
  const root = Effect.fn("Collaboration.root")(function* (room: string) {
    const row = yield* binding(room);
    if (row.global) {
      if (!scratchRoot || !Option.contains(yield* scratchRoot, row.projectRoot))
        return yield* fail("全局对话目录已变化，未切换到其他项目。");
      const root = yield* local(() => resolveGlobalWorkspace(row.projectRoot, row.worktreePath));
      return { ...row, root, branch: null };
    }
    const current = yield* local(() => resolveRoomWorkspace(row.projectRoot, row.worktreePath));
    return { ...row, ...current };
  });
  const plans = Effect.fn("Collaboration.plans")(function* (room: string, linked = false) {
    const selection = linked
      ? sql`room IN (SELECT id FROM collaboration_rooms WHERE origin=${room})`
      : sql`room=${room}`;
    const rows =
      yield* sql<StoredPlan>`SELECT document,approval,approved_at AS "approvedAt",revoked,replaced_by AS "replacedBy" FROM collaboration_plans WHERE ${selection} ORDER BY seq`;
    return yield* Effect.forEach(rows, ({ document, ...status }) =>
      decodePlan(document).pipe(Effect.map((doc) => ({ ...doc, ...status }))),
    );
  });
  const list = Effect.fn("Collaboration.list")(function* (room: string) {
    const [row] = yield* sql<
      Omit<Checklist, "sources"> & { sources: string }
    >`SELECT version,author,text,sources,at,origin FROM collaboration_lists WHERE room=${room} ORDER BY version DESC LIMIT 1`;
    return row ? { ...row, sources: yield* decodeSources(row.sources) } : null;
  });
  const references = Effect.fn("Collaboration.references")(function* (
    room: string,
    sources: readonly number[],
  ) {
    const [count] = yield* sql<{
      n: number;
    }>`SELECT count(*) AS n FROM collaboration_messages WHERE room=${room} AND seq IN (SELECT value FROM json_each(${yield* json(sources)}))`;
    if (count?.n !== new Set(sources).size) return yield* fail("引用的消息不属于本群。");
  });
  const assertOwner = Effect.fn("Collaboration.owner")(function* (room: string, author: string) {
    if (
      !(yield* sql`SELECT 1 FROM collaboration_rooms WHERE id=${room} AND manager=${author}`)
        .length ||
      !(yield* sql`SELECT 1 FROM collaboration_members WHERE room=${room} AND person=${author}`)
        .length
    )
      return yield* fail("只有本群助理可以提交方案和清单。");
  });
  const update = Effect.fn("Collaboration.update")(function* (
    room: string,
    author: string,
    origin: number,
    request: string,
    draft: Draft,
  ) {
    yield* assertOwner(room, author);
    if (
      (yield* sql`SELECT 1 FROM collaboration_lists WHERE room=${room} AND request=${request}`)
        .length
    )
      return;
    const current = yield* list(room);
    if ((current?.version ?? 0) !== draft.base)
      return yield* fail("助理清单已有新版本，请重新读取后再更新。");
    let text = draft.text.trim();
    if (draft.before !== undefined) {
      const old = current?.text ?? "";
      if (
        !old.includes(draft.before) ||
        old.indexOf(draft.before) !== old.lastIndexOf(draft.before)
      )
        return yield* fail("局部更新没有对应唯一的清单原文，保留已有内容。");
      text = old.replace(draft.before, () => draft.text);
      if (text.length > 24000) return yield* fail("清单过长，请助理先整理现有内容。");
    }
    if ((!current && !text) || text === current?.text) return;
    yield* references(room, [origin, ...draft.sources]);
    yield* sql`INSERT INTO collaboration_lists(room,version,author,text,sources,at,origin,request)
  VALUES(${room},${draft.base + 1},${author},${text},${yield* json(draft.sources)},${yield* now},${origin},${request})`;
  });
  const submit = Effect.fn("Collaboration.submit")(function* (
    room: string,
    manager: string,
    seq: number,
    draft: PlanDraft,
  ) {
    yield* assertOwner(room, manager);
    yield* references(room, [seq, ...draft.sources]);
    if (draft.sources.some((n) => n >= seq)) return yield* fail("请引用本群已发布的真实依据。");
    if (!draft.sources.length || !draft.body.trim() || !draft.acceptance.trim())
      return yield* fail("方案需要真实的依据、内容和验收条件。");
    const existing = yield* plans(room);
    const previous = existing.find((p) => p.seq === draft.revises);
    if (draft.revises != null && (!previous || previous.replacedBy))
      return yield* fail("只能修订当前会话的最新方案。");
    const { project, root: dir } = yield* root(room);
    if (!draft.files.length) return yield* fail("方案须指定允许写入的文件。");
    yield* Effect.try({
      try: () => validateChecks(draft),
      catch: (error) => (isFailure(error) ? error : fail("验收命令无效。")),
    });
    const baseline = yield* planBaseline(dir, planPaths(draft));
    const target = targetFor(directory, room, yield* random.uuidV4());
    const document = {
      ...draft,
      ...baseline,
      manager,
      seq,
      root: dir,
      room,
      project,
      target,
      version: (previous?.version ?? 0) + 1,
    };
    const digest = fingerprint(document);
    yield* sql`INSERT INTO collaboration_plans(seq,room,document) VALUES(${seq},${room},${yield* json({ ...document, digest })})`;
    if (previous)
      yield* sql`UPDATE collaboration_plans SET replaced_by=${seq} WHERE seq=${previous.seq}`;
  });
  const findPlan = Effect.fn("Collaboration.findPlan")(function* (
    room: string,
    seq: number,
    digest: string,
    manager: string,
  ) {
    const plan = (yield* plans(room)).find((p) => p.seq === seq);
    if (
      !plan ||
      plan.manager !== manager ||
      plan.revoked ||
      plan.replacedBy ||
      plan.digest !== digest
    )
      return yield* fail("方案不存在、已撤销或有新版本，请重新核对。");
    return plan;
  });
  const permission = Effect.fn("Collaboration.permission")(function* (
    room: string,
    seq: number,
    digest: string,
    manager: string,
  ) {
    const plan = yield* findPlan(room, seq, digest, manager);
    const current = yield* root(room);
    if (
      current.root !== plan.root ||
      current.project !== plan.project ||
      (plan.tree && (current.branch ?? "HEAD") !== plan.tree.branch)
    )
      return yield* fail("方案与当前项目或工作树不匹配。");
    return plan;
  });
  const approve = Effect.fn("Collaboration.approve")(function* (
    p: Plan,
    seq: number,
    operator: string,
    version: number,
  ) {
    const contents = yield* checkPlan(p);
    const at = yield* now;
    const approved =
      yield* sql`UPDATE collaboration_plans SET approval=${seq},approved_at=${at},operator=${operator} WHERE seq=${p.seq} AND approval IS NULL AND revoked IS NULL AND replaced_by IS NULL RETURNING seq`;
    if (!approved.length) return yield* fail("批准记录已变化。");
    yield* sql`INSERT INTO collaboration_delivery_baselines(plan,contents,workspace_version)
      SELECT ${p.seq},${yield* json(selectFiles(p.files, contents))},workspace_version FROM collaboration_rooms WHERE id=${p.room}`;
    yield* sql`INSERT INTO collaboration_wakes(source,room,manager,grant_version,plan) VALUES(${seq},${p.room},${p.manager},${version},${p.seq})`;
    return { ...p, approval: seq, approvedAt: at };
  });
  const revoke = (seq: number, message: number) =>
    sql`UPDATE collaboration_plans SET revoked=${message} WHERE seq=${seq} AND revoked IS NULL`;
  const requirePlan = Effect.fn("Collaboration.requirePlan")(function* (p: Plan) {
    const latest = yield* permission(p.room, p.seq, p.digest, p.manager);
    if (!p.approval || latest.approval !== p.approval) return yield* fail("该版方案尚未获准开发。");
  });
  const executions = Effect.fn("Collaboration.executions")(function* (
    room: string,
    filter?: { result: number } | { reviews: true },
  ) {
    const selection = !filter
      ? sql``
      : "result" in filter
        ? sql`AND x.result=${filter.result}`
        : sql`AND x.result IS NOT NULL AND x.result<>0 AND x.state='ended'
          AND x.capture IS NOT NULL AND x.mode IN ('review','test')`;
    const rows = yield* sql<
      Omit<Execution, "receipts" | "requested" | "sent" | "files" | "materials" | "capture"> & {
        receipts: string;
        capture: string | null;
        materials: string;
        requested: string;
        sent: string | null;
        files: string;
      }
    >`SELECT id,person,name,source,parent,mode,plan,created,updated,state,replaces,rationale,
    access,materials,capture,instruction,json_extract(profile,'$.ruleVersion') AS "ruleVersion",requested,
    COALESCE((SELECT json_extract(r.payload_json,'$.modelSelection') FROM orchestration_v2_projection_runs r
      WHERE r.thread_id=x.thread_id AND r.run_id=x.run_id),x.sent) AS sent,actual,files,workspace,thread_id AS "threadId",run_id AS "runId",result,reason,evidence,revision,
     ${modelReceipts(sql)} AS receipts
     FROM collaboration_executions x WHERE room=${room} ${selection} ORDER BY rowid`;
    return yield* Effect.forEach(rows, (x) =>
      Effect.gen(function* () {
        const receipts = yield* decodeReceipts(x.receipts);
        const models = receipts.flatMap((r) => (r.model ? [r.model] : (r.usage?.models ?? [])));
        return {
          ...x,
          receipts,
          actual: [...new Set(models)].join("、") || x.actual,
          capture: x.capture ? yield* decodeCapture(x.capture) : null,
          materials: yield* decodeSources(x.materials),
          requested: yield* decodeModel(x.requested),
          sent: x.sent ? yield* decodeModel(x.sent) : null,
          files: yield* decodeFiles(x.files),
        };
      }),
    );
  });
  const queue = Effect.fn("Collaboration.queue")(function* (work: RunInput) {
    const {
      person,
      room,
      source,
      parent,
      mode,
      model,
      files,
      workspace,
      plan,
      instruction,
      version,
    } = work;
    const id = yield* random.uuidV4();
    const at = yield* now;
    const { avatarImage: _, ...profile } = person;
    yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* sql`INSERT INTO collaboration_executions (id,room,person,name,source,parent,mode,plan,requested,state,created,updated,files,workspace,profile,instruction,grant_version,replaces,rationale,access,materials,scope_version)
    VALUES(${id},${room},${person.id},${person.name},${source},${parent},${mode},${plan},${yield* json(model)},'queued',${at},${at},${yield* json(files)},${workspace},${yield* json(profile)},${instruction},${version},${work.replaces ?? null},${work.rationale ?? null},${work.access ?? "project"},${yield* json(work.materials ?? [])},${work.scopeVersion ?? null})`;
        if (work.slot)
          yield* sql`UPDATE collaboration_dispatches SET attempt=${id} WHERE parent=${work.slot.parent} AND slot=${work.slot.slot} AND result IS NULL`;
        if (!parent)
          yield* sql`UPDATE collaboration_wakes SET consumed=${id} WHERE source=${source} AND room=${room} AND failure IS NULL`;
      }),
    );
    return id;
  });
  const started = Effect.fn("Journal.started")(function* (
    id: string,
    thread: string,
    run: string,
    sent: ModelSelection,
  ) {
    yield* sql`UPDATE collaboration_executions SET state='running',thread_id=${thread},run_id=${run},sent=${yield* json(sent)},updated=${yield* now} WHERE id=${id} AND state='queued'`;
  });
  const ended = Effect.fn("Journal.ended")(function* (
    id: string,
    result: number | null,
    reason: string | null,
    evidence: string | null = null,
    revision: string | null = null,
    state: Execution["state"] = reason ? "error" : "ended",
  ) {
    yield* sql`UPDATE collaboration_executions SET state=${state},reason=${reason},updated=${yield* now},result=${result},evidence=${evidence},revision=${revision}
   WHERE id=${id} AND state IN ('running','queued')`;
  });
  const record = Effect.fn("Collaboration.recordEvidence")(function* (
    id: string,
    capture: Capture,
  ) {
    yield* sql`UPDATE collaboration_executions SET capture=${yield* json(capture)},workspace=${capture.location} WHERE id=${id}`;
  });
  const published = Effect.fn("Collaboration.published")(function* (p: Plan) {
    const [last] = yield* sql<{
      revision: string;
    }>`SELECT revision FROM collaboration_executions WHERE plan=${p.seq} AND mode='edit' AND revision IS NOT NULL ORDER BY result DESC LIMIT 1`;
    return last?.revision ?? null;
  });
  // 复测只能复用上次在同一授权下实测过的交付和命令，不恢复开发权限。
  const requireRetest = Effect.fn("Collaboration.requireRetest")(function* (
    plan: Plan,
    current: Capture,
    version: number,
  ) {
    const [previous] = yield* sql<{ capture: string }>`SELECT capture FROM collaboration_executions
      WHERE room=${plan.room} AND plan=${plan.seq} AND grant_version=${version}
        AND mode='test' AND state='ended' AND result IS NOT NULL AND revision=${current.revision}
        AND json_array_length(capture,'$.checks')>0 ORDER BY result DESC LIMIT 1`;
    if (!previous || !current.delivery || current.delivery !== current.revision)
      return yield* fail("找不到当前授权下同版交付的实测记录，请重新确认验收范围。");
    const last = yield* decodeCapture(previous.capture);
    if (
      last.delivery !== current.delivery ||
      last.origin !== current.origin ||
      last.scope.length !== current.scope.length ||
      current.scope.some((file) => !last.scope.includes(file)) ||
      fingerprint(last.checks.map((c) => c.argv)) !== fingerprint(plan.checks)
    )
      return yield* fail("交付、复测范围或命令已有变化，不能沿用原测试授权。");
  });
  const receipts = (p: Plan) =>
    sql<{
      name: string;
      result: number;
      evidence: string;
      revision: string;
    }>`SELECT name,result,evidence,revision FROM collaboration_executions WHERE plan=${p.seq} AND revision IS NOT NULL ORDER BY result`;
  return {
    binding,
    root,
    plans,
    list,
    update,
    submit,
    findPlan,
    permission,
    approve,
    revoke,
    requirePlan,
    requireRetest,
    queue,
    started,
    ended,
    executions,
    receipts,
    published,
    record,
    references,
  };
});
