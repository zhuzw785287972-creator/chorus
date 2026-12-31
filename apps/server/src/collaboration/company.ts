import { replyStream } from "./liveReplies.ts";
import * as Deferred from "effect/Deferred";
import { userBody, userPrompt } from "./messageText.ts";
import { assignment, makeRecovery, uncertain, type Dispatch } from "./recovery.ts";
import {
  makeUpdates,
  makeNativeControls,
  queuedControls,
  type Controls,
  type ControlInput,
} from "./controls.ts";
import { ProviderInstanceRegistry } from "../provider/ProviderInstanceRegistry.ts";
import * as ServerConfig from "../config.ts";
import * as FileSystem from "effect/FileSystem";
import * as KeyedLock from "@t3tools/shared/KeyedLock";
import { checkoutPath, makeRoomWorkspace, type RoomWorkspace } from "./roomWorkspace.ts";
import { json, makeJournal } from "./journal.ts";
import { makePeople } from "./people.ts";
import {
  canReceiveAttachments,
  sharedAttachments,
  withAttachmentClaims,
} from "./messageAttachments.ts";
import { applyChanges } from "./planFiles.ts";
import { makeDelivery, makeDeliveryHooks, type DeliveryHooks } from "./delivery.ts";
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
  type CollaborationDraft,
  type CollaborationWindow,
  type CollaborationReply,
  type Execution,
  messageFiles,
  messageAttachmentText,
  type CollaborationAccess,
  type MessageAttachment,
  supervisorId,
  collaborationTextOnly,
  collaborationQueueOnly,
  type CollaborationCommand,
  type DeliveryRequest,
  type DeliveryPreview,
  type WorkspaceChange,
  type Profile,
} from "@t3tools/contracts/collaboration";
import { getProviderAttachmentLimitError } from "@t3tools/contracts/chatAttachment";
import {
  parseThreadSegmentFromAttachmentId,
  toSafeThreadAttachmentSegment,
} from "../attachmentStore.ts";
import { ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ManagedProjectFolders } from "../project/ManagedProjectFolders.ts";
import * as Option from "effect/Option";
import { ModelSelection } from "@t3tools/contracts/modelSelection";
import { briefAttachmentPrompt } from "./briefAttachments.ts";
import { makeNativeAsk, makeValidator, type Ask } from "./nativeThreads.ts";
import { makeProjectRelays } from "./projectRelays.ts";
import { makeRoomOrganization } from "./roomOrganization.ts";
import { makeRoomDrafts } from "./roomDrafts.ts";
import { makeMessageHistory } from "./messageHistory.ts";
import { explicitProjectRoute, resolveProjectRoutes } from "./projectRouting.ts";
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
    readonly liveReply: typeof replyStream;
    readonly drafts: Stream.Stream<
      readonly CollaborationDraft[] | CollaborationDraft,
      CollaborationError
    >;
    readonly saveDraft: (
      input: CollaborationDraft,
    ) => Effect.Effect<CollaborationDraft, CollaborationError>;
    readonly subscribe: (
      room: string,
      window?: CollaborationWindow,
      owner?: string,
    ) => Stream.Stream<CollaborationState, CollaborationError>;
    readonly delivery: (
      input: DeliveryRequest,
      owner?: string,
    ) => Effect.Effect<DeliveryPreview, CollaborationError>;
    readonly command: (
      input: CollaborationCommand,
      operator?: string,
      owner?: string,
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
const decodeTags = Schema.decodeEffect(Schema.fromJsonString(Schema.Array(Schema.String)));
const reservedTags = ["未打标签", "全部 Agent"];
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
const ruleKey = (staff: readonly Profile[]) =>
  JSON.stringify(staff.map((p) => [p.id, p.ruleVersion]));

export const makeCompany = Effect.fn("Company.make")(function* (
  ask: Ask,
  initial: ModelSelection | null = null,
  directory = "",
  controls: Controls = queuedControls,
  validate: (
    selection: ModelSelection,
  ) => Effect.Effect<CollaborationAccess, CollaborationError> = () => Effect.succeed("project"),
  providerLimits: Effect.Effect<{
    pending?: ReadonlySet<string>;
    brief: ReadonlySet<string>;
    queueOnly: ReadonlySet<string>;
    textOnly: ReadonlySet<string>;
  }> = Effect.succeed({
    brief: new Set<string>(),
    queueOnly: new Set<string>(),
    textOnly: new Set<string>(),
  }),
  workspace?: RoomWorkspace,
  folders?: ManagedProjectFolders["Service"],
  attachmentsDir = "",
  deliveryHooks?: DeliveryHooks,
) {
  const sql = yield* SqlClient.SqlClient;
  const journal = yield* makeJournal(directory, folders?.scratchRoot);
  const recovery = yield* makeRecovery(controls.finalReply);
  const people = yield* makePeople();
  const organization = yield* makeRoomOrganization();
  const { drafts, saveDraft, refreshDrafts } = yield* makeRoomDrafts(problem);
  const relay = yield* makeProjectRelays();
  const { append } = relay;
  const roomLocks = yield* KeyedLock.make<string>();
  const checkoutLocks = yield* KeyedLock.make<string>();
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
      Omit<Stored<Profile>, "lead" | "workModel" | "tags" | "department"> & {
        lead: number;
        workModel: string | null;
        tags: string;
      }
    >`SELECT id,name,role,soul,model,lead,work_model AS "workModel",avatar,avatar_image AS "avatarImage",
      (SELECT json_group_array(t.tag ORDER BY t.rowid) FROM collaboration_profile_tags t WHERE t.person=p.id) AS tags,
      (SELECT max(version) FROM collaboration_rules r WHERE r.person=p.id) AS "ruleVersion" FROM collaboration_profiles p ORDER BY rowid`;
    return yield* Effect.forEach(rows, ({ lead, workModel, tags, ...row }) =>
      Effect.gen(function* () {
        const names = yield* decodeTags(tags);
        return {
          ...(yield* withSelection(row)),
          tags: names,
          department: names[0] ?? null,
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
    if (!row) return yield* fail("缺少助理档案。");
    return row;
  });
  const messagesStore = yield* makeMessageHistory(folders);
  const { timeline } = messagesStore;
  const processing = new Map<string, number>();
  const read = Effect.fn("Company.read")(function* (
    room: string,
    options?: {
      internal?: boolean;
      window?: CollaborationWindow;
      owner?: string;
      cursor?: { first: number; last: number; rules: string; version: number };
    },
  ) {
    const rooms = yield* Effect.forEach(yield* organization.list(), withSelection);
    const members =
      yield* sql<Member>`SELECT m.* FROM collaboration_members m JOIN collaboration_rooms r ON m.room=r.id
      JOIN projection_projects p ON p.project_id=r.project_id WHERE p.deleted_at IS NULL`;
    const visible = rooms.find((r) => r.id === room && !r.deleted);
    // 旧消息的更正与取消没有新序号，只在版本变化时重新读取已打开的窗口。
    const refreshed = options?.cursor && options.cursor.version !== visible?.messageVersion;
    const window: CollaborationWindow | undefined =
      visible && (refreshed ? { from: options.cursor!.first } : options?.window);
    const cursor = window && !refreshed ? options?.cursor : undefined;
    const company = (yield* sql<{
      name: string;
    }>`SELECT name FROM collaboration_company WHERE id=1`)[0]!.name;
    const staff = yield* profiles();
    const plans = visible ? yield* journal.plans(room) : [];
    const checklist = visible ? yield* journal.list(room) : null;
    const pageSize = 60;
    let after = cursor ? cursor.last : undefined;
    if (window && !cursor) {
      if (window.from !== undefined) after = window.from - 1;
      else if (window.before !== undefined) {
        const [prior] = yield* sql<{ seq: number }>`SELECT seq FROM collaboration_messages
          WHERE room=${room} AND seq < ${window.before} ORDER BY seq DESC LIMIT 1 OFFSET ${pageSize}`;
        after = prior?.seq ?? 0;
      }
    }
    const messages = visible
      ? yield* timeline(
          room,
          options?.internal
            ? { limit: 2 }
            : after !== undefined
              ? { after }
              : window
                ? { limit: pageSize }
                : {},
          options?.owner,
        )
      : [];
    const first = cursor ? cursor.first : messages[0]?.seq;
    const unchangedRules = !!cursor && cursor.rules === ruleKey(staff);
    const related = new Set<number>();
    if (window && first !== undefined) {
      for (const m of messages) if (m.quote !== null && m.quote < first) related.add(m.quote);
      for (const source of [...plans.flatMap((p) => p.sources), ...(checklist?.sources ?? [])])
        if (source < first) related.add(source);
    }
    const older =
      window && !cursor && first !== undefined
        ? yield* sql`SELECT 1 FROM collaboration_messages WHERE room=${room} AND seq < ${first} LIMIT 1`
        : [];

    return {
      room,
      rooms,
      liveReplies: true,
      draftSync: true,
      ...(visible?.global && !options?.internal
        ? yield* relay.activity(room, (yield* providerLimits).queueOnly, processing)
        : {}),
      relays:
        visible && !options?.internal
          ? yield* relay.list(room, visible.global ? yield* journal.plans(room, true) : [])
          : [],
      updates: visible ? yield* updates.list(room) : [],
      inbox: visible
        ? (yield* updates.inbox(room)).filter((seq) => seq !== processing.get(room))
        : [],
      plans,
      checklist,
      executions: visible ? yield* journal.executions(room) : [],
      company: company || "Chorus",
      needsSetup: company === "",
      departments: (yield* sql<{
        name: string;
      }>`SELECT name FROM collaboration_departments ORDER BY rowid`).map((d) => d.name),
      profiles: staff,
      enabled: !!(yield* permission(rooms.find((r) => r.id === room)?.manager ?? supervisorId))
        .enabled,
      permissions: (yield* sql<{
        manager: string;
        enabled: number;
      }>`SELECT id AS manager,enabled FROM collaboration_profiles WHERE lead=1`).map((row) => ({
        ...row,
        enabled: !!row.enabled,
      })),
      rules: options?.internal || unchangedRules ? [] : yield* people.history(),
      scopes: visible ? yield* people.scopes(room) : [],
      members,
      active: [...active.keys()],
      responders: Array.from(active, ([room, people]) =>
        Array.from(people, (person) => ({ room, person })),
      ).flat(),
      workThreads: visible
        ? yield* sql<{ person: string; threadId: string; current: number }>`
          SELECT t.person,t.thread_id AS "threadId",t.workspace_version=r.workspace_version AS current
          FROM collaboration_threads t JOIN collaboration_rooms r ON t.room=r.id WHERE t.room=${room} ORDER BY t.rowid`.pipe(
            Effect.map((rows) => rows.map((t) => ({ ...t, current: !!t.current }))),
          )
        : [],
      messages,
      ...(window
        ? {
            appendMessages: !!cursor,
            unchangedRules,
            hasOlderMessages: older.length > 0,
            relatedMessages: related.size
              ? yield* timeline(room, { ids: [...related] }, options?.owner)
              : [],
          }
        : {}),
    };
  });
  const subscribe = (room: string, window?: CollaborationWindow, owner = "local") =>
    Stream.unwrap(
      Effect.gen(function* () {
        const sub = yield* PubSub.subscribe(events);
        // 每次订阅先取完整窗口，断线重连不沿用旧连接的游标。
        let cursor: { first: number; last: number; rules: string; version: number } | undefined;
        const snapshot = Effect.suspend(() =>
          sql.withTransaction(
            read(room, { owner, ...(window && { window }), ...(cursor && { cursor }) }),
          ),
        ).pipe(
          Effect.tap((state) =>
            Effect.sync(() => {
              if (!window) return;
              const first = cursor?.first ?? state.messages[0]?.seq;
              const last = state.messages.at(-1)?.seq ?? cursor?.last;
              cursor =
                state.appendMessages === undefined || first === undefined || last === undefined
                  ? undefined
                  : {
                      first,
                      last,
                      rules: ruleKey(state.profiles),
                      version: state.rooms.find((r) => r.id === room)?.messageVersion ?? 0,
                    };
            }),
          ),
          Effect.mapError(problem),
        );
        return Stream.concat(
          Stream.fromEffect(snapshot),
          Stream.fromSubscription(sub).pipe(Stream.mapEffect(() => snapshot)),
        );
      }),
    );
  const guard = Effect.fn("Company.guard")(function* (manager: string, version: number) {
    const now = yield* permission(manager);
    if (!now.enabled || version !== now.version)
      return yield* fail("自主调度未授权或授权已变更，本次未继续邀请或指派 Agent。");
  });
  const checkName = Effect.fn("Company.checkName")(function* (id: string, name: string) {
    if (name === "我" || name.includes("@") || /[\n\r]/.test(name))
      return yield* fail("请使用有效的名称。");
    const [taken] =
      yield* sql`SELECT id FROM collaboration_profiles WHERE name=${name} AND id<>${id}`;
    if (taken) return yield* fail("名称已存在。");
  });
  const register = Effect.fn("Company.register")(function* (
    p: Profile,
    edit: boolean,
    author = "user",
  ) {
    yield* checkName(p.id, p.name);
    const tags = [...new Set(p.tags ?? (p.department ? [p.department] : []))];
    const encoded = yield* json(tags);
    if (tags.length) {
      const found = yield* sql`SELECT name FROM collaboration_departments
        WHERE name IN (SELECT value FROM json_each(${encoded}))`;
      if (found.length !== tags.length) return yield* fail("标签已变更，请刷新后重新选择。");
    }
    if (p.lead && (!p.model || p.workModel)) return yield* fail("请选择助理的默认 Agent 和模型。");
    if (p.model) yield* validate(p.model);
    if (p.workModel) yield* validate(p.workModel);
    const work = yield* encodeModel(p.workModel ?? null);
    const selection = yield* encodeModel(p.model);
    if (edit) {
      yield* sql`UPDATE collaboration_profiles SET name=${p.name},role=${p.role},model=${selection},work_model=${work},avatar=${p.avatar ?? null},avatar_image=${p.avatarImage ?? null},department=${tags[0] ?? null} WHERE id=${p.id}`;
    } else {
      if ((yield* sql`SELECT 1 FROM collaboration_rules WHERE person=${p.id}`).length)
        return yield* fail("旧 Agent 身份不可复用，请新建 Agent。");
      yield* sql`INSERT INTO collaboration_profiles(id,name,role,soul,model,avatar,avatar_image,department,lead,work_model) VALUES(${p.id},${p.name},${p.role},${p.soul},${selection},${p.avatar ?? null},${p.avatarImage ?? null},${tags[0] ?? null},${Number(!!p.lead)},${work})`;
    }
    if (edit) yield* sql`DELETE FROM collaboration_profile_tags WHERE person=${p.id}`;
    if (tags.length)
      yield* sql`INSERT INTO collaboration_profile_tags(person, tag)
        SELECT ${p.id}, value FROM json_each(${encoded})`;
    return yield* people.save(p.id, p.soul, author, p.ruleVersion);
  });

  const insertRoom = Effect.fn("Company.insertRoom")(function* (
    id: string,
    projectId: string,
    manager: string,
    title: string,
    folder: string | null = null,
    origin: Room | null = null,
  ) {
    if (manager !== supervisorId) return yield* fail("新会话只能由当前助理负责。");
    yield* sql`INSERT INTO collaboration_rooms(id,project_id,title,manager,is_global,worktree_path,origin,model)
      VALUES(${id},${projectId},${title},${manager},${Number(folder !== null)},${folder},${origin?.id ?? null},${yield* encodeModel(origin?.model ?? null)})`;
    yield* sql`INSERT INTO collaboration_members(room,person) VALUES(${id},${manager})`;
  });
  const respond = Effect.fn("Company.respond")(function* (
    state: CollaborationState,
    to: Profile,
    text: string,
    version: number,
    incoming: readonly MessageAttachment[],
    approved: Plan | null = null,
    source: number = state.messages.at(-1)!.seq,
    initialRun?: Execution,
    replyModel?: ModelSelection | null,
    replyTo?: Execution,
  ) {
    const { room, profiles: pool } = state;
    const currentRoom = state.rooms.find((r) => r.id === room)!;
    const manager = pool.find((p) => p.id === currentRoom.manager && p.lead)!;
    const model =
      initialRun?.mode === "supervisor"
        ? initialRun.requested
        : (currentRoom.model ?? manager.model!);
    // 工作会话的选择仅作用于这条追问，助理派工仍按项目和成员设置继承。
    const directModel =
      initialRun?.requested ?? replyModel ?? (to.lead ? model : (to.model ?? model));
    const projectId = ProjectId.make(currentRoom.projectId);
    const current = state.members.filter((m) => m.room === room).map((m) => m.person);

    const { root, branch, worktreePath, workspaceVersion, projectRoot, origin } =
      yield* journal.root(room);
    // 外部 Git 客户端也可能在等待模型回复时切换分支。
    const verifyWorkspace = Effect.gen(function* () {
      const now = yield* journal.root(room);
      if (now.root !== root || now.branch !== branch || now.workspaceVersion !== workspaceVersion)
        return yield* fail(stale);
    });
    const plan = approved?.seq ?? null;
    const context = (person: Profile, id: string, key = "", fresh = false) => ({
      room,
      worktreePath,
      branch,
      workspaceVersion,
      person,
      notify,
      execution: id,
      key,
      fresh,
      limited: !!key,
      manager: person.id === manager.id,
      title: currentRoom.title,
      started: (thread: string, run: string, sent: ModelSelection) =>
        journal.started(id, thread, run, sent),
    });
    const markFailure = (id: string) => (error: unknown) =>
      sql.withTransaction(
        Effect.gen(function* () {
          const interrupted = isFailure(error) && !!error.interrupted;
          yield* updates.finishFailed(id, interrupted);
          yield* journal.ended(
            id,
            null,
            problem(error).message,
            null,
            null,
            isFailure(error) && error.uncertain ? "unknown" : interrupted ? "stopped" : "error",
          );
        }),
      );
    const resolveAssignment = Effect.fn("Company.resolveAssignment")(function* (
      person: Profile,
      request: Invitation,
      direct = false,
    ) {
      const mode = request.mode ?? "read";
      const prior =
        request.recheck !== undefined
          ? (yield* journal.executions(room, { result: request.recheck }))[0]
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
        return yield* fail("引用的方案与当前助理、会话或原评审不符。");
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
        return yield* fail("资料权限或 Agent 规则已变更，原派工没有继续。");
      const modelSelection =
        resume?.requested ?? (parent ? (person.workModel ?? model) : directModel);
      const sources = request.sources ?? [];
      const imageSources = request.images ?? [];
      const materials = Array.from(new Set([...sources, ...imageSources]));
      const lines = materials.length ? yield* timeline(room, { ids: materials }) : [];
      if (materials.length !== lines.length) return yield* fail("引用的消息不属于本群。");
      const attachments =
        !parent && to.id === person.id ? incoming : sharedAttachments(lines, sources, imageSources);
      if (!canReceiveAttachments(scope, attachments))
        return yield* fail("群成员未开放对应的文件或图片资料。");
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
        ? (yield* journal.executions(room, { result: request.replaces })).find(
            (x) => x.mode !== "supervisor",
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
          yield* verifyWorkspace;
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
            (references.length ? "\n助理转交的材料（仅供参考）：" + (yield* json(references)) : "");
          const buildPrompt = (prior?: string) =>
            employeePrompt(
              person,
              from,
              task + (capture ? "\n" + describe(capture, mode) : ""),
              contents,
              edit,
              bound,
              prior,
            );
          const result = yield* previousRun
            ? recovery.reply(previousRun, room, person, branch, scope.version)
            : ask(buildPrompt(), modelSelection, projectId, previous ? [] : attachments, {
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
                edit,
                ...(mode === "read" && access === "selected" && !bound && !previous
                  ? { resumePrompt: buildPrompt }
                  : {}),
              });
          yield* updates.wait(id);
          yield* verifyWorkspace;
          const changes = edit ? yield* employeeOutput(result.reply) : null;
          const reply = (changes?.summary ?? result.reply).trim();
          const content = addressedTo(reply, from)
            ? reply
                .slice(from.length + 1)
                .replace(/^[:：,，]\s*/u, "")
                .trimStart()
            : reply;
          if (!content) return yield* fail("Agent 没有返回内容，请重新提问。");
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
        }).pipe(Effect.tapError(markFailure(id)));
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
    let limits = yield* providerLimits;
    // 冷启动的占位目录没有实际能力，先等所选实例完成原生探测再确定范围。
    if (limits.pending?.has(directModel.instanceId)) {
      yield* validate(directModel);
      limits = yield* providerLimits;
    }
    const { brief, textOnly } = limits;
    if (to.id !== manager.id) {
      // 从工作标签追问时，资料范围不能回退到更宽的群默认权限。
      const constrained =
        replyTo?.access === "selected"
          ? { access: "selected" as const, files: replyTo.files }
          : replyTo?.access === "brief" ||
              (brief.has(directModel.instanceId) &&
                state.scopes.some((s) => s.person === to.id && s.access === "project"))
            ? { access: "brief" as const }
            : {};
      yield* answer(
        to,
        { ...to, question: text, ...constrained },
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
    const restricted =
      currentRoom.global || replyTo?.access === "brief" || brief.has(directModel.instanceId);
    const transfer = currentRoom.global
      ? yield* relay.context(currentRoom, source, projectRoot)
      : null;
    let reports: Array<{ name: string; summary: string; seq: number }> = [];
    let correcting = false;
    const directRoute = (request: NonNullable<typeof transfer>) =>
      request.message.quote === null && request.message.files === "[]"
        ? explicitProjectRoute(request.routing, request.message.previous ?? undefined)
        : undefined;
    const forwardProjects = Effect.fn("Company.forwardProjects")(function* (
      decision: typeof CollaborationReply.Type,
      parent?: string,
    ) {
      const routes = decision.projectRoutes ?? [decision.projectRoute!];

      if (
        !transfer ||
        (decision.projectRoute && decision.projectRoutes) ||
        reports.length ||
        decision.invitations.length ||
        decision.plan ||
        decision.checklist ||
        decision.ruleChanges?.length
      )
        return yield* fail("请在全局对话里单独转交项目需求，不要同时指派或授权。");
      if (routes.length > 1 && (transfer.message.quote !== null || transfer.message.files !== "[]"))
        return yield* fail("涉及多个项目时，请将引用或附件分别发送至对应会话。");
      const resolved = resolveProjectRoutes(transfer.routing, routes);
      if ("error" in resolved) return yield* fail(resolved.error);
      const targets = yield* Effect.forEach(resolved, (route) =>
        Effect.gen(function* () {
          const id = route.room ?? (yield* random.uuidV4());
          return { ...route, room: id, fresh: !route.room };
        }),
      );
      const transferRequest = Effect.gen(function* () {
        if (parent) yield* updates.verify(parent, false, "");
        yield* guard(manager.id, version);
        yield* verifyWorkspace;
        const latest = yield* relay.context(currentRoom, source, projectRoot);
        if (!parent && !directRoute(latest)) return yield* fail("项目或会话已变化，请核对后再试。");
        const check = resolveProjectRoutes(latest.routing, routes);
        if (
          "error" in check ||
          check.some(
            (x, i) =>
              x.projectId !== resolved[i]?.projectId ||
              x.room !== resolved[i]?.room ||
              x.title !== resolved[i]?.title,
          )
        )
          return yield* fail("项目或会话已变化，未转交，请核对后再试。");
        let result = source;
        for (const target of targets) {
          if (target.fresh)
            yield* insertRoom(
              target.room,
              target.projectId,
              manager.id,
              target.title,
              null,
              currentRoom,
            );
          result = yield* relay.forward(
            currentRoom,
            source,
            manager,
            version,
            target,
            latest,
            target.request ?? text,
          );
        }
        if (parent) yield* journal.ended(parent, result, null);
        else {
          // 与目标入队原子提交。直转不生成模拟执行，重启后只恢复项目侧。
          const [claimed] = yield* sql<{ operator: string }>`DELETE FROM collaboration_wakes
                WHERE source=${source} AND room=${room} AND consumed IS NULL AND failure IS NULL
                RETURNING operator`;
          if (!claimed) return yield* fail("原请求已处理或取消，未重复转交。");
          yield* sql`UPDATE collaboration_messages SET direct_room=${targets[0]!.room},direct_owner=${claimed.operator} WHERE seq=${source}`;
        }
      });
      // 所有目标先按同一顺序取得锁并在一个事务中入队。任意一项无效都不会部分派工。
      const locked = Effect.gen(function* () {
        const paths = new Set<string>();
        for (const target of targets) {
          const [row] = yield* sql<{
            cwd: string;
          }>`SELECT coalesce(r.worktree_path,p.workspace_root) AS cwd
                FROM projection_projects p LEFT JOIN collaboration_rooms r ON r.id=${target.room} AND r.project_id=p.project_id
                WHERE p.project_id=${target.projectId} AND p.deleted_at IS NULL AND p.archived_at IS NULL`;
          if (!row) return yield* fail("项目已不可用，未转交。");
          paths.add(row.cwd);
        }
        yield* [...paths]
          .sort()
          .reduce(
            (run, path) => checkoutLocks.withLock(path, run),
            sql.withTransaction(transferRequest),
          );
      });
      yield* targets
        .map((t) => t.room)
        .sort()
        .reduce((run, id) => roomLocks.withLock(id, run), locked);
      for (const { room: id } of targets) yield* schedule(id, manager.id);
      yield* notify;
    });
    if (transfer && !initialRun && !approved && state.enabled) {
      const route = directRoute(transfer);
      if (route) return yield* forwardProjects({ projectRoute: route, reply: "", invitations: [] });
    }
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
              ? (yield* timeline(room, { ids: [item.result] }))[0]
              : undefined;
            if (covered) return { name: request.name, seq: covered.seq, summary: covered.body };
            const person = roster.find((p) => p.id === personId && !p.lead);
            if (!person || person.name !== request.name.trim())
              return yield* fail("原 Agent 不可用，未改派给同名 Agent。");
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
        if (!assignmentSeq) return yield* uncertain("未找到助理指派消息，未继续派工。");
        reports = yield* runBatch(pending, assignmentSeq);
        pending = [];
      }
      if (reports.length) yield* guard(manager.id, version);
      active.set(room, new Set([manager.id]));
      yield* notify;
      const { roster, rules } = yield* sql.withTransaction(
        Effect.all({ roster: profiles(), rules: people.history(null, true) }),
      );
      const enabled = state.enabled && (yield* permission(manager.id)).version === version;
      if (approved) yield* journal.requirePlan(approved);
      // 当前轮次只接收定向补充，稍后的普通用户消息留给下一轮。
      const history = (yield* sql<Pick<Line, "seq" | "name" | "body">>`
        SELECT m.seq,m.name,
          (CASE WHEN m.copied_from IS NOT NULL THEN '[分支历史，仅作参考] ' ELSE '' END) || coalesce(m.delivered_body,m.body) AS body
        FROM collaboration_messages m LEFT JOIN collaboration_wakes w ON w.source=m.seq
        WHERE m.room=${room} AND m.canceled=0
          AND (m.author<>'user' OR m.seq=${source} OR w.consumed IS NOT NULL OR (w.source IS NULL AND m.seq<${source}) OR EXISTS (
          SELECT 1 FROM collaboration_updates u JOIN collaboration_executions x ON x.id=u.execution
          WHERE u.seq=m.seq AND x.room=m.room))
        ORDER BY m.seq DESC LIMIT 40`).toReversed();
      const info: Parameters<typeof supervisorPrompt>[0] = {
        branch,
        global: !!currentRoom.global,
        fromGlobal: !!origin,
        ...(transfer && !reports.length ? { routing: transfer.routing } : {}),
        linked: !currentRoom.global && worktreePath !== null,
        local: restricted,
        brief,
        textOnly,
        localTextOnly: textOnly.has(directModel.instanceId),
        manager,
        enabled,
        roster: roster.filter((p) => !p.lead),
        rules,
        scopes: yield* people.scopes(room),
        current,
        source,
        reports,
        history,
        list: yield* journal.list(room),
        plans: yield* journal.plans(room),
        reviews: (yield* journal.executions(room, { reviews: true })).map((x) => ({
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
      };
      const prompt = supervisorPrompt(info);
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
          access: approved || restricted ? "brief" : "project",
          plan,
          model: directModel,
          files: [],
          workspace: root,
          instruction: text,
          version,
        }));
      const published = yield* Deferred.make<boolean>();
      yield* Effect.addFinalizer(() => Deferred.succeed(published, false));
      const decision: typeof CollaborationReply.Type | null = yield* (
        resume
          ? recovery.reply(resume, room, manager, branch)
          : ask(
              correcting
                ? prompt +
                    "\n格式校验失败。上一条决定没有执行，不要重派已交付的工作。请只补正上条 JSON，保留原结论。方案 plan 内必须包含 title、body、acceptance、files、sources （真实消息数字数组）。清单 checklist 内必须单独写 base、text、sources。reply 和 invitations 都必需。invitations 中的 planRef、recheck、replaces 仅在需要时填写，且只能填整数。"
                : prompt,
              directModel,
              projectId,
              reports.length || correcting ? [] : incoming,
              {
                ...context(manager, parent, approved ? "plan:" + plan : restricted ? "brief" : ""),
                published: Deferred.await(published),
                ...(!correcting && (reports.length > 0 || history.some((m) => m.seq !== source))
                  ? { resumePrompt: (prior: string) => supervisorPrompt(info, prior) }
                  : {}),
              },
            )
      ).pipe(
        Effect.tapError(markFailure(parent)),
        Effect.catchIf(
          (e) => isFailure(e) && e.invalidDecision === true && !correcting,
          () => Effect.succeed(null),
        ),
      );
      if (!decision) {
        yield* Deferred.succeed(published, false);
        correcting = true;
        continue;
      }
      correcting = false;
      if (decision.projectRoute || decision.projectRoutes) {
        yield* forwardProjects(decision, parent).pipe(Effect.tapError(markFailure(parent)));
        return;
      }
      const invite = Effect.gen(function* () {
        yield* updates.verify(parent, false, "");
        if (currentRoom.global && decision.plan)
          return yield* fail("全局对话只能讨论方案，请在项目会话中提交开发方案。");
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
          if (!employee) return yield* fail("只能调整可用的协作 Agent的岗位规则。");
          const v = yield* people.patch(manager.id, employee, change);
          notices.push("已更新 " + employee.name + " 的 SOUL 至 v" + v + "。");
        }
        const pool: Profile[] = notices.length ? yield* profiles() : roster;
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
              return yield* fail("助理未返回完整的 Agent 档案，请重试。");
            person = {
              ...candidate,
              lead: false,
              workModel: null,
              ruleVersion: yield* register(candidate, false, manager.id),
            };
            pool.push(person);
            const role = candidate.role === name ? "" : `（${candidate.role}）`;
            notices.push(`已创建${name}${role}。`);
          }
          if (person.lead) return yield* fail("不能将助理作为协作 Agent指派。");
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
              return yield* fail("助理重复指派了相同工作，已暂停，请检查助理会话。");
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
          return yield* fail("助理没有返回内容，请重新提问。");
        const publicText =
          message || decision.plan?.title || (origin ? decision.checklist?.text.trim() : "");
        const seq = publicText ? yield* append(room, manager.id, manager.name, publicText) : source;
        if (decision.plan) yield* journal.submit(room, manager.id, seq, decision.plan);
        if (decision.checklist)
          yield* journal.update(room, manager.id, seq, parent, decision.checklist);
        if (origin && !questions.length && seq !== source) yield* relay.report(room, seq, "reply");
        yield* journal.ended(parent, seq === source ? null : seq, null);
        return { questions, seq };
      });
      const batch = yield* verifyWorkspace.pipe(
        Effect.andThen(sql.withTransaction(invite)),
        Effect.tapError(markFailure(parent)),
      );
      pending = batch.questions;
      assignmentSeq = batch.seq;
      yield* Deferred.succeed(
        published,
        !pending.length && batch.seq !== source && !!decision.reply.trim(),
      );
      if (!pending.length) return;
    }
  }, Effect.scoped);

  // 最后一轮查询交回结果前，刚入队的消息也必须能唤醒会话。
  const rescan = new Map<string, string>();
  const drain = Effect.fn("Company.drain")(function* (room: string) {
    while (true) {
      rescan.delete(room);
      // 出队和编辑共用短锁，原生执行期间仍可调整后续消息。
      const [item] = yield* roomLocks.withLock(
        room,
        recovery.pending(room).pipe(
          Effect.tap(([next]) =>
            Effect.sync(() => {
              if (next) processing.set(room, next.source);
            }),
          ),
        ),
      );
      if (!item) return;
      yield* Effect.gen(function* () {
        const state = yield* read(room, { internal: true });
        const to = state.profiles.find((p) => p.id === item.manager);
        const resumed = item.consumed
          ? state.executions.find((x) => x.id === item.consumed)
          : undefined;
        if (item.consumed && !resumed) return yield* uncertain("原派工已不可用，未重复派工。");
        const message =
          state.messages.find((m) => m.seq === item.source) ??
          (yield* timeline(room, { ids: [item.source] }))[0];
        if (!message || !to || !state.members.some((m) => m.room === room && m.person === to.id))
          return yield* fail("原执行人或消息不可用，未继续投递。");
        if ((yield* relay.forwarded(item.source)).length) yield* guard(to.id, item.version);
        const plan = state.plans.find((p) => p.seq === item.plan) ?? null;
        if (item.plan) {
          if (!plan || plan.approval !== item.source)
            return yield* fail("授权依据已经变化，未继续派工。");
          yield* guard(to.id, item.version);
          yield* journal.requirePlan(plan);
        }
        // 多人直发只存一条用户消息。逐个校验权限，各自在原生会话里答复，不经过助理二次派工。
        const targets = to.lead ? [] : (message.recipients ?? []).map((id) => ({ id }));
        const attachments = message.files.filter((f) => typeof f !== "string");
        if (
          !to.lead &&
          state.scopes.some(
            (scope) =>
              (message.recipients ?? [to.id]).includes(scope.person) &&
              ((message.quote !== null && !scope.messages) ||
                !canReceiveAttachments(scope, attachments)),
          )
        )
          return yield* fail("排队期间成员权限已变化，引用或附件未投递。");
        if (targets.length) {
          if (item.consumed)
            return yield* uncertain("多人消息处理被中断。已保留各人回执，请仅重试未完成的部分。");
          const members = new Map(
            state.profiles
              .filter(
                (p) => !p.lead && state.members.some((m) => m.room === room && m.person === p.id),
              )
              .map((p) => [p.id, p]),
          );
          if (targets.some(({ id }) => !members.has(id)))
            return yield* fail("收件人已变化，未继续投递。");
          const responding = new Set(targets.map((p) => p.id));
          active.set(room, responding);
          yield* notify;
          const replies = yield* Effect.forEach(
            targets,
            ({ id }) =>
              respond(
                state,
                members.get(id)!,
                item.prompt ?? message.body,
                item.version,
                attachments,
                null,
                item.source,
              ).pipe(
                Effect.ensuring(
                  Effect.sync(() => responding.delete(id)).pipe(Effect.andThen(notify)),
                ),
                Effect.result,
              ),
            { concurrency: "unbounded" },
          );
          const errors = replies.flatMap((r, i) =>
            r._tag === "Failure"
              ? [members.get(targets[i]!.id)!.name + "：" + problem(r.failure).message]
              : [],
          );
          if (errors.length) return yield* fail(errors.join("；"));
          return;
        }
        const prior = item.reply_to
          ? state.executions.find((x) => x.id === item.reply_to && x.person === to.id)
          : undefined;
        if (
          item.reply_to &&
          (!prior ||
            !state.workThreads.some(
              (t) => t.threadId === prior.threadId && t.person === to.id && t.current,
            ))
        )
          return yield* fail("排队期间工作区或工作会话已变化，未继续投递。");
        active.set(room, new Set([to.id]));
        yield* notify;
        yield* respond(
          state,
          to,
          item.prompt ?? message.body,
          item.version,
          attachments,
          plan,
          item.source,
          resumed,
          yield* decodeModel(item.reply_model),
          prior,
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
              yield* relay.failure(room, item.source, reason);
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
          processing.delete(room);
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
        recovery
          .reconcile()
          .pipe(Effect.andThen(relay.recoverFailures()), Effect.andThen(recovery.pending(null))),
      );
      for (const item of queue) yield* schedule(item.room, item.manager);
    }).pipe(Effect.mapError(problem)),
  );
  const stale = "工作树已变更，请核对当前分支和目录后重试。";
  const changeWorkspace = Effect.fn("Company.changeWorkspace")(function* (
    room: string,
    expected: number,
    change: WorkspaceChange,
  ) {
    if (
      !(yield* sql`SELECT 1 FROM collaboration_rooms WHERE id=${room} AND archived=0 AND deleted=0`)
        .length
    )
      return yield* fail("请先恢复会话再切换工作树。");
    if (!workspace) return yield* fail("未连接工作树服务。");
    const binding = yield* journal.binding(room);
    if (binding.workspaceVersion !== expected) return yield* fail(stale);
    const cwd = checkoutPath(binding.worktreePath, change) ?? binding.projectRoot;
    const shared = change.action === "switch" || change.action === "createBranch";
    const affected = shared
      ? yield* sql<{ id: string }>`SELECT r.id FROM collaboration_rooms r JOIN projection_projects p
          ON r.project_id=p.project_id WHERE r.id=${room} OR coalesce(r.worktree_path,p.workspace_root)=${cwd}`
      : [{ id: room }];
    const queued = yield* recovery.pending(null);
    if (affected.some(({ id }) => active.has(id) || queued.some((w) => w.room === id)))
      return yield* fail(
        shared
          ? "有会话正在使用这个工作目录，请等工作结束再切换分支。"
          : "当前群聊正在工作，请等工作结束再更换工作树。",
      );

    // Git 操作不占用数据库事务。切分支会改变同一目录下所有群聊的上下文。
    const target = yield* workspace(
      binding.projectRoot,
      binding.worktreePath,
      change,
      binding.project,
    );
    if (
      change.action === "use" &&
      binding.worktreePath === target.worktreePath &&
      (binding.branch === target.branch || binding.workspaceVersion === 0)
    )
      return;
    if (shared) {
      yield* sql`UPDATE collaboration_rooms SET branch=${target.branch},workspace_version=workspace_version+1,
        worktree_path=CASE WHEN id=${room} THEN ${target.worktreePath} ELSE worktree_path END
        WHERE id=${room} OR id IN (SELECT r.id FROM collaboration_rooms r JOIN projection_projects p ON r.project_id=p.project_id
          WHERE coalesce(r.worktree_path,p.workspace_root)=${cwd})`;
    } else {
      yield* sql`UPDATE collaboration_rooms SET worktree_path=${target.worktreePath},branch=${target.branch},
        workspace_version=workspace_version+1 WHERE id=${room}`;
    }
    yield* notify;
  }, Effect.scoped);
  const apply = Effect.fn("Company.apply")(function* (
    input: Exclude<CollaborationCommand, { kind: "workspace" }>,
    operator: string,
    owner: string,
    prepared = false,
  ) {
    const work = Effect.gen(function* () {
      if (input.kind === "forkRoom") return yield* messagesStore.fork(input);
      if (input.kind === "editMessage" || input.kind === "queueMessage") {
        const next = yield* messagesStore.change(input, owner, processing.get(input.room));
        if (next) return { room: next.room, person: next.person };
        return;
      }
      if (input.kind === "organize" || input.kind === "linkRoom") {
        const busy = new Set<string>();
        if (
          input.kind === "linkRoom" ||
          input.action === "delete" ||
          input.action === "archive" ||
          input.action === "purge"
        ) {
          for (const item of yield* recovery.pending(null)) busy.add(item.room);
          for (const key of yield* roomLocks.activeKeys) busy.add(key);
          for (const key of active.keys()) busy.add(key);
        }
        if (input.kind === "linkRoom") {
          const target = yield* relay.targetRoom(
            input.room,
            input.targetRoom,
            input.link ? "link" : "unlink",
          );
          if (input.link) yield* guard(target.manager, (yield* permission(target.manager)).version);
          const rooms = [input.room, target.id];
          yield* organization.ensureIdle(rooms, busy);
          if ((yield* organization.list([target.id])).some((r) => r.pending))
            return yield* fail("项目会话有待确认的方案，请先处理或取消方案。");
          yield* relay.link(target.id, input.link ? input.room : null);
          return;
        }
        yield* organization.organize(input, busy);
        if (input.action === "delete" || input.action === "purge" || input.action === "restore")
          yield* refreshDrafts;
        return;
      }
      if (input.kind === "setup") {
        // 以空名为条件，多个窗口同时提交或重试时只接受第一次命名。
        const [pending] =
          yield* sql`UPDATE collaboration_company SET name=${input.company ?? "Chorus"}
          WHERE id=1 AND name='' RETURNING id`;
        if (!pending) return;
        yield* checkName(supervisorId, input.supervisor);
        if (input.model) yield* validate(input.model);
        const [renamed] = yield* sql`UPDATE collaboration_profiles SET name=${input.supervisor},
          model=coalesce(${yield* encodeModel(input.model ?? null)},model)
          WHERE id=${supervisorId} AND lead=1 RETURNING id`;
        if (!renamed) return yield* fail("未找到助理。");
        return;
      }
      if (input.kind === "importDirectory") {
        if (!input.employees.length && !input.supervisor)
          return yield* fail("请选择要导入的 Agent。");
        // 整批复用用户编辑入口的校验。部门只做分类，助理只能显式更新 SOUL。
        for (const employee of input.employees) {
          const dept = employee.department;
          if (dept) {
            if (reservedTags.includes(dept)) return yield* fail("请更改保留的标签名称。");
            yield* sql`INSERT OR IGNORE INTO collaboration_departments(name) VALUES(${dept})`;
          }
          if ((yield* sql`SELECT 1 FROM collaboration_profiles WHERE id=${employee.id}`).length)
            return yield* fail("该 Agent 已导入，请刷新预览。");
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
          (reservedTags.includes(name) ||
            (yield* sql`SELECT name FROM collaboration_departments WHERE name=${name}`).length)
        )
          return yield* fail("标签名称已存在。");
        if (
          previous &&
          !(yield* sql`SELECT name FROM collaboration_departments WHERE name=${previous}`).length
        )
          return yield* fail("该标签已变更。");
        if (!name) yield* sql`DELETE FROM collaboration_departments WHERE name=${previous}`;
        else if (previous)
          yield* sql`UPDATE collaboration_departments SET name=${name} WHERE name=${previous}`;
        else yield* sql`INSERT INTO collaboration_departments(name) VALUES(${name})`;
        return;
      }
      if (input.kind === "remove") {
        if (input.id === supervisorId) return yield* fail("不能删除助理。");
        const related = yield* sql<{
          room: string;
        }>`SELECT room FROM collaboration_members WHERE person=${input.id}`;
        if ((yield* sql`SELECT 1 FROM collaboration_rooms WHERE manager=${input.id}`).length)
          return yield* fail("助理仍负责现有会话，不能删除。");
        if (related.some((m) => active.get(m.room)?.has(input.id)))
          return yield* fail("该 Agent 所在的会话正在回复，请稍后删除。");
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
        if (p.id === supervisorId && !p.model) return yield* fail("请为助理指定默认模型。");
        if (p.id !== supervisorId && !isId(p.id)) return yield* fail("Agent 标识无效。");
        const prior = (yield* profiles()).find((x) => x.id === p.id);
        if (!!prior?.lead !== !!p.lead) return yield* fail("只支持一位助理，不能新增或更换助理。");
        // 旧客户端编辑其他字段时，保留其看不到的额外标签。
        const profile =
          prior && !p.tags && (p.department === undefined || p.department === prior.department)
            ? { ...p, tags: prior.tags }
            : p;
        yield* register(profile, !!prior);
        return;
      }
      const room = input.kind === "adjust" && input.targetRoom ? input.targetRoom : input.room;
      if (input.kind === "create") {
        const [project] = yield* sql<{ root: string }>`SELECT workspace_root AS root
          FROM projection_projects WHERE project_id=${input.projectId} AND deleted_at IS NULL AND archived_at IS NULL`;
        if (!project) return yield* fail("项目不存在或已归档。");
        const [origin] = input.origin ? yield* organization.list([input.origin]) : [];
        const manager = input.manager ?? origin?.manager ?? supervisorId;
        const grant = yield* permission(manager);
        if (input.origin) {
          if (
            !origin?.global ||
            origin.archived ||
            origin.deleted ||
            origin.manager !== manager ||
            input.global ||
            origin.projectId === input.projectId
          )
            return yield* fail("只能从可用的全局对话创建同一助理的项目会话。");
          yield* guard(manager, grant.version);
        }
        // 每个全局对话只认领一次原生目录，助理和成员的线程都复用本群目录。
        let folder: string | null = null;
        if (folders && Option.contains(yield* folders.scratchRoot, project.root)) {
          const claimed = yield* folders.folderForThread({
            projectId: ProjectId.make(input.projectId),
            threadId: ThreadId.make(room),
            text: "Chorus",
          });
          if (Option.isNone(claimed)) return yield* fail("无法创建全局对话的独立目录。");
          folder = claimed.value;
        } else if (input.global) {
          return yield* fail("全局对话目录不可用，请重试。");
        }
        yield* insertRoom(
          room,
          input.projectId,
          manager,
          "新会话",
          folder,
          origin ? yield* withSelection(origin) : null,
        );
        return;
      }
      const state = yield* read(room, { internal: true });
      const current = state.rooms.find((r) => r.id === room);
      const manager = state.profiles.find((p) => p.lead && p.id === current?.manager);
      if (!current || !manager) return yield* fail("会话不存在。");
      if (current.deleted || current.archived) return yield* fail("请先恢复会话再操作。");
      if (input.kind === "member" || input.kind === "scope") {
        const id = input.kind === "member" ? input.person : input.scope.person;
        const p = state.profiles.find((x) => x.id === id && !x.lead);
        if (!p) return yield* fail("请选择可用的协作 Agent。");
        const member = state.scopes.find((s) => s.person === id);
        if (input.kind === "member" && !!member === input.join) return;
        if (
          active.get(room)?.has(id) ||
          state.executions.some((x) => x.person === id && ["running", "queued"].includes(x.state))
        )
          return yield* fail("请先停止该 Agent 当前的运行，再更改资料范围或移出群聊。");
        if (input.kind === "scope") {
          if (current.global && input.scope.access !== "brief")
            return yield* fail("全局对话只能分享消息和附件，不能授予项目访问权限。");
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
        return yield* fail("该 Agent 不在本会话中。");
      const { version } = yield* permission(manager.id);
      if (to.id !== manager.id) yield* guard(manager.id, version);
      const [duplicate] =
        yield* sql`SELECT seq FROM collaboration_messages WHERE request_id=${input.requestId}`;
      if (duplicate) return;
      if (input.kind === "adjust") {
        const target = state.executions.find((e) => e.id === input.execution);
        if (!target?.threadId || !target.runId || target.state !== "running")
          return yield* fail("指定运行已结束或尚未启动，未另开会话。");
        if (input.targetRoom) {
          const linked = yield* relay.targetRoom(input.room, room);
          if (target.source <= linked.linkedAfter)
            return yield* fail("原关联已变更，请进入项目会话处理。");
        }
        if (input.targetRoom || input.action !== "stop") {
          yield* guard(manager.id, version);
          if (
            !(yield* sql`SELECT 1 FROM collaboration_executions WHERE id=${target.id} AND grant_version=${version}`)
              .length
          )
            return yield* fail("原调度授权已变更，请重新指派。");
        }
        if ((yield* updates.stopping(target.id)).length)
          return yield* fail("运行已在停止中，未重复发送。");
        if (
          input.action === "steer" &&
          (yield* providerLimits).queueOnly.has(target.requested.instanceId)
        )
          return yield* fail("当前 Agent 不支持运行中插入消息。请明确选择原会话排队。");
        if (input.action !== "stop") {
          if (!input.text || target.mode === "supervisor")
            return yield* fail("请明确需要补充的 Agent 和要求。");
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
          project: (yield* journal.binding(room)).project,
          requestId: input.requestId,
        };
        yield* updates.register(adjustment);
        if (input.targetRoom) yield* relay.report(room, seq, "adjust");
        return { adjustment };
      }
      if (input.kind !== "send") {
        if (input.kind === "revokePlan") {
          const p = yield* journal.findPlan(room, input.seq, input.digest, to.id);
          const seq = yield* append(
            room,
            "user",
            "我",
            p.approval
              ? "撤销《" + p.title + "》v" + p.version + " 的开发授权。"
              : "取消《" + p.title + "》v" + p.version + " 方案。",
            input.requestId,
            p.seq,
          );
          yield* journal.revoke(p.seq, seq);
          yield* relay.report(room, seq, "revoke");
          return;
        }
        const p = yield* journal.permission(room, input.seq, input.digest, to.id);
        if (p.approval) return;
        if (active.has(room)) return yield* fail("助理正在处理消息，请稍后再确认。");
        yield* guard(manager.id, version);
        const text = "确认《" + p.title + "》v" + p.version + "，仅按本版范围开始开发。";
        const seq = yield* append(room, "user", "我", text, input.requestId, p.seq);
        yield* journal.approve(p, seq, operator, version);
        yield* relay.report(room, seq, "approval");
        return { room, person: to.id };
      }
      if (
        input.workspaceVersion !== undefined &&
        current.workspaceVersion !==
          input.workspaceVersion + (prepared && !input.targetRoom ? 1 : 0)
      )
        return yield* fail(stale);
      const destination = input.targetRoom ? yield* relay.targetRoom(room, input.targetRoom) : null;
      if (destination) {
        if (to.id !== manager.id) return yield* fail("指定项目会话时只能发给助理。");
        yield* guard(manager.id, version);
        if (input.prepareWorktree && input.targetWorkspaceVersion === undefined)
          return yield* fail(stale);
        if (input.quote !== undefined) yield* relay.checkQuote(room, input.quote, destination.id);
      }
      if (
        input.targetWorkspaceVersion !== undefined &&
        destination?.workspaceVersion !== input.targetWorkspaceVersion + (prepared ? 1 : 0)
      )
        return yield* fail(stale);
      const recipients = [...new Set(input.recipients ?? [to.id])];
      if (recipients[0] !== to.id || (recipients.length > 1 && recipients.includes(manager.id)))
        return yield* fail("请单独联系助理，或同时点名多位 Agent。");
      const reply = input.workReply;
      const prior = reply
        ? state.executions.findLast((x) => x.threadId === reply.threadId && x.person === to.id)
        : undefined;
      if (reply) {
        if (
          !prior ||
          input.targetRoom ||
          input.prepareWorktree ||
          recipients.length !== 1 ||
          input.workspaceVersion !== current.workspaceVersion ||
          !state.workThreads.some(
            (t) => t.current && t.person === to.id && t.threadId === reply.threadId,
          )
        )
          return yield* fail("工作会话与当前成员或工作区不匹配，请返回对话重新选择。");
        if (reply.model) yield* validate(reply.model);
      }
      const peopleById = new Map(state.profiles.map((p) => [p.id, p]));
      const addressed: Profile[] = [];
      for (const id of recipients) {
        const person = peopleById.get(id);
        if (!person || !state.members.some((m) => m.room === room && m.person === id))
          return yield* fail("该 Agent 不在本会话中。");
        if (id !== manager.id) addressed.push(person);
      }
      const text = input.text.trim() || messageAttachmentText(input.files);
      const body = userBody(text, addressed);
      const quoted =
        input.quote === undefined ? undefined : (yield* timeline(room, { ids: [input.quote] }))[0];
      if (input.quote !== undefined && !quoted) return yield* fail("只能引用本会话中的消息。");
      const files = input.files ?? [];
      const names = files.filter((f) => typeof f === "string");
      const attachments = files.filter((f) => typeof f !== "string");
      if (!input.text.trim() && !attachments.length) return yield* fail("请输入消息或添加附件。");
      if (
        state.scopes.some(
          (s) =>
            recipients.includes(s.person) &&
            ((!s.messages && quoted) || !canReceiveAttachments(s, attachments)),
        )
      )
        return yield* fail("有成员没有接收引用消息、文件或图片的权限。");
      if (
        attachments.some(
          (f) => parseThreadSegmentFromAttachmentId(f.id) !== toSafeThreadAttachmentSegment(room),
        )
      )
        return yield* fail("只能使用本会话的附件。");
      const limit = getProviderAttachmentLimitError(attachments);
      if (limit) return yield* fail(limit);
      if (attachments.length) {
        const { textOnly } = yield* providerLimits;
        const target =
          (destination ? state.rooms.find((r) => r.id === destination.id)?.model : current.model) ??
          manager.model!;
        if (
          (addressed.length ? addressed : [manager]).some((person) =>
            textOnly.has(
              (reply?.model ?? (person.id === manager.id ? target : (person.model ?? target)))
                .instanceId,
            ),
          )
        ) {
          yield* briefAttachmentPrompt(attachmentsDir, room, attachments, text);
        }
      }
      if (input.prepareWorktree && !prepared)
        return {
          prepare: input.prepareWorktree,
          version: destination?.workspaceVersion ?? current.workspaceVersion,
        };
      const source = yield* append(
        room,
        "user",
        "我",
        body,
        input.requestId,
        input.quote ?? null,
        yield* encodeFiles(files),
      );
      const content = userPrompt(text, quoted, names);
      if (
        !(yield* sql`SELECT 1 FROM collaboration_messages WHERE room=${room} AND author='user' AND seq < ${source} LIMIT 1`)
          .length
      )
        yield* sql`UPDATE collaboration_rooms SET title=${Array.from(text)
          .slice(0, current.global ? 48 : 24)
          .join("")} WHERE id=${room} AND custom_title=0`;
      if (destination) {
        yield* sql`UPDATE collaboration_messages SET direct_room=${destination.id},direct_owner=${owner} WHERE seq=${source}`;
        const request = yield* relay.context(
          current,
          source,
          (yield* journal.binding(room)).projectRoot,
        );
        let title = destination.title;
        if (title === "新会话") {
          const [named] = yield* sql<{
            title: string;
          }>`UPDATE collaboration_rooms SET title=${Array.from(text).slice(0, 24).join("")}
            WHERE id=${destination.id} AND custom_title=0 AND NOT EXISTS(SELECT 1 FROM collaboration_messages WHERE room=${destination.id} AND author='user')
            RETURNING title`;
          if (named) title = named.title;
        }
        yield* relay.forward(
          current,
          source,
          manager,
          version,
          {
            room: destination.id,
            projectId: destination.projectId,
            title,
            fresh: false,
          },
          request,
          content,
        );
        return { room: destination.id, person: manager.id };
      }
      yield* sql`INSERT INTO collaboration_wakes(source,room,manager,grant_version,prompt,original_text,operator,recipients,reply_model,reply_to)
        VALUES(${source},${room},${input.to},${version},${content},${text},${owner},${recipients.length > 1 ? yield* json(recipients) : null},${yield* encodeModel(reply?.model ?? null)},${prior?.id ?? null})`;
      return { room, person: input.to };
    });
    const pending = yield* sql.withTransaction(work).pipe(Effect.mapError(problem));
    if (pending?.prepare) return { prepare: pending.prepare, version: pending.version };
    if (pending && "adjustment" in pending) {
      yield* updates.deliver(pending.adjustment).pipe(Effect.forkIn(scope));
    } else if (pending) yield* schedule(pending.room, pending.person);
    yield* notify;
  });
  const command = Effect.fn("Company.command")(function* (
    request: CollaborationCommand,
    operator = "local",
    owner = operator,
  ) {
    yield* recover;
    if (
      request.kind === "queueMessage" ||
      request.kind === "editMessage" ||
      request.kind === "forkRoom"
    ) {
      yield* roomLocks.withLock(request.room, apply(request, operator, owner));
      return;
    }
    // 只按服务端保存的方案消息关联反查目的会话，后续仍使用项目原有锁和审批流程。
    const input =
      (request.kind === "approve" || request.kind === "revokePlan") &&
      (yield* journal.binding(request.room)).global
        ? { ...request, room: yield* relay.approvalRoom(request.room, request.seq) }
        : request;
    if (input.kind !== "workspace" && input.kind !== "send" && input.kind !== "approve") {
      yield* apply(input, operator, owner);
      return;
    }
    const room = input.kind === "send" && input.targetRoom ? input.targetRoom : input.room;
    // 同一群的首条消息与工作区选择按顺序受理，其他工作树仍可独立运行。
    const accept = Effect.gen(function* () {
      if (input.kind === "workspace")
        return yield* changeWorkspace(room, input.workspaceVersion, input.change);
      const pending = yield* apply(input, operator, owner);
      if (pending) {
        yield* changeWorkspace(room, pending.version, {
          action: "createWorktree",
          ...pending.prepare,
        });
        yield* apply(input, operator, owner, true);
      }
    });
    yield* roomLocks.withLock(
      room,
      Effect.gen(function* () {
        const binding = yield* journal.binding(room);
        if (binding.global && (input.kind !== "send" || input.prepareWorktree))
          return yield* fail("全局对话不能操作工作树或批准开发，请在项目会话中继续。");
        const source = binding.worktreePath ?? binding.projectRoot;
        const target =
          input.kind === "workspace"
            ? (checkoutPath(binding.worktreePath, input.change) ?? binding.projectRoot)
            : source;
        // 两个群同时互换目录时，按固定顺序获取锁。
        const paths = [...new Set([source, target])].sort();
        yield* paths.reduce((run, path) => checkoutLocks.withLock(path, run), accept);
      }),
    );
  }, Effect.mapError(problem));
  const publish = yield* makeDelivery(journal, deliveryHooks);
  const delivery = Effect.fn("Company.delivery")(function* (
    input: DeliveryRequest,
    owner = "local",
  ) {
    const room = input.room;
    return yield* roomLocks.withLock(
      room,
      Effect.gen(function* () {
        const binding = yield* journal.binding(room);
        if (binding.global) return yield* fail("请从方案对应的项目会话查看交付。");
        const cwd = binding.worktreePath ?? binding.projectRoot;
        const checkIdle = Effect.gen(function* () {
          const affected = yield* sql<{
            id: string;
          }>`SELECT r.id FROM collaboration_rooms r JOIN projection_projects p ON p.project_id=r.project_id
          WHERE r.id=${room} OR coalesce(r.worktree_path,p.workspace_root)=${cwd}`;
          const busy = new Set(active.keys());
          for (const w of yield* recovery.pending(null)) busy.add(w.room);
          yield* organization.ensureIdle(
            affected.map((r) => r.id),
            busy,
          );
        });
        const result = yield* checkoutLocks.withLock(cwd, publish(input, owner, cwd, checkIdle));
        if (input.action !== "preview") yield* notify;
        return result;
      }),
    );
  }, Effect.mapError(problem));
  return Company.of({
    command,
    subscribe,
    liveReply: replyStream,
    recover,
    delivery,
    drafts,
    saveDraft,
  });
});

export const layer = Layer.effect(
  Company,
  Effect.gen(function* () {
    const settings = yield* (yield* ServerSettings.ServerSettingsService).getSettings;
    const registry = yield* ProviderInstanceRegistry;
    const providerLimits = Effect.gen(function* () {
      const pending = new Set<string>(),
        brief = new Set<string>(),
        textOnly = new Set<string>(),
        queueOnly = new Set<string>();
      for (const instance of yield* registry.listInstances) {
        if (!instance.enabled) continue;
        const snapshot = yield* instance.snapshot.getSnapshot;
        if (snapshot.collaborationAccess === "brief") {
          brief.add(instance.instanceId);
          if (!snapshot.models.length) pending.add(instance.instanceId);
        }
        if (collaborationTextOnly(snapshot)) textOnly.add(instance.instanceId);
        if (collaborationQueueOnly(snapshot)) queueOnly.add(instance.instanceId);
      }
      return { pending, brief, textOnly, queueOnly };
    });
    const validate = yield* makeValidator;
    const config = yield* ServerConfig.ServerConfig;
    const attachmentsDir = yield* (yield* FileSystem.FileSystem)
      .realPath(config.attachmentsDir)
      .pipe(Effect.orElseSucceed(() => config.attachmentsDir));
    const company = yield* makeCompany(
      yield* makeNativeAsk(attachmentsDir),
      settings.defaultModelSelection,
      config.stateDir,
      yield* makeNativeControls,
      (selection) => validate(selection).pipe(Effect.map((result) => result.access)),
      providerLimits,
      yield* makeRoomWorkspace,
      yield* ManagedProjectFolders,
      attachmentsDir,
      yield* makeDeliveryHooks,
    );
    return Company.of({ ...company, command: yield* withAttachmentClaims(company.command) });
  }),
);
