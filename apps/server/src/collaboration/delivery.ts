import {
  Capture,
  CollaborationError,
  type DeliveryRequest,
  type DeliveryPreview,
  type Plan,
} from "@t3tools/contracts/collaboration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { assertCheckoutIdle } from "../git/sharedCheckoutGuard.ts";
import { VcsStatusBroadcaster } from "../vcs/VcsStatusBroadcaster.ts";
import { withWorkspaceLease } from "../workspace/workspaceLease.ts";
import { fileBatch, fileStamp } from "./deliveryFiles.ts";
import { fingerprint, local, validatePaths, verify, type Contents } from "./files.ts";
import { json, type makeJournal } from "./journal.ts";
import { selectFiles } from "./quality.ts";
import { baseline, planPaths, verifyWorkspace } from "./trees.ts";

const fail = (message: string) => new CollaborationError({ message });
const decodeContents = Schema.decodeEffect(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.NullOr(Schema.String))),
);
const decodeChecks = Schema.decodeEffect(Schema.fromJsonString(Capture.fields.checks));
type Receipt = { owner: string; path: string; stamp: string; revision: string };
type Journal = Effect.Success<ReturnType<typeof makeJournal>>;
const stale = "交付、授权或工作树已变化，请重新预览。";

export const makeDeliveryHooks = Effect.gen(function* () {
  const vcs = yield* VcsStatusBroadcaster;
  const services = yield* Effect.context<Effect.Services<ReturnType<typeof assertCheckoutIdle>>>();
  return {
    idle: (cwd: string) =>
      assertCheckoutIdle("Collaboration.delivery", cwd).pipe(
        Effect.provide(services),
        Effect.mapError((error) => fail(error.detail)),
      ),
    refresh: vcs.refreshAfterCheckout,
  };
});
export type DeliveryHooks = Effect.Success<typeof makeDeliveryHooks>;

async function inspectDelivery(
  p: Plan,
  published: string,
  saved: Contents | null,
  receipts: readonly Receipt[],
  owner: string,
  blocked: string | null,
) {
  const paths = planPaths(p);
  const source = await baseline(p.root, paths);
  const after = await verifyWorkspace(p, published);
  verify(source.head === p.head && p.tree && source.tree.branch === p.tree.branch, stale);
  // 升级前没有保存原文的方案，只有当前文件仍精确匹配授权哈希时才能补建凭据。
  const before = { ...source.contents, ...saved };
  verify(
    fingerprint({ root: p.root, head: p.head, index: source.index, contents: before }) ===
      p.baseline,
    "无法核实授权时的原文或暂存区已有变化。",
  );
  for (const input of p.inputs ?? [])
    verify(
      before[input] === source.contents[input] && before[input] === after[input],
      "方案的只读输入已变化。",
    );
  const dirty = new Set([...p.tree.staged, ...p.tree.unstaged, ...p.tree.untracked]);
  const stamps: Record<string, string | null> = Object.create(null);
  const files: DeliveryPreview["files"][number][] = [];
  for (const path of p.files) {
    const old = before[path] ?? null;
    const next = after[path] ?? null;
    if (old === next) continue;
    const applied = receipts.find((r) => r.path === path);
    const stamp = (await fileStamp(p.root + "/" + path))?.stamp ?? null;
    stamps[path] = stamp;
    let reason: string | null = null;
    if (dirty.has(path)) reason = "授权前已有本地改动，保留原文件。";
    else if (applied) {
      if (applied.owner !== owner) reason = "只能由原操作人撤销。";
      else if (
        applied.revision !== published ||
        applied.stamp !== stamp ||
        source.contents[path] !== next
      )
        reason = "应用后文件或交付版本已被修改，保留当前文件。";
    } else if (
      source.contents[path] !== old ||
      source.tree.unstaged.includes(path) ||
      source.tree.untracked.includes(path)
    ) {
      reason = "原文件已有其他改动。";
    } else reason = blocked;
    files.push({
      path,
      before: old,
      after: next,
      state: reason ? "conflict" : applied ? "applied" : "available",
      ...(reason && { reason }),
    });
  }
  return { files, before: selectFiles(p.files, before), stamps, source: source.baseline };
}

