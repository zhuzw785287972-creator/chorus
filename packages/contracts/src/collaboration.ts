import { TurnTokenUsage } from "./providerRuntime.ts";
import { ChatImageAttachment } from "./chatAttachment.ts";
import { ModelSelection } from "./modelSelection.ts";
import * as Effect from "effect/Effect";
import * as SchemaTransformation from "effect/SchemaTransformation";
import * as Schema from "effect/Schema";

export const localGrokId = "grok-local";
export function supportsCollaboration(driver: string | undefined, instanceId: string) {
  return driver === "codex"
    ? instanceId !== localGrokId
    : driver === "cursor" && instanceId === localGrokId;
}
export const workThreadPrefix = "collab-";
export const supervisorId = "supervisor";
const Id = Schema.NonEmptyString.check(Schema.isMaxLength(100));
const Name = Schema.Trimmed.check(Schema.isMinLength(1), Schema.isMaxLength(48));
const Text = Schema.Trimmed.check(Schema.isMinLength(1), Schema.isMaxLength(12000));

const Request = Schema.String.check(Schema.isUUID());
const Files = Schema.Array(Schema.NonEmptyString.check(Schema.isMaxLength(512)));
const Sources = Schema.Array(Schema.Int);
export const Access = Schema.Literals(["brief", "selected", "project"]);
export type Access = typeof Access.Type;
export const RuleBlocks = Schema.Array(
  Schema.Struct({ id: Id, text: Schema.String, protected: Schema.Boolean, author: Id }),
);
export type RuleBlocks = typeof RuleBlocks.Type;
const RuleVersion = Schema.Struct({
  person: Id,
  version: Schema.Int,
  author: Id,
  at: Schema.String,
  blocks: RuleBlocks,
  restored: Schema.NullOr(Schema.Int),
});
export type RuleVersion = typeof RuleVersion.Type;
const Scope = Schema.Struct({
  person: Id,
  access: Access,
  files: Files,
  messages: Schema.Boolean,
  images: Schema.Boolean,
  version: Schema.Int,
});
export type Scope = typeof Scope.Type;
const Commands = Schema.Array(Schema.Array(Schema.NonEmptyString.check(Schema.isMaxLength(1024))));
const TreeInfo = Schema.Struct({
  head: Schema.String,
  branch: Schema.String,
  staged: Files,
  unstaged: Files,
  untracked: Files,
});
export type TreeInfo = typeof TreeInfo.Type;
export const Capture = Schema.Struct({
  tree: TreeInfo,
  scope: Files,
  scopeDigest: Schema.optionalKey(Schema.String),
  origin: Schema.String,
  delivery: Schema.NullOr(Schema.String),
  baseline: Schema.String,
  revision: Schema.String,
  location: Schema.String,
  previous: Schema.NullOr(Schema.Int),
  subject: Schema.String,
  diff: Schema.String,
  checks: Schema.Array(
    Schema.Struct({
      argv: Schema.Array(Schema.String),
      exit: Schema.NullOr(Schema.Int),
      output: Schema.String,
    }),
  ),
});
export type Capture = typeof Capture.Type;
const PlanDraft = Schema.Struct({
  inputs: Schema.optionalKey(Files),
  checks: Schema.optionalKey(Commands),
  title: Schema.NonEmptyString.check(Schema.isMaxLength(200)),
  body: Text,
  files: Files,
  acceptance: Text,
  sources: Sources,
  revises: Schema.optionalKey(Schema.NullOr(Schema.Int)),
});
export type PlanDraft = typeof PlanDraft.Type;
const ChecklistDraft = Schema.Struct({
  before: Schema.optionalKey(Schema.NonEmptyString.check(Schema.isMaxLength(24000))),
  base: Schema.Int,
  text: Schema.String.check(Schema.isMaxLength(24000)),
  sources: Sources,
});
// 部分模型会将主管收到的回报索引整条复制，授权仍只按本群数据库中的回报校验。
const ReviewRef = Schema.Union([Schema.Int, Schema.Struct({ result: Schema.Int })]).pipe(
  Schema.decodeTo(
    Schema.Int,
    SchemaTransformation.transform({
      decode: (v) => (typeof v === "number" ? v : v.result),
      encode: (v) => v,
    }),
  ),
);
const invitationFields = {
  name: Schema.String,
  role: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed(""))),
  soul: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed(""))),
  model: Schema.optionalKey(Schema.NullOr(ModelSelection)),
  access: Schema.optionalKey(Access),
  images: Schema.optionalKey(Sources),
  mode: Schema.optionalKey(Schema.Literals(["read", "edit", "review", "test"])),
  files: Schema.optionalKey(Files),
  sources: Schema.optionalKey(Sources),
  replaces: Schema.optionalKey(Schema.Int),
  planRef: Schema.optionalKey(Schema.Int),
  subject: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(512))),
  location: Schema.optionalKey(Schema.Literals(["project", "delivery"])),
  rationale: Schema.optionalKey(Schema.String),
  fresh: Schema.optionalKey(Schema.Boolean),
};
export const CollaborationReply = Schema.Struct({
  reply: Schema.String,
  invitations: Schema.Array(
    Schema.Union([
      Schema.Struct({
        ...invitationFields,
        question: Schema.String,
        recheck: Schema.optionalKey(ReviewRef),
      }),
      Schema.Struct({
        ...invitationFields,
        question: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed(""))),
        recheck: ReviewRef,
      }),
    ]),
  ).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
  ruleChanges: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({ name: Name, base: Schema.Int, block: Schema.NullOr(Id), text: Text }),
    ),
  ),
  checklist: Schema.optionalKey(Schema.NullOr(ChecklistDraft)),
  plan: Schema.optionalKey(Schema.NullOr(PlanDraft)),
});
export type Invitation = (typeof CollaborationReply.Type)["invitations"][number];
export const EmployeeChanges = Schema.Struct({
  summary: Schema.NonEmptyString,
  edits: Schema.Array(
    Schema.Struct({
      path: Schema.NonEmptyString,
      before: Schema.NullOr(Schema.String),
      after: Schema.String,
    }),
  ),
});
const Checklist = Schema.Struct({
  version: Schema.Int,
  text: Schema.String,
  sources: Sources,
  author: Id,
  at: Schema.String,
  origin: Schema.Int,
});
export type Checklist = typeof Checklist.Type;
export const PlanDocument = Schema.Struct({
  ...PlanDraft.fields,
  tree: Schema.optionalKey(TreeInfo),
  seq: Schema.Int,
  version: Schema.Int,
  room: Id,
  project: Id,
  manager: Id,
  root: Schema.String,
  target: Schema.String,
  baseline: Schema.String,
  head: Schema.String,
  digest: Schema.String,
});
const Plan = Schema.Struct({
  ...PlanDocument.fields,
  approval: Schema.NullOr(Schema.Int),
  approvedAt: Schema.NullOr(Schema.String),
  revoked: Schema.NullOr(Schema.Int),
  replacedBy: Schema.NullOr(Schema.Int),
});
export type Plan = typeof Plan.Type;
export const ModelReceipts = Schema.Array(
  Schema.Struct({
    id: Schema.String,
    instanceId: Schema.String,
    model: Schema.NullOr(Schema.String),
    usage: Schema.NullOr(TurnTokenUsage),
  }),
);
const Execution = Schema.Struct({
  receipts: ModelReceipts,
  id: Id,
  person: Id,
  name: Name,
  source: Schema.Int,
  parent: Schema.NullOr(Id),
  replaces: Schema.NullOr(Id),
  rationale: Schema.NullOr(Schema.String),
  threadId: Schema.NullOr(Schema.String),
  runId: Schema.NullOr(Schema.String),
  mode: Schema.String,
  plan: Schema.NullOr(Schema.Int),
  capture: Schema.NullOr(Capture),
  instruction: Schema.String,
  access: Schema.String,
  materials: Sources,
  ruleVersion: Schema.NullOr(Schema.Int),
  requested: ModelSelection,
  sent: Schema.NullOr(ModelSelection),
  actual: Schema.NullOr(Schema.String),
  state: Schema.Literals(["queued", "running", "ended", "error", "unknown", "stopped"]),
  created: Schema.String,
  updated: Schema.String,
  result: Schema.NullOr(Schema.Int),
  reason: Schema.NullOr(Schema.String),
  files: Files,
  workspace: Schema.String,
  evidence: Schema.NullOr(Schema.String),
  revision: Schema.NullOr(Schema.String),
});
export type Execution = typeof Execution.Type;
export const messageFiles = Schema.Array(
  Schema.Union([Schema.NonEmptyString.check(Schema.isMaxLength(255)), ChatImageAttachment]),
).check(Schema.isMaxLength(12));
const Profile = Schema.Struct({
  id: Id,
  name: Name,
  role: Name,
  lead: Schema.optionalKey(Schema.Boolean),
  ruleVersion: Schema.optionalKey(Schema.Int),
  workModel: Schema.optionalKey(Schema.NullOr(ModelSelection)),
  avatar: Schema.optionalKey(
    Schema.NullOr(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 9 }))),
  ),
  avatarImage: Schema.optionalKey(
    Schema.NullOr(
      Schema.String.check(
        Schema.isMaxLength(54000),
        Schema.isPattern(
          /^data:image\/(?:webp;base64,UklGR|png;base64,iVBORw0KGgo)[A-Za-z0-9+/]+={0,2}$/,
        ),
      ),
    ),
  ),
  department: Schema.optionalKey(Schema.NullOr(Name)),
  soul: Text,
  model: Schema.NullOr(ModelSelection),
});
export type Profile = typeof Profile.Type;
const WorkUpdate = Schema.Struct({
  seq: Schema.Int,
  execution: Id,
  kind: Schema.Literals(["steer", "stop", "queue"]),
  state: Schema.Literals([
    "pending",
    "sent",
    "queued",
    "read",
    "confirmed",
    "late",
    "uncertain",
    "stopped",
    "failed",
  ]),
  reason: Schema.NullOr(Schema.String),
  acknowledged: Schema.NullOr(Schema.Int),
  nextExecution: Schema.NullOr(Id),
});
export type WorkUpdate = typeof WorkUpdate.Type;
export const CollaborationCommand = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("grant"),
    manager: Schema.optionalKey(Id),
    enabled: Schema.Boolean,
    company: Schema.optionalKey(Name),
  }),
  Schema.Struct({
    kind: Schema.Literal("department"),
    previous: Schema.NullOr(Name),
    name: Schema.NullOr(Name),
  }),
  Schema.Struct({
    kind: Schema.Literal("restore"),
    person: Id,
    base: Schema.Int,
    version: Schema.Int,
  }),
  Schema.Struct({ kind: Schema.Literal("member"), room: Id, person: Id, join: Schema.Boolean }),
  Schema.Struct({ kind: Schema.Literal("scope"), room: Id, scope: Scope }),
  Schema.Struct({ kind: Schema.Literal("remove"), id: Id }),
  Schema.Struct({ kind: Schema.Literal("save"), profile: Profile }),
  Schema.Struct({
    kind: Schema.Literal("importDirectory"),
    employees: Schema.Array(
      Schema.Struct({
        id: Request,
        name: Name,
        role: Name,
        department: Schema.NullOr(Name),
        soul: Text,
        model: Schema.NullOr(ModelSelection),
      }),
    ),
    supervisor: Schema.NullOr(Schema.Struct({ base: Schema.Int, soul: Text })),
  }),
  Schema.Struct({
    kind: Schema.Literal("create"),
    manager: Schema.optionalKey(Id),
    projectId: Id,
    room: Schema.String.check(Schema.isUUID()),
  }),
  Schema.Struct({
    kind: Schema.Literals(["approve", "revokePlan"]),
    room: Id,
    seq: Schema.Int,
    digest: Schema.NonEmptyString,
    requestId: Request,
  }),
  Schema.Struct({
    kind: Schema.Literal("adjust"),
    room: Id,
    execution: Id,
    requestId: Request,
    action: Schema.Literals(["steer", "stop", "queue"]),
    text: Schema.optionalKey(Text),
  }),
  Schema.Struct({ kind: Schema.Literal("model"), room: Id, model: Schema.NullOr(ModelSelection) }),
  Schema.Struct({
    kind: Schema.Literal("send"),
    room: Id,
    text: Text,
    to: Id,
    quote: Schema.optionalKey(Schema.Int),
    files: Schema.optionalKey(messageFiles),
    requestId: Schema.String.check(Schema.isUUID()),
  }),
]);
export type CollaborationCommand = typeof CollaborationCommand.Type;
export const CollaborationState = Schema.Struct({
  enabled: Schema.Boolean,
  checklist: Schema.NullOr(Checklist),
  plans: Schema.Array(Plan),
  executions: Schema.Array(Execution),
  updates: Schema.Array(WorkUpdate),
  inbox: Schema.Array(Schema.Int),
  company: Name,
  departments: Schema.Array(Name),
  workThreads: Schema.Array(Schema.Struct({ person: Id, threadId: Id })),
  responders: Schema.Array(Schema.Struct({ room: Id, person: Id })),
  profiles: Schema.Array(Profile),
  permissions: Schema.Array(Schema.Struct({ manager: Id, enabled: Schema.Boolean })),
  rules: Schema.Array(RuleVersion),
  scopes: Schema.Array(Scope),
  rooms: Schema.Array(
    Schema.Struct({
      id: Id,
      projectId: Id,
      manager: Id,
      lastAt: Schema.NullOr(Schema.String),
      title: Schema.String,
      model: Schema.NullOr(ModelSelection),
    }),
  ),
  members: Schema.Array(Schema.Struct({ room: Id, person: Id })),
  active: Schema.Array(Schema.String),
  room: Schema.String,
  messages: Schema.Array(
    Schema.Struct({
      seq: Schema.Number,
      author: Id,
      name: Schema.String,
      body: Schema.String,
      at: Schema.String,
      quote: Schema.NullOr(Schema.Int),
      files: messageFiles,
    }),
  ),
});
export type CollaborationState = typeof CollaborationState.Type;
export class CollaborationError extends Schema.TaggedError<CollaborationError>()(
  "CollaborationError",
  {
    message: Schema.String,
    invalidDecision: Schema.optionalKey(Schema.Boolean),
    interrupted: Schema.optionalKey(Schema.Boolean),
    uncertain: Schema.optionalKey(Schema.Boolean),
  },
) {}
