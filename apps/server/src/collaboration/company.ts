import { assignment, makeRecovery, uncertain, type Dispatch } from "./recovery.ts";
import {
  makeUpdates,
  makeNativeControls,
  queuedControls,
  type Controls,
  type ControlInput,
} from "./controls.ts";
import * as ServerConfig from "../config.ts";
import { json, makeJournal } from "./journal.ts";
import { makePeople } from "./people.ts";
import { applyChanges } from "./planFiles.ts";
import { local, readMaterials, type Contents } from "./files.ts";
import { planPaths } from "./trees.ts";
import { prepare, describe, editedSnapshot, checkSnapshot } from "./quality.ts";
import { formatChecks, verifyCopy } from "./verification.ts";
import { employeeOutput, supervisorPrompt, employeePrompt } from "./instructions.ts";
import { DEFAULT_MODEL } from "@t3tools/contracts/model";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as ServerSettings from "../serverSettings.ts";
import {
  CollaborationError,
  type Plan,
  type Invitation,
  type CollaborationState,
  type CollaborationReply,
  type Execution,
  messageFiles,
  localGrokId,
  supervisorId,
  type CollaborationCommand,
  type Profile,
} from "@t3tools/contracts/collaboration";
import {
  type ChatImageAttachment,
  getProviderAttachmentLimitError,
} from "@t3tools/contracts/chatAttachment";
import {
  parseThreadSegmentFromAttachmentId,
  toSafeThreadAttachmentSegment,
} from "../attachmentStore.ts";
import { ProjectId } from "@t3tools/contracts/baseSchemas";
import { ModelSelection } from "@t3tools/contracts/modelSelection";
import { makeNativeAsk, makeValidator, type Ask } from "./nativeThreads.ts";
import * as DateTime from "effect/DateTime";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

export class Company extends Context.Service<
  Company,
  {
    readonly recover: Effect.Effect<void, CollaborationError>;
    readonly subscribe: (room: string) => Stream.Stream<CollaborationState, CollaborationError>;
    readonly command: (
      input: CollaborationCommand,
      operator?: string,
    ) => Effect.Effect<void, CollaborationError>;
  }
>()("t3/collaboration/company") {}

const fail = (message: string) => new CollaborationError({ message });
const addressedTo = (text: string, name: string) => {
  const next = text.charAt(name.length + 1);
  return text.startsWith("@" + name) && (!next || /[\s:：,，]/u.test(next));
};
const isFailure = Schema.is(CollaborationError);
const isId = Schema.is(Schema.String.check(Schema.isUUID()));
const decodeFiles = Schema.decodeEffect(Schema.fromJsonString(messageFiles));
const encodeFiles = Schema.encodeEffect(Schema.fromJsonString(messageFiles));
const storedModel = Schema.NullOr(Schema.fromJsonString(ModelSelection));
const encodeModel = Schema.encodeEffect(storedModel);
const decodeModel = Schema.decodeEffect(storedModel);
type Stored<T> = Omit<T, "model"> & { model: string | null };
const withSelection = <T extends { model: string | null }>({ model, ...row }: T) =>
  decodeModel(model).pipe(Effect.map((selection) => ({ ...row, model: selection })));
const problem = (cause: unknown) =>
  isFailure(cause) ? cause : fail("无法保存或读取会话，请刷新后重试。");
type Room = CollaborationState["rooms"][number];
type Line = CollaborationState["messages"][number];
type Member = CollaborationState["members"][number];

