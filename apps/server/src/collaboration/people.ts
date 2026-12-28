import {
  CollaborationError,
  RuleBlocks,
  type RuleVersion,
  type CollaborationReply,
  type Profile,
  type Scope,
  type Invitation,
} from "@t3tools/contracts/collaboration";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { json } from "./journal.ts";
import { readMaterials } from "./files.ts";

const fail = (message: string) => new CollaborationError({ message });
const decodeBlocks = Schema.decodeEffect(Schema.fromJsonString(RuleBlocks));
const decodeFiles = Schema.decodeEffect(Schema.fromJsonString(Schema.Array(Schema.String)));
type Change = NonNullable<(typeof CollaborationReply.Type)["ruleChanges"]>[number];
const conflict = "SOUL 版本已变化。已保留最新内容，请核对后再编辑。";
const join = (blocks: RuleBlocks) => blocks.map((b) => b.text).join("\n");
export const makePeople = Effect.fn("Collaboration.people")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const random = yield* SecureRandom.SecureRandom;
  const history = Effect.fn("Collaboration.history")(function* (
    id: string | null = null,
    currentEmployees = false,
  ) {
    const filter = currentEmployees
      ? sql`(person,version) IN (
          SELECT p.id,(SELECT max(v.version) FROM collaboration_rules v WHERE v.person=p.id)
          FROM collaboration_profiles p WHERE p.lead=0)`
      : sql`person IN (SELECT id FROM collaboration_profiles)`;
    const rows = yield* sql<
      Omit<RuleVersion, "blocks"> & { blocks: string }
    >`SELECT person,version,author,at,blocks,restored
      FROM collaboration_rules WHERE ${filter} ${id === null ? sql`` : sql`AND person=${id}`}
      ORDER BY version DESC`;
    return yield* Effect.forEach(rows, (row) =>
      decodeBlocks(row.blocks).pipe(Effect.map((blocks) => ({ ...row, blocks }))),
    );
  });
  const record = Effect.fn("Collaboration.record")(function* (
    person: string,
    author: string,
    version: number,
    blocks: RuleBlocks,
    restored: number | null = null,
  ) {
    const text = join(blocks);
    if (!text.trim() || text.length > 12000)
      return yield* fail("请填写完整的 SOUL，最多 12000 个字符。");
    const at = DateTime.formatIso(yield* DateTime.now);
    yield* sql`INSERT INTO collaboration_rules(person,version,author,at,blocks,restored)
      VALUES(${person},${version},${author},${at},${yield* json(blocks)},${restored})`;
    yield* sql`UPDATE collaboration_profiles SET soul=${text} WHERE id=${person}`;
    return version;
  });
  const save = Effect.fn("Collaboration.saveRules")(function* (
    id: string,
    soul: string,
    author: string,
    base?: number,
  ) {
    const [old] = yield* history(id);
    if (old && old.version !== base) return yield* fail(conflict);
    if (old && join(old.blocks) === soul) return old.version;
    // 先匹配未改动的段落，插入或移动时保留其作者和保护状态。
    const unused = new Map(old?.blocks.map((b) => [b.id, b]));
    const lines = soul.split(/\r?\n/);
    const exact = lines.map((text) => {
      const prior = [...unused.values()].find((b) => b.text === text);
      if (prior) unused.delete(prior.id);
      return prior;
    });
    const blocks = yield* Effect.forEach(lines, (text, i) =>
      Effect.gen(function* () {
        if (exact[i]) return exact[i];
        const prior = old?.blocks[i];
        const key = prior && unused.delete(prior.id) ? prior.id : yield* random.uuidV4();
        return { id: key, text, author, protected: author === "user" };
      }),
    );
    return yield* record(id, author, (old?.version ?? 0) + 1, blocks);
  });
  const restore = Effect.fn("Collaboration.restoreRules")(function* (
    person: string,
    base: number,
    version: number,
  ) {
    const versions = yield* history(person);
    if (versions[0]?.version !== base) return yield* fail(conflict);
    const old = versions.find((v) => v.version === version);
    if (!old || old.version >= base) return yield* fail("请选择可恢复的历史版本。");
    yield* record(person, "user", base + 1, old.blocks, version);
  });
  const patch = Effect.fn("Collaboration.changeRules")(function* (
    manager: string,
    employee: Profile,
    change: Change,
  ) {
    const [v] = yield* history(employee.id);
    if (employee.lead || !v || change.base !== v.version) return yield* fail(conflict);
    if (/[\n\r]/.test(change.text)) return yield* fail("每次只允许维护一个 SOUL 段落。");
    const block = change.block === null ? null : v.blocks.find((b) => b.id === change.block);
    if (block === undefined || block?.protected)
      return yield* fail("该 SOUL 段落由用户保护或已移除，助理不能修改。");
    const next = {
      id: block?.id ?? (yield* random.uuidV4()),
      text: change.text,
      protected: false,
      author: manager,
    };
    return yield* record(
      employee.id,
      manager,
      v.version + 1,
      block ? v.blocks.map((b) => (b === block ? next : b)) : [...v.blocks, next],
    );
  });
  const scopes = Effect.fn("Collaboration.scopes")(function* (room: string) {
    const rows = yield* sql<
      Omit<Scope, "files" | "images" | "messages"> & {
        files: string;
        images: number;
        messages: number;
      }
    >`SELECT m.person,
      coalesce(s.version,0) AS version,
      CASE WHEN r.is_global THEN 'brief' ELSE coalesce(s.access,'project') END AS access,
      coalesce(s.files,'[]') AS files,coalesce(s.messages,1) AS messages,coalesce(s.images,1) AS images
      FROM collaboration_members m JOIN collaboration_profiles p ON p.id=m.person
      JOIN collaboration_rooms r ON r.id=m.room
      LEFT JOIN collaboration_scopes s ON s.room=m.room AND s.person=m.person WHERE m.room=${room} AND p.lead=0`;
    return yield* Effect.forEach(rows, (row) =>
      decodeFiles(row.files).pipe(
        Effect.map((files) => ({ ...row, files, images: !!row.images, messages: !!row.messages })),
      ),
    );
  });
  const setScope = Effect.fn("Collaboration.setScope")(function* (
    room: string,
    next: Scope,
    root: string,
  ) {
    const prior = (yield* scopes(room)).find((s) => s.person === next.person);
    if (!prior || prior.version !== next.version)
      return yield* fail("成员或权限已变化，请重新选择。");
    const files = next.access === "selected" ? next.files : [];
    if (next.access === "selected") yield* readMaterials(root, files);
    yield* sql`INSERT INTO collaboration_scopes(room,person,version,access,files,messages,images)
      VALUES(${room},${next.person},${next.version + 1},${next.access},${yield* json(files)},${Number(next.messages)},${Number(next.images)})
      ON CONFLICT(room,person) DO UPDATE SET version=excluded.version,access=excluded.access,files=excluded.files,messages=excluded.messages,images=excluded.images`;
  });
  const resolve = Effect.fn("Collaboration.resolveScope")(function* (
    room: string,
    id: string,
    request: Invitation,
    approvedFiles?: readonly string[],
    direct = false,
  ) {
    const s = (yield* scopes(room)).find((s) => s.person === id);
    if (!s) return yield* fail("该 Agent 不在当前群中。");
    if ((!s.messages && request.sources?.length) || (!s.images && request.images?.length))
      return yield* fail("该 Agent 无权接收引用消息或图片。");
    const named = !!(request.files?.length || approvedFiles);
    const access =
      named && request.access !== "brief"
        ? "selected"
        : (request.access ?? (direct ? s.access : "brief"));
    const files = request.files?.length
      ? request.files
      : (approvedFiles ?? (access === "selected" ? s.files : []));
    if (
      (s.access === "brief" && access !== "brief") ||
      (s.access === "selected" &&
        (access === "project" || files.some((f) => !s.files.includes(f)))) ||
      (access === "brief" && (files.length || request.mode === "edit")) ||
      (access === "selected" && !files.length)
    )
      return yield* fail("指派超出群成员的资料范围，未提供代码或旧上下文。");
    return { ...s, access, files };
  });
  const legacy = yield* sql<{
    id: string;
    soul: string;
  }>`SELECT id,soul FROM collaboration_profiles p WHERE NOT EXISTS(SELECT 1 FROM collaboration_rules r WHERE r.person=p.id)`;
  for (const p of legacy) yield* save(p.id, p.soul, "user");
  return { history, save, restore, patch, scopes, setScope, resolve };
});