export const makeDelivery = Effect.fn("Delivery.make")(function* (
  journal: Journal,
  hooks?: DeliveryHooks,
) {
  const sql = yield* SqlClient.SqlClient;
  const snapshot = Effect.fn("Delivery.snapshot")(function* (
    input: DeliveryRequest,
    owner: string,
  ) {
    const { room, seq, digest } = input;
    const p = (yield* journal.plans(room)).find(
      (p) => p.seq === seq && p.room === room && p.digest === digest,
    );
    if (!p?.approval) return yield* fail("请先确认对应的项目方案。");
    const current = yield* journal.root(room);
    if (
      current.global ||
      current.root !== p.root ||
      current.project !== p.project ||
      (current.branch ?? "HEAD") !== p.tree?.branch
    )
      return yield* fail(stale);
    const [record] = yield* sql<{
      contents: string | null;
      version: number;
      enabled: number;
      grant: number;
      approved: number;
    }>`
      SELECT b.contents,coalesce(b.workspace_version,x.workspace_version) AS version,
        a.enabled,a.grant_version AS "grant",w.grant_version AS approved
      FROM collaboration_rooms r
      JOIN projection_projects project ON project.project_id=r.project_id AND project.deleted_at IS NULL AND project.archived_at IS NULL
      JOIN collaboration_profiles a ON a.id=r.manager AND a.lead=1
      JOIN collaboration_wakes w ON w.room=r.id AND w.source=${p.approval} AND w.plan=${seq} AND w.manager=a.id
      LEFT JOIN collaboration_executions x ON x.id=w.consumed AND x.room=r.id
      LEFT JOIN collaboration_delivery_baselines b ON b.plan=w.plan
      WHERE r.id=${room} AND r.manager=${p.manager} AND r.deleted=0 AND r.archived=0`;
    if (!record || record.version !== current.workspaceVersion) return yield* fail(stale);
    const published = yield* journal.published(p);
    if (!published) return yield* fail("尚无已发布的交付差异。");
    const [test] = yield* sql<{
      checks: string;
    }>`SELECT json_extract(capture,'$.checks') AS checks FROM collaboration_executions
      WHERE room=${room} AND plan=${seq} AND mode='test' AND state='ended' AND result IS NOT NULL
        AND revision=${published} AND json_extract(capture,'$.delivery')=${published}
        AND json_extract(capture,'$.origin')=${p.target} AND json_array_length(capture,'$.checks')>0
      ORDER BY result DESC LIMIT 1`;
    const checks = test ? yield* decodeChecks(test.checks) : [];
    const receipts =
      yield* sql<Receipt>`SELECT owner,path,revision,stamp FROM collaboration_delivery_receipts WHERE plan=${seq} ORDER BY path`;
    const saved = record.contents ? yield* decodeContents(record.contents) : null;
    const blocked =
      p.revoked || p.replacedBy || !record.enabled || record.grant !== record.approved
        ? "原开发授权已失效，只能撤销本人已应用且未被修改的文件。"
        : null;
    const details = yield* local(() =>
      inspectDelivery(p, published, saved, receipts, owner, blocked),
    );
    const warning = [
      blocked,
      checks.some((c) => c.exit !== 0)
        ? "该版本有验收命令未通过，请核对后再决定是否应用。"
        : !checks.length
          ? "本版没有可核实的自动验收记录。"
          : null,
    ]
      .filter(Boolean)
      .join(" ");
    const preview: DeliveryPreview = {
      root: p.root,
      branch: current.branch,
      files: details.files,
      checks,
      revision: fingerprint([
        digest,
        published,
        details.source,
        details.stamps,
        receipts,
        current.workspaceVersion,
        record.grant,
        blocked,
        checks,
        owner,
      ]),
      ...(warning && { warning }),
    };
    return { preview, details, published, version: current.workspaceVersion, legacy: !saved };
  });
  return Effect.fn("Delivery.publish")(function* <E>(
    input: DeliveryRequest,
    owner: string,
    cwd: string,
    idle: Effect.Effect<void, E>,
  ) {
    if (input.action === "preview")
      return (yield* sql.withTransaction(snapshot(input, owner))).preview;
    const publish = Effect.gen(function* () {
      if (hooks) yield* hooks.idle(cwd);
      const batch = fileBatch();
      const run = Effect.gen(function* () {
        yield* idle;
        const current = yield* snapshot(input, owner);
        if (current.preview.revision !== input.revision) return yield* fail(stale);
        const apply = input.action === "apply";
        const paths = input.paths ?? [];
        yield* local(async () => validatePaths(paths));
        const selected = current.preview.files.filter((f) => paths.includes(f.path));
        if (
          selected.length !== paths.length ||
          selected.some((f) => f.state !== (apply ? "available" : "applied"))
        )
          return yield* fail("所选文件有冲突、未授权或状态已变化，未执行操作。");
        if (current.legacy)
          yield* sql`INSERT INTO collaboration_delivery_baselines(plan,contents,workspace_version)
          VALUES(${input.seq},${yield* json(current.details.before)},${current.version})`;
        for (const file of selected) {
          const stamp = yield* local(() =>
            batch.replace(
              current.preview.root,
              file.path,
              apply ? file.before : file.after,
              current.details.stamps[file.path] ?? null,
              apply ? file.after : file.before,
            ),
          );
          if (apply) {
            if (!stamp) return yield* fail(stale);
            yield* sql`INSERT INTO collaboration_delivery_receipts(plan,path,owner,revision,stamp) VALUES(${input.seq},${file.path},${owner},${current.published},${stamp})`;
          } else
            yield* sql`DELETE FROM collaboration_delivery_receipts WHERE plan=${input.seq} AND path=${file.path} AND owner=${owner}`;
        }
        const { preview } = yield* snapshot(input, owner);
        if (
          preview.files.some(
            (f) =>
              paths.includes(f.path) && (apply ? f.state !== "applied" : f.state === "applied"),
          )
        )
          return yield* fail(stale);
        return preview;
      });
      return yield* sql.withTransaction(run).pipe(
        Effect.onExit((exit) =>
          Effect.gen(function* () {
            const errors = yield* Effect.promise(() => batch.finish(Exit.isSuccess(exit)));
            if (errors.length)
              yield* Effect.logError(
                "交付临时文件恢复或清理失败，保留现场",
                input.room,
                input.seq,
                errors,
              );
          }),
        ),
        Effect.uninterruptible,
      );
    });
    const preview = yield* withWorkspaceLease(cwd, publish);
    if (hooks) yield* hooks.refresh(cwd);
    return preview;
  });
});