export const makeCompany = Effect.fn("Company.make")(function* (
  ask: Ask,
  initial: ModelSelection | null = null,
  directory = "",
  controls: Controls = queuedControls,
  validate: (selection: ModelSelection) => Effect.Effect<void, CollaborationError> = () =>
    Effect.void,
) {
  const sql = yield* SqlClient.SqlClient;
  const journal = yield* makeJournal(directory);
  const recovery = yield* makeRecovery;
  const people = yield* makePeople();
  const initialModel = initial ?? {
    instanceId: ProviderInstanceId.make("codex"),
    model: DEFAULT_MODEL,
  };
  yield* sql`UPDATE collaboration_profiles SET model=${yield* encodeModel(initialModel)} WHERE id=${supervisorId} AND model IS NULL`;
  const random = yield* SecureRandom.SecureRandom;
  const scope = yield* Effect.scope;
  const events = yield* PubSub.sliding<void>(1);
  const notify = PubSub.publish(events, undefined).pipe(Effect.asVoid);
  const updates = yield* makeUpdates(controls, notify);
  const active = new Map<string, Set<string>>();

  const profiles = Effect.fn("Company.profiles")(function* () {
    const rows = yield* sql<
      Omit<Stored<Profile>, "lead" | "workModel"> & { lead: number; workModel: string | null }
    >`SELECT id,name,role,soul,model,lead,work_model AS "workModel",avatar,avatar_image AS "avatarImage",department,
      (SELECT max(version) FROM collaboration_rules r WHERE r.person=p.id) AS "ruleVersion" FROM collaboration_profiles p ORDER BY rowid`;
    return yield* Effect.forEach(rows, ({ lead, workModel, ...row }) =>
      Effect.gen(function* () {
        return {
          ...(yield* withSelection(row)),
          lead: !!lead,
          workModel: yield* decodeModel(workModel),
        };
      }),
    );
  });
  const permission = Effect.fn("Company.permission")(function* (manager: string) {
    const [row] = yield* sql<{
      enabled: number;
      version: number;
    }>`SELECT enabled,grant_version AS version FROM collaboration_profiles WHERE id=${manager} AND lead=1`;
    if (!row) return yield* fail("缺少主管档案。");
    return row;
  });
  const timeline = (id: string) =>
    sql<
      Omit<Line, "files"> & { files: string }
    >`SELECT seq,author,name,body,at,quote,files FROM collaboration_messages WHERE room=${id} ORDER BY seq`.pipe(
      Effect.flatMap((rows) =>
        Effect.forEach(rows, (line) =>
          decodeFiles(line.files).pipe(Effect.map((files) => ({ ...line, files }))),
        ),
      ),
    );
  const read = Effect.fn("Company.read")(function* (room: string) {
    const rooms = yield* sql<
      Stored<Room>
    >`SELECT r.id,r.project_id AS "projectId",r.title,r.model,r.manager,
      (SELECT at FROM collaboration_messages WHERE room=r.id ORDER BY seq DESC LIMIT 1) AS "lastAt" FROM collaboration_rooms r
      JOIN projection_projects p ON p.project_id=r.project_id WHERE p.deleted_at IS NULL ORDER BY r.rowid DESC`.pipe(
      Effect.flatMap((rows) => Effect.forEach(rows, withSelection)),
    );
    const members =
      yield* sql<Member>`SELECT m.* FROM collaboration_members m JOIN collaboration_rooms r ON m.room=r.id
      JOIN projection_projects p ON p.project_id=r.project_id WHERE p.deleted_at IS NULL`;
    const visible = rooms.some((r) => r.id === room);
    return {
      room,
      rooms,
      updates: visible ? yield* updates.list(room) : [],
      inbox: visible ? yield* updates.inbox(room) : [],
      plans: visible ? yield* journal.plans(room) : [],
      checklist: visible ? yield* journal.list(room) : null,
      executions: visible ? yield* journal.executions(room) : [],
      company: (yield* sql<{ name: string }>`SELECT name FROM collaboration_company WHERE id=1`)[0]!
        .name,
      departments: (yield* sql<{
        name: string;
      }>`SELECT name FROM collaboration_departments ORDER BY rowid`).map((d) => d.name),
      profiles: yield* profiles(),
      enabled: !!(yield* permission(rooms.find((r) => r.id === room)?.manager ?? supervisorId))
        .enabled,
      permissions: (yield* sql<{
        manager: string;
        enabled: number;
      }>`SELECT id AS manager,enabled FROM collaboration_profiles WHERE lead=1`).map((row) => ({
        ...row,
        enabled: !!row.enabled,
      })),
      rules: yield* people.history(),
      scopes: visible ? yield* people.scopes(room) : [],
      members,
      active: [...active.keys()],
      responders: Array.from(active, ([room, people]) =>
        Array.from(people, (person) => ({ room, person })),
      ).flat(),
      workThreads: rooms.some((r) => r.id === room)
        ? yield* sql<{
            person: string;
            threadId: string;
          }>`SELECT person,thread_id AS "threadId" FROM collaboration_threads WHERE room=${room} ORDER BY rowid`
        : [],
      messages: rooms.some((r) => r.id === room) ? yield* timeline(room) : [],
    };
  });
  const subscribe = (room: string) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const sub = yield* PubSub.subscribe(events);
        const snapshot = sql.withTransaction(read(room)).pipe(Effect.mapError(problem));
        return Stream.concat(
          Stream.fromEffect(snapshot),
          Stream.fromSubscription(sub).pipe(Stream.mapEffect(() => snapshot)),
        );
      }),
    );
  const append = (
    room: string,
    author: string,
    name: string,
    body: string,
    request: string | null = null,
    quote: number | null = null,
    files = "[]",
  ) =>
    DateTime.now.pipe(
      Effect.flatMap(
        (now) => sql<{
          seq: number;
        }>`INSERT INTO collaboration_messages(room,author,name,body,at,request_id,quote,files)
      VALUES (${room},${author},${name},${body},${DateTime.formatIso(now)},${request},${quote},${files}) RETURNING seq`,
      ),
      Effect.map((rows) => rows[0]!.seq),
    );
  const guard = Effect.fn("Company.guard")(function* (manager: string, version: number) {
    const now = yield* permission(manager);
    if (!now.enabled || version !== now.version)
      return yield* fail("自主调度未授权或授权已变更，本次未继续邀请或指派员工。");
  });
  const register = Effect.fn("Company.register")(function* (
    p: Profile,
    edit: boolean,
    author = "user",
  ) {
    if (p.name === "我" || p.name.includes("@") || /[\n\r]/.test(p.name))
      return yield* fail("请使用有效的员工姓名。");
    const [taken] =
      yield* sql`SELECT id FROM collaboration_profiles WHERE name=${p.name} AND id<>${p.id}`;
    if (taken) return yield* fail("员工姓名已存在。");
    if (
      p.department &&
      (p.lead ||
        !(yield* sql`SELECT name FROM collaboration_departments WHERE name=${p.department}`).length)
    )
      return yield* fail("部门不存在或主管不能分配部门。");
    if (p.lead && (!p.model || p.workModel)) return yield* fail("请选择主管的默认 Agent 和模型。");
    if (p.model) yield* validate(p.model);
    if (p.workModel) yield* validate(p.workModel);
    const work = yield* encodeModel(p.workModel ?? null);
    const selection = yield* encodeModel(p.model);
    if (edit) {
      yield* sql`UPDATE collaboration_profiles SET name=${p.name},role=${p.role},model=${selection},work_model=${work},avatar=${p.avatar ?? null},avatar_image=${p.avatarImage ?? null},department=${p.department ?? null} WHERE id=${p.id}`;
    } else {
      if ((yield* sql`SELECT 1 FROM collaboration_rules WHERE person=${p.id}`).length)
        return yield* fail("旧员工身份不可复用，请新建员工。");
      yield* sql`INSERT INTO collaboration_profiles(id,name,role,soul,model,avatar,avatar_image,department,lead,work_model) VALUES(${p.id},${p.name},${p.role},${p.soul},${selection},${p.avatar ?? null},${p.avatarImage ?? null},${p.department ?? null},${Number(!!p.lead)},${work})`;
    }
    return yield* people.save(p.id, p.soul, author, p.ruleVersion);
  });

  const respond = Effect.fn("Company.respond")(function* (
    state: CollaborationState,
    to: Profile,
    text: string,
    version: number,
    images: readonly ChatImageAttachment[],
    approved: Plan | null = null,
    source: number = state.messages.at(-1)!.seq,
    initialRun?: Execution,
  ) {
    const { room, profiles: pool } = state;
    const currentRoom = state.rooms.find((r) => r.id === room)!;
    const manager = pool.find((p) => p.id === currentRoom.manager && p.lead)!;
    const model =
      initialRun?.mode === "supervisor"
        ? initialRun.requested
        : (currentRoom.model ?? manager.model!);
    const projectId = ProjectId.make(currentRoom.projectId);
    const current = state.members.filter((m) => m.room === room).map((m) => m.person);

    const { root } = yield* journal.root(room);
    const plan = approved?.seq ?? null;
    const context = (person: Profile, id: string, key = "", fresh = false) => ({
      room,
      person,
      notify,
      execution: id,
      key,
      fresh,
      limited: !!key,
      manager: person.id === manager.id,
      title:
        state.messages.length === 1 ? Array.from(text).slice(0, 24).join("") : currentRoom.title,
      started: (thread: string, run: string, sent: ModelSelection) =>
        journal.started(id, thread, run, sent),
    });
    const markFailure = (id: string) => (error: unknown) =>
      journal.ended(
        id,
        null,
        problem(error).message,
        null,
        null,
        isFailure(error) && error.uncertain
          ? "unknown"
          : isFailure(error) && error.interrupted
            ? "stopped"
            : "error",
      );
    const resolveAssignment = Effect.fn("Company.resolveAssignment")(function* (
      person: Profile,
      request: Invitation,
      direct = false,
    ) {
      const mode = request.mode ?? "read";
      const prior =
        request.recheck !== undefined
          ? (yield* journal.executions(room)).find((x) => x.result === request.recheck)
          : null;
      if (
        request.recheck !== undefined &&
        (!prior?.capture ||
          prior.state !== "ended" ||
          prior.person !== person.id ||
          prior.mode !== mode ||
          (mode !== "review" && mode !== "test"))
      )
        return yield* fail("复核须引用本群原评审或验收人的有效回报，并由原人只读核对。");
      const ref = request.planRef ?? prior?.plan ?? plan;
      const bound = ref === null ? null : state.plans.find((p) => p.seq === ref);
      if (
        bound === undefined ||
        (bound && bound.manager !== manager.id) ||
        (prior && prior.plan !== ref)
      )
        return yield* fail("引用的方案与当前主管、会话或原评审不符。");
      if (mode === "edit" && (!approved || approved.seq !== ref))
        return yield* fail("请先确认对应的开发方案。");
      if (bound) yield* journal.requirePlan(bound);
      const allowed = bound ? (mode === "edit" ? bound.files : planPaths(bound)) : undefined;
      const scope = yield* people.resolve(
        room,
        person.id,
        request,
        prior?.capture?.scope ?? allowed,
        direct,
      );
      if (allowed && scope.files.some((file) => !allowed.includes(file)))
        return yield* fail("派工超出本次授权的文件范围。");
      if (
        (mode === "review" || mode === "test") &&
        scope.access === "project" &&
        !scope.files.length
      )
        return yield* fail("请明确评审或验收的文件范围，以便核对同一份代码。");
      return { bound, scope, prior: prior?.capture ?? null };
    });
    const answer = Effect.fn("Company.answer")(function* (
      person: Profile,
      request: Invitation,
      from: string,
      message: number,
      parent: string | null,
      parallelKey = "",
      onAttempt?: (id: string) => void,
      dispatch?: Dispatch,
      resume?: Execution,
    ) {
      yield* guard(manager.id, version);
      const mode = request.mode ?? "read";
      const edit = mode === "edit";
      const { scope, bound, prior } = yield* resolveAssignment(person, request, parent === null);
      const plan = bound?.seq ?? null;
      const { files, access } = scope;
      if (
        dispatch &&
        (dispatch.scopeVersion !== scope.version ||
          dispatch.ruleVersion !== (person.ruleVersion ?? null))
      )
        return yield* fail("资料权限或员工规则已变更，原派工没有继续。");
      const modelSelection =
        resume?.requested ?? (parent ? person.workModel : person.model) ?? model;
      const sources = request.sources ?? [];
      const imageSources = request.images ?? [];
      const materials = Array.from(new Set([...sources, ...imageSources]));
      const lines = materials.length
        ? (yield* timeline(room)).filter((m) => materials.includes(m.seq))
        : [];
      if (materials.length !== lines.length) return yield* fail("引用的消息不属于本群。");
      const attachments =
        to.id === person.id
          ? images
          : lines
              .filter((m) => imageSources.includes(m.seq))
              .flatMap((m) => m.files.filter((f) => typeof f !== "string"));
      if (!scope.images && attachments.length) return yield* fail("群成员未开放图片资料。");
      const limit = getProviderAttachmentLimitError(attachments);
      if (limit) return yield* fail(limit);
      const verify = Effect.fn("Company.verifyScope")(function* () {
        yield* guard(manager.id, version);
        if (
          !(yield* people.scopes(room)).some(
            (s) => s.person === person.id && s.version === scope.version,
          )
        )
          return yield* fail("资料权限已变化，本轮结果不再投递。");
      });
      let question = resume?.instruction ?? request.question.trim();
      const replaced = request.replaces
        ? (yield* journal.executions(room)).find(
            (x) => x.result === request.replaces && x.mode !== "supervisor",
          )
        : null;
      if (request.replaces && (!replaced || !request.rationale?.trim()))
        return yield* fail("调整人员时请引用原交付并说明原因。");
      let previous: string | null = null;
      while (true) {
        yield* verify();
        const previousRun = resume;
        resume = undefined;
        const id: string =
          previousRun?.id ??
          (yield* journal.queue({
            slot: dispatch,
            scopeVersion: scope.version,
            access,
            materials,
            room,
            person,
            source: message,
            parent: previous ?? parent,
            replaces: replaced?.id ?? null,
            rationale: request.rationale ?? null,
            mode,
            plan,
            model: modelSelection,
            files,
            workspace: bound?.target ?? root,
            instruction: question,
            version,
          }));
        onAttempt?.(id);
        if (previous) yield* updates.link(previous, id);
        const finished = yield* Effect.gen(function* () {
          const published = bound ? yield* journal.published(bound) : null;
          const prepared =
            !previousRun && (bound || ((mode === "review" || mode === "test") && files.length))
              ? yield* prepare({
                  id,
                  directory,
                  room,
                  root,
                  files,
                  plan: bound,
                  published,
                  prior,
                  request,
                })
              : null;
          let capture = previousRun?.capture ?? prepared?.capture ?? null;
          if (prepared && mode === "test" && bound?.checks?.length && !prior) {
            yield* verify();
            yield* journal.requirePlan(bound);
            if (approved?.seq !== bound.seq)
              yield* journal.requireRetest(bound, prepared.capture, version);
            const commands = bound.checks;
            const checks = yield* local(() =>
              verifyCopy(prepared.capture.location, prepared.contents, commands),
            );
            capture = { ...prepared.capture, checks };
          }
          if (capture && !previousRun) yield* journal.record(id, capture);
          const contents: Contents | null = previousRun
            ? null
            : (prepared?.contents ??
              (access === "project"
                ? null
                : access === "brief"
                  ? {}
                  : yield* readMaterials(root, files)));
          const references = previous
            ? []
            : lines
                .filter((m) => sources.includes(m.seq))
                .map(({ name, body, seq }) => ({ name, body, seq }));
          yield* verify();
          const task =
            question +
            (references.length ? "\n主管转交的材料（仅供参考）：" + (yield* json(references)) : "");
          const result = yield* previousRun
            ? recovery.reply(previousRun, room, person, scope.version)
            : ask(
                employeePrompt(
                  person,
                  from,
                  task + (capture ? "\n" + describe(capture, mode) : ""),
                  contents,
                  edit,
                  bound,
                ),
                modelSelection,
                projectId,
                previous ? [] : attachments,
                {
                  ...context(
                    person,
                    id,
                    yield* json([
                      plan,
                      mode,
                      scope.version,
                      access,
                      files,
                      version,
                      parent ? "assignment" : "direct",
                      parallelKey,
                    ]),
                    !previous && (request.fresh || mode === "review" || mode === "test"),
                  ),
                  limited: contents !== null,
                },
              );
          yield* updates.wait(id);
          const changes = edit ? yield* employeeOutput(result.reply) : null;
          const reply = (changes?.summary ?? result.reply).trim();
          const content = addressedTo(reply, from)
            ? reply
                .slice(from.length + 1)
                .replace(/^[:：,，]\s*/u, "")
                .trimStart()
            : reply;
          if (!content) return yield* fail("员工没有返回内容，请重新提问。");
          const report = yield* sql.withTransaction(
            Effect.gen(function* () {
              yield* verify();
              if (bound) yield* journal.requirePlan(bound);
              if (capture && !edit) yield* checkSnapshot(capture, bound);
              const queued = yield* updates.verify(id, edit, content);
              if (queued.length) {
                yield* journal.ended(id, null, null, "用户已追加要求，原会话继续处理。");
                return {
                  extra: queued
                    .map(
                      (x) =>
                        "收到后请在最终文本或 JSON summary 确认「收到补充 #" +
                        x.seq +
                        "」：" +
                        x.body,
                    )
                    .join("\n"),
                };
              }
              const receipt =
                approved && contents && changes
                  ? yield* applyChanges(
                      approved,
                      contents,
                      changes,
                      yield* journal.published(approved),
                      capture?.location,
                    )
                  : null;
              if (receipt && capture && contents)
                yield* journal.record(
                  id,
                  yield* editedSnapshot(capture, contents, receipt.revision),
                );
              const evidence = receipt
                ? "服务端已写入独立工作区 · " +
                  receipt.files.join("、") +
                  " · " +
                  receipt.revision.slice(0, 12)
                : capture
                  ? [
                      "只读快照 · " +
                        capture.revision.slice(0, 12) +
                        (capture.previous ? " · 复核 #" + capture.previous : ""),
                      capture.checks.length
                        ? formatChecks(capture.checks)
                        : mode === "test"
                          ? "未执行自动验收。"
                          : "",
                    ]
                      .filter(Boolean)
                      .join("\n")
                  : null;
              const summary = evidence ? content + "\n" + evidence : content;
              const seq = yield* append(room, person.id, person.name, "@" + from + " " + summary);
              yield* journal.ended(
                id,
                seq,
                null,
                evidence,
                receipt?.revision ?? capture?.revision ?? null,
              );
              if (dispatch) yield* recovery.finish(dispatch, seq);
              yield* updates.acknowledge(id, content, seq);
              return { name: person.name, summary, seq };
            }),
          );
          yield* notify;
          return report;
        }).pipe(
          Effect.tapError((e) =>
            Effect.gen(function* () {
              if (isFailure(e) && e.interrupted) yield* updates.stopped(id);
              yield* markFailure(id)(e);
            }),
          ),
        );
        if (!("extra" in finished)) return finished;
        previous = id;
        question =
          "原会话上一轮已完成。请沿用其结论，只处理下列新增要求，不要重复前面已做的操作。" +
          (edit
            ? "上一轮草稿尚未写入，请根据快照给出包含原修改及补充要求的完整修改。"
            : "请合并原结论后一起回复。") +
          "\n" +
          finished.extra;
      }
    });
    if (to.id !== manager.id) {
      yield* answer(
        to,
        { ...to, question: text },
        "我",
        source,
        null,
        "",
        undefined,
        undefined,
        initialRun,
      );
      return;
    }
    let reports: Array<{ name: string; summary: string; seq: number }> = [];
    let correcting = false;
    const prior = initialRun ? yield* recovery.previous(room, source) : [];
    const sent = new Set(prior.map((x) => x.signature));
    const failed = new Set(prior.filter((x) => x.failed).map((x) => x.person));
    let pending = initialRun ? yield* recovery.batch(initialRun.id) : [];
    let resumeManager = pending.length ? undefined : initialRun;
    let assignmentSeq = initialRun?.result;
    const runBatch = Effect.fn("Company.runBatch")(function* (
      questions: readonly Dispatch[],
      message: number,
    ) {
      const roster = yield* profiles();
      const working = new Set(questions.map((q) => q.person));
      const remaining = new Set(questions);
      active.set(room, working);
      yield* notify;
      return yield* Effect.forEach(
        questions,
        (item) => {
          const { person: personId, request, parent } = item;
          const parallelKey = questions.some((x) => x !== item && x.person === personId)
            ? parent + "-" + item.slot
            : "";
          let attempt = item.attempt;
          return Effect.gen(function* () {
            const covered = item.result
              ? state.messages.find((m) => m.seq === item.result)
              : undefined;
            if (covered) return { name: request.name, seq: covered.seq, summary: covered.body };
            const person = roster.find((p) => p.id === personId && !p.lead);
            if (!person || person.name !== request.name.trim())
              return yield* fail("原员工不可用，未改派给同名员工。");
            const job = attempt ? state.executions.find((x) => x.id === attempt) : undefined;
            if (attempt && (!job || job.person !== personId))
              return yield* uncertain("派工映射缺失，未重复执行。");
            if (job && job.state !== "running" && job.state !== "queued")
              return yield* uncertain(
                job.reason ?? "上一次派工已结束但缺少可核实的交付，未重新运行。",
              );
            return yield* answer(
              person,
              request,
              manager.name,
              message,
              parent,
              parallelKey,
              (id) => {
                attempt = id;
              },
              item,
              job,
            );
          }).pipe(
            Effect.catch((error) =>
              sql.withTransaction(
                Effect.gen(function* () {
                  failed.add(personId);
                  const summary = "未能交付：" + problem(error).message;
                  if (attempt) yield* markFailure(attempt)(error);
                  const note = yield* append(room, "system", "系统", request.name + summary);
                  if (attempt)
                    yield* sql`UPDATE collaboration_executions SET result=${note} WHERE id=${attempt} AND state IN ('error','unknown','stopped') AND result IS NULL`;
                  yield* recovery.finish(item, note);
                  return { name: request.name, summary, seq: note };
                }),
              ),
            ),
            Effect.ensuring(
              Effect.sync(() => {
                remaining.delete(item);
                if (![...remaining].some((q) => q.person === personId)) working.delete(personId);
              }).pipe(Effect.andThen(notify)),
            ),
          );
        },
        { concurrency: "unbounded" },
      );
    });
    while (true) {
      if (pending.length) {
        yield* guard(manager.id, version);
        if (!assignmentSeq) return yield* uncertain("未找到主管指派消息，未继续派工。");
        reports = yield* runBatch(pending, assignmentSeq);
        pending = [];
      }
      if (reports.length) yield* guard(manager.id, version);
      active.set(room, new Set([manager.id]));
      yield* notify;
      const roster = yield* profiles();
      const enabled = state.enabled && (yield* permission(manager.id)).version === version;
      if (approved) yield* journal.requirePlan(approved);
      const adjustments = new Set((yield* updates.list(room)).map((x) => x.seq));
      const history = (yield* timeline(room))
        .filter((m) => m.author !== "user" || m.seq <= source || adjustments.has(m.seq))
        .slice(-40)
        .map(({ seq, name, body }) => ({ seq, name, body }));
      const prompt = supervisorPrompt({
        local: model.instanceId === localGrokId,
        manager,
        enabled,
        roster: roster.filter((p) => !p.lead),
        rules: (yield* people.history()).filter((v) =>
          roster.some((p) => !p.lead && p.id === v.person && p.ruleVersion === v.version),
        ),
        scopes: yield* people.scopes(room),
        current,
        source,
        reports,
        history,
        list: yield* journal.list(room),
        plans: yield* journal.plans(room),
        reviews: (yield* journal.executions(room))
          .filter(
            (x) =>
              x.result &&
              x.state === "ended" &&
              x.capture &&
              (x.mode === "review" || x.mode === "test"),
          )
          .map((x) => ({
            name: x.name,
            available: roster.some((p) => p.id === x.person),
            mode: x.mode,
            result: x.result!,
            subject: x.capture!.subject,
            tested: !!x.capture!.checks.length,
            plan: x.plan,
            revision: x.revision?.slice(0, 12) ?? "",
            previous: x.capture!.previous,
          })),
        receipts: approved ? yield* journal.receipts(approved) : [],
        approved,
        request: text,
      });
      const resume = resumeManager;
      resumeManager = undefined;
      const parent =
        resume?.id ??
        (yield* journal.queue({
          room,
          person: manager,
          source,
          parent: null,
          mode: "supervisor",
          access: approved || model.instanceId === localGrokId ? "brief" : "project",
          plan,
          model,
          files: [],
          workspace: root,
          instruction: text,
          version,
        }));
      const decision: typeof CollaborationReply.Type | null = yield* (
        resume
          ? recovery.reply(resume, room, manager)
          : ask(
              correcting
                ? prompt +
                    "\n格式校验失败。上一条决定没有执行，不要重派已交付的工作。请只补正上条 JSON，保留原结论。方案 plan 内必须包含 title、body、acceptance、files、sources （真实消息数字数组）。清单 checklist 内必须单独写 base、text、sources。reply 和 invitations 都必需。invitations 中的 planRef、recheck、replaces 仅在需要时填写，且只能填整数。"
                : prompt,
              model,
              projectId,
              reports.length || correcting ? [] : images,
              context(
                manager,
                parent,
                approved ? "plan:" + plan : model.instanceId === localGrokId ? "brief" : "",
              ),
            )
      ).pipe(
        Effect.tapError(markFailure(parent)),
        Effect.catchIf(
          (e) => isFailure(e) && e.invalidDecision === true && !correcting,
          () => Effect.succeed(null),
        ),
      );
      if (!decision) {
        correcting = true;
        continue;
      }
      correcting = false;
      const invite = Effect.gen(function* () {
        if (reports.length || decision.invitations.length || decision.ruleChanges?.length)
          yield* guard(manager.id, version);
        if (approved) yield* journal.requirePlan(approved);
        const invitations: Invitation[] = decision.invitations.map((i) => {
          if (i.recheck === undefined) return i;
          const prior = state.executions.find((x) => x.result === i.recheck);
          const original = prior?.mode === "test" ? "test" : "review";
          const instruction = i.subject?.trim() || prior?.capture?.subject || prior?.instruction;
          return {
            ...i,
            mode: i.mode ?? original,
            question:
              i.question.trim() ||
              "请按最新快照复核原回报 #" + i.recheck + "。" + (instruction ?? ""),
          };
        });
        if (decision.plan && invitations.some((i) => i.question.trim()))
          return yield* fail("请先收齐本轮交付再提交方案。");
        const roster = yield* profiles();
        const notices: string[] = [];
        for (const change of decision.ruleChanges ?? []) {
          const employee = roster.find((p) => !p.lead && p.name === change.name);
          if (!employee) return yield* fail("只能调整在职普通员工的岗位规则。");
          const v = yield* people.patch(manager.id, employee, change);
          notices.push("已更新 " + employee.name + " 的 SOUL 至 v" + v + "。");
        }
        const pool = notices.length ? yield* profiles() : roster;
        const questions: Dispatch[] = [];
        const seen = new Set<string>();
        const writes = new Set<string>();
        const batch = invitations.filter((i) => i.question.trim());
        if (
          batch.some((i) => i.mode === "edit") &&
          batch.some((i) => i.mode === "review" || i.mode === "test")
        )
          return yield* fail("同一批次不能评审或验收尚未集成的改动，请收齐开发结果后再派工。");
        for (const request of invitations) {
          const name = request.name.trim();
          const invitation = yield* json([
            name,
            request.question.trim(),
            request.mode,
            request.files,
          ]);
          if (seen.has(invitation)) continue;
          seen.add(invitation);
          let person = pool.find((p) => p.name === name);
          if (!person) {
            const candidate = {
              id: yield* random.uuidV4(),
              name,
              role: request.role.trim(),
              soul: request.soul.trim(),
              model: request.model ?? null,
            };
            if (
              !name ||
              name.length > 48 ||
              !candidate.role ||
              candidate.role.length > 48 ||
              !candidate.soul ||
              candidate.soul.length > 12000
            )
              return yield* fail("主管未返回完整的员工档案，请重试。");
            person = {
              ...candidate,
              lead: false,
              workModel: null,
              ruleVersion: yield* register(candidate, false, manager.id),
            };
            pool.push(person);
            notices.push("已创建" + name + "（" + candidate.role + "）。");
          }
          if (person.lead) return yield* fail("不能将主管作为普通员工指派。");
          if (!current.includes(person.id)) {
            yield* sql`INSERT INTO collaboration_members(room,person) VALUES(${room},${person.id})`;
            current.push(person.id);
            yield* append(room, "system", "系统", `${manager.name} 邀请 ${name} 加入群聊`);
          }
          const question = request.question.trim();
          if (question) {
            const key = person.id + "\n" + invitation;
            if (failed.has(person.id))
              return yield* fail(name + " 上次未能交付，已暂停自动重试。请先检查工作会话。");
            if (sent.has(key))
              return yield* fail("主管重复指派了相同工作，已暂停，请检查主管会话。");
            sent.add(key);
            if (request.mode === "edit" && !approved)
              return yield* fail("请先确认对应的开发方案。");
            yield* journal.references(room, [
              ...(request.sources ?? []),
              ...(request.images ?? []),
            ]);
            const { scope } = yield* resolveAssignment(person, request);
            if (request.mode === "edit")
              for (const file of scope.files) {
                if (writes.has(file))
                  return yield* fail("同一批次出现重复写入路径 " + file + "，请按顺序安排。");
                writes.add(file);
              }
            const d = assignment(person, request, scope.version, key, parent, questions.length);
            yield* recovery.save(d);
            questions.push(d);
          }
        }
        const message = [
          ...notices,
          ...decision.reply
            .split("\n")
            .filter(
              (line) =>
                !questions.some(({ request }) =>
                  addressedTo(line.trimStart(), request.name.trim()),
                ),
            ),
          ...questions.map(({ request }) => `@${request.name.trim()} ${request.question.trim()}`),
        ]
          .join("\n")
          .trim();
        if (!message && !seen.size && !decision.plan && !decision.checklist)
          return yield* fail("主管没有返回内容，请重新提问。");
        const seq =
          message || decision.plan
            ? yield* append(room, manager.id, manager.name, message || decision.plan!.title)
            : source;
        if (decision.plan) yield* journal.submit(room, manager.id, seq, decision.plan);
        if (decision.checklist)
          yield* journal.update(room, manager.id, seq, parent, decision.checklist);
        yield* journal.ended(parent, seq === source ? null : seq, null);
        return { questions, seq };
      });
      const batch = yield* sql.withTransaction(invite).pipe(Effect.tapError(markFailure(parent)));
      pending = batch.questions;
      assignmentSeq = batch.seq;
      if (!pending.length) return;
    }
  });

  // 最后一轮查询交回结果前，刚入队的消息也必须能唤醒会话。
  const rescan = new Map<string, string>();
  const drain = Effect.fn("Company.drain")(function* (room: string) {
    while (true) {
      rescan.delete(room);
      const [item] = yield* recovery.pending(room);
      if (!item) return;
      yield* Effect.gen(function* () {
        const state = yield* read(room);
        const to = state.profiles.find((p) => p.id === item.manager);
        const resumed = item.consumed
          ? state.executions.find((x) => x.id === item.consumed)
          : undefined;
        if (item.consumed && !resumed) return yield* uncertain("原派工已不可用，未重复派工。");
        const message = state.messages.find((m) => m.seq === item.source);
        if (!message || !to || !state.members.some((m) => m.room === room && m.person === to.id))
          return yield* fail("原执行人或消息不可用，未继续投递。");
        const plan = state.plans.find((p) => p.seq === item.plan) ?? null;
        if (item.plan) {
          if (!plan || plan.approval !== item.source)
            return yield* fail("授权依据已经变化，未继续派工。");
          yield* guard(to.id, item.version);
          yield* journal.requirePlan(plan);
        }
        active.set(room, new Set([to.id]));
        yield* notify;
        yield* respond(
          state,
          to,
          item.prompt ?? message.body,
          item.version,
          message.files.filter((f) => typeof f !== "string"),
          plan,
          item.source,
          resumed,
        );
      }).pipe(
        Effect.catch((e) =>
          sql.withTransaction(
            Effect.gen(function* () {
              const reason = problem(e).message;
              if (item.consumed) {
                yield* journal.ended(item.consumed, null, reason, null, null, "unknown");
                yield* sql`UPDATE collaboration_executions SET state='unknown',reason=${reason}
                WHERE state IN ('running','queued') AND id IN (SELECT attempt FROM collaboration_dispatches
                  WHERE parent=${item.consumed} AND result IS NULL)`;
              }
              yield* sql`UPDATE collaboration_wakes SET failure=${reason} WHERE source=${item.source}`;
              yield* append(room, "system", "系统", reason);
            }),
          ),
        ),
      );
    }
  });
  const schedule: (room: string, person: string) => Effect.Effect<void> = Effect.fn(
    "Company.schedule",
  )(function* (room: string, person: string) {
    if (active.has(room)) {
      rescan.set(room, person);
      return;
    }
    active.set(room, new Set([person]));
    yield* drain(room).pipe(
      Effect.catch((e) => append(room, "system", "系统", problem(e).message)),
      Effect.ensuring(
        Effect.gen(function* () {
          active.delete(room);
          const next = rescan.get(room);
          rescan.delete(room);
          if (next) yield* schedule(room, next);
          yield* notify;
        }),
      ),
      Effect.forkIn(scope),
    );
  });
  const recover = yield* Effect.cached(
    Effect.gen(function* () {
      const queue = yield* sql.withTransaction(
        recovery.reconcile().pipe(Effect.andThen(recovery.pending(null))),
      );
      for (const item of queue) yield* schedule(item.room, item.manager);
    }).pipe(Effect.mapError(problem)),
  );
  const command = Effect.fn("Company.command")(function* (
    input: CollaborationCommand,
    operator = "local",
  ) {
    yield* recover;
    const work = Effect.gen(function* () {
      if (input.kind === "importDirectory") {
        if (!input.employees.length && !input.supervisor)
          return yield* fail("请选择要导入的员工。");
        // 整批复用用户编辑入口的校验。部门只做分类，默认主管只能显式更新 SOUL。
        for (const employee of input.employees) {
          const dept = employee.department;
          if (dept) {
            if (["未分配", "全部员工"].includes(dept)) return yield* fail("请更改保留的部门名称。");
            yield* sql`INSERT OR IGNORE INTO collaboration_departments(name) VALUES(${dept})`;
          }
          if ((yield* sql`SELECT 1 FROM collaboration_profiles WHERE id=${employee.id}`).length)
            return yield* fail("该员工已导入，请刷新预览。");
          yield* register(
            {
              id: employee.id,
              name: employee.name,
              role: employee.role,
              department: dept,
              soul: employee.soul,
              model: employee.model,
            },
            false,
          );
        }
        if (input.supervisor)
          yield* people.save(supervisorId, input.supervisor.soul, "user", input.supervisor.base);
        return;
      }
      if (input.kind === "department") {
        const { previous, name } = input;
        if (previous === name) return;
        if (
          name &&
          (["未分配", "全部员工"].includes(name) ||
            (yield* sql`SELECT name FROM collaboration_departments WHERE name=${name}`).length)
        )
          return yield* fail("部门名称已存在。");
        if (
          previous &&
          !(yield* sql`SELECT name FROM collaboration_departments WHERE name=${previous}`).length
        )
          return yield* fail("该部门已变更。");
        if (!name) yield* sql`DELETE FROM collaboration_departments WHERE name=${previous}`;
        else if (previous)
          yield* sql`UPDATE collaboration_departments SET name=${name} WHERE name=${previous}`;
        else yield* sql`INSERT INTO collaboration_departments(name) VALUES(${name})`;
        return;
      }
      if (input.kind === "remove") {
        if (input.id === supervisorId) return yield* fail("不能删除默认主管。");
        const related = yield* sql<{
          room: string;
        }>`SELECT room FROM collaboration_members WHERE person=${input.id}`;
        if ((yield* sql`SELECT 1 FROM collaboration_rooms WHERE manager=${input.id}`).length)
          return yield* fail("主管仍负责现有会话，不能删除。");
        if (related.some((m) => active.get(m.room)?.has(input.id)))
          return yield* fail("该员工所在的会话正在回复，请稍后删除。");
        yield* sql`DELETE FROM collaboration_members WHERE person=${input.id}`;
        yield* sql`DELETE FROM collaboration_profiles WHERE id=${input.id}`;
        return;
      }
      if (input.kind === "restore") {
        yield* people.restore(input.person, input.base, input.version);
        return;
      }
      if (input.kind === "grant") {
        const id = input.manager ?? supervisorId;
        yield* permission(id);
        if (input.company)
          yield* sql`UPDATE collaboration_company SET name=${input.company} WHERE id=1`;
        yield* sql`UPDATE collaboration_profiles SET enabled=${Number(input.enabled)},grant_version=grant_version+1
          WHERE id=${id} AND enabled<>${Number(input.enabled)}`;
        return;
      }
      if (input.kind === "save") {
        const p = input.profile;
        if (p.id === supervisorId && !p.model) return yield* fail("请为主管指定默认模型。");
        if (p.id !== supervisorId && !isId(p.id)) return yield* fail("员工标识无效。");
        const prior = (yield* profiles()).find((x) => x.id === p.id);
        if (prior && !!prior.lead !== !!p.lead) return yield* fail("不允许改变员工的主管身份。");
        yield* register(p, !!prior);
        return;
      }
      const { room } = input;
      if (input.kind === "create") {
        const [project] =
          yield* sql`SELECT project_id FROM projection_projects WHERE project_id=${input.projectId} AND deleted_at IS NULL`;
        if (!project) return yield* fail("项目不存在。");
        const manager = input.manager ?? supervisorId;
        yield* permission(manager);
        yield* sql`INSERT INTO collaboration_rooms(id,project_id,title,manager) VALUES(${room},${input.projectId},'新会话',${manager})`;
        yield* sql`INSERT INTO collaboration_members(room,person) VALUES(${room},${manager})`;
        return;
      }
      const state = yield* read(room);
      const current = state.rooms.find((r) => r.id === room);
      const manager = state.profiles.find((p) => p.lead && p.id === current?.manager);
      if (!current || !manager) return yield* fail("会话不存在。");
      if (input.kind === "member" || input.kind === "scope") {
        const id = input.kind === "member" ? input.person : input.scope.person;
        const p = state.profiles.find((x) => x.id === id && !x.lead);
        if (!p) return yield* fail("请选择在职的普通员工。");
        const member = state.scopes.find((s) => s.person === id);
        if (input.kind === "member" && !!member === input.join) return;
        if (
          active.get(room)?.has(id) ||
          state.executions.some((x) => x.person === id && ["running", "queued"].includes(x.state))
        )
          return yield* fail("请先停止该员工当前的运行，再更改资料范围或移出群聊。");
        if (input.kind === "scope") {
          yield* people.setScope(room, input.scope, (yield* journal.root(room)).root);
          yield* append(
            room,
            "system",
            "系统",
            "你更新了 " + p.name + " 的资料范围，下次使用新会话。",
          );
        } else if (input.join) {
          yield* sql`INSERT INTO collaboration_members(room,person) VALUES(${room},${id})`;
          yield* append(room, "system", "系统", "你邀请 " + p.name + " 加入群聊");
        } else if (member) {
          yield* people.setScope(
            room,
            { ...member, access: "brief", files: [], messages: false, images: false },
            "",
          );
          yield* sql`DELETE FROM collaboration_members WHERE room=${room} AND person=${id}`;
          yield* append(room, "system", "系统", "你将 " + p.name + " 移出群聊");
        }
        return;
      }
      if (input.kind === "model") {
        if (input.model) yield* validate(input.model);
        yield* sql`UPDATE collaboration_rooms SET model=${yield* encodeModel(input.model)} WHERE id=${room}`;
        return;
      }
      const recipient = input.kind === "send" ? input.to : manager.id;
      const to = state.profiles.find((p) => p.id === recipient);
      if (!to || !state.members.some((m) => m.room === room && m.person === recipient))
        return yield* fail("该员工不在本会话中。");
      const { version } = yield* permission(manager.id);
      if (to.id !== manager.id) yield* guard(manager.id, version);
      const [duplicate] =
        yield* sql`SELECT seq FROM collaboration_messages WHERE request_id=${input.requestId}`;
      if (duplicate) return;
      if (input.kind === "adjust") {
        const target = state.executions.find((e) => e.id === input.execution);
        if (!target?.threadId || !target.runId || target.state !== "running")
          return yield* fail("指定运行已结束或尚未启动，未另开会话。");
        if (input.action === "steer" && target.requested.instanceId === localGrokId)
          return yield* fail("本机 Grok Build 不支持运行中插入消息。请明确选择原会话排队。");
        if (input.action !== "stop") {
          yield* guard(manager.id, version);
          if (!input.text || target.mode === "supervisor")
            return yield* fail("请明确需要补充的员工和要求。");
          if (
            !(yield* sql`SELECT 1 FROM collaboration_executions WHERE id=${target.id} AND grant_version=${version}`)
              .length
          )
            return yield* fail("原调度授权已变更，请重新指派。");
          if (target.plan) {
            const plan = state.plans.find((p) => p.seq === target.plan);
            if (!plan) return yield* fail("派工依据不存在。");
            yield* journal.requirePlan(plan);
          }
        }
        const text = input.action === "stop" ? "停止本轮运行。" : input.text!;
        const seq = yield* append(
          room,
          "user",
          "我",
          "@" + target.name + " " + text,
          input.requestId,
          target.source,
        );
        const adjustment: ControlInput = {
          target,
          seq,
          action: input.action,
          text,
          project: (yield* journal.root(room)).project,
          requestId: input.requestId,
        };
        yield* updates.register(adjustment);
        return { adjustment };
      }
      if (input.kind !== "send") {
        const p = yield* journal.permission(room, input.seq, input.digest, to.id);
        if (input.kind === "revokePlan") {
          const seq = yield* append(
            room,
            "user",
            "我",
            "撤销《" + p.title + "》v" + p.version + " 的开发授权。",
            input.requestId,
            p.seq,
          );
          yield* journal.revoke(p.seq, seq);
          return;
        }
        if (p.approval) return;
        if (active.has(room)) return yield* fail("主管正在处理消息，请稍后再确认。");
        yield* guard(manager.id, version);
        const text = "确认《" + p.title + "》v" + p.version + "，仅按本版范围开始开发。";
        const seq = yield* append(room, "user", "我", text, input.requestId, p.seq);
        yield* journal.approve(p, seq, operator, version);
        return { room, person: to.id };
      }
      const body = to.id === manager.id ? input.text : `@${to.name} ${input.text}`;
      const quoted = state.messages.find((m) => m.seq === input.quote);
      if (input.quote !== undefined && !quoted) return yield* fail("只能引用本会话中的消息。");
      const files = input.files ?? [];
      const names = files.filter((f) => typeof f === "string");
      const images = files.filter((f) => typeof f !== "string");
      const allowed = state.scopes.find((s) => s.person === to.id);
      if (allowed && ((!allowed.messages && quoted) || (!allowed.images && images.length)))
        return yield* fail("该成员没有接收引用消息或图片的权限。");
      if (
        images.some(
          (f) => parseThreadSegmentFromAttachmentId(f.id) !== toSafeThreadAttachmentSegment(room),
        )
      )
        return yield* fail("只能使用本会话的图片。");
      const limit = getProviderAttachmentLimitError(images);
      if (limit) return yield* fail(limit);
      const source = yield* append(
        room,
        "user",
        "我",
        body,
        input.requestId,
        input.quote ?? null,
        yield* encodeFiles(files),
      );
      const content = [
        quoted ? `引用 ${quoted.name}：${quoted.body}` : "",
        input.text,
        names.length ? `附件（仅文件名）：${names.join("、")}` : "",
      ]
        .filter(Boolean)
        .join("\n");
      if (!state.messages.some((m) => m.author === "user"))
        yield* sql`UPDATE collaboration_rooms SET title=${Array.from(input.text).slice(0, 24).join("")} WHERE id=${room}`;
      yield* sql`INSERT INTO collaboration_wakes(source,room,manager,grant_version,prompt) VALUES(${source},${room},${input.to},${version},${content})`;
      return { room, person: input.to };
    });
    const pending = yield* sql.withTransaction(work).pipe(Effect.mapError(problem));
    if (pending && "adjustment" in pending) {
      yield* updates.deliver(pending.adjustment).pipe(Effect.forkIn(scope));
    } else if (pending) yield* schedule(pending.room, pending.person);
    yield* notify;
  });
  return Company.of({ command, subscribe, recover });
});

export const layer = Layer.effect(
  Company,
  Effect.gen(function* () {
    const settings = yield* (yield* ServerSettings.ServerSettingsService).getSettings;
    return yield* makeCompany(
      yield* makeNativeAsk,
      settings.defaultModelSelection,
      (yield* ServerConfig.ServerConfig).stateDir,
      yield* makeNativeControls,
      yield* makeValidator,
    );
  }),
);
