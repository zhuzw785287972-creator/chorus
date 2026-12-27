// oxlint-disable effecttsgo/node-builtin-import -- Exclusive publication beside the delivery directory.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import type { EmployeeChanges, Plan } from "@t3tools/contracts/collaboration";
import { inspect, local, verify, fingerprint, type Contents } from "./files.ts";
import { baseline, materialize, planPaths, verifyWorkspace } from "./trees.ts";

export const planBaseline = (root: string, files: readonly string[]) =>
  local(async () => {
    const { head, tree, baseline: hash } = await baseline(root, files);
    return { head, tree, baseline: hash };
  });
const ensureCurrent = async (plan: Plan) => {
  const current = await baseline(plan.root, planPaths(plan));
  verify(
    current.baseline === plan.baseline,
    "项目代码基线已变化，本版无法继续写入。请主管重新核对并提交新版。",
  );
  return current.contents;
};
export const checkPlan = (plan: Plan) => local(() => ensureCurrent(plan));
export const targetFor = (dir: string, room: string, key: string) =>
  NodePath.resolve(dir, "collaboration", room, key);

export const applyChanges = (
  plan: Plan,
  allowed: Contents,
  changes: typeof EmployeeChanges.Type,
  published: string | null,
  employeeTree?: string,
) =>
  local(async () => {
    const original = await ensureCurrent(plan);
    const current = published ? await inspect(plan.target, planPaths(plan)) : original;
    verify(
      !published || fingerprint(current) === published,
      "独立工作区包含未核对的改动，保留原内容。",
    );
    const next = { ...current };
    const changed = new Set<string>();
    verify(changes.edits.length, "没有收到可写入的差异。");
    for (const edit of changes.edits) {
      const file = edit.path;
      verify(Object.hasOwn(allowed, file) && plan.files.includes(file), "拒绝写入未授权文件。");
      verify(current[file] === allowed[file], "该文件已被其他人修改，保留原内容，请重新核对。");
      const text = next[file];
      if (edit.before === null) {
        verify(text === null, "只能在新路径创建文件。");
        next[file] = edit.after;
      } else {
        verify(
          typeof text === "string" &&
            edit.before &&
            text.indexOf(edit.before) !== -1 &&
            text.indexOf(edit.before) === text.lastIndexOf(edit.before),
          "未找到唯一的原文，已取消本次写入。",
        );
        next[file] = text.replace(edit.before, () => edit.after);
      }
      verify(
        !next[file]?.includes("\0") && Buffer.byteLength(next[file] ?? "") <= 2 * 1024 * 1024,
        "拒绝二进制或过大改动。",
      );
      if (next[file] !== current[file]) changed.add(file);
      else changed.delete(file);
    }
    verify(changed.size, "未产生有效差异。");
    if (employeeTree) {
      verify(
        fingerprint(await inspect(employeeTree, Object.keys(allowed))) === fingerprint(allowed),
        "个人工作树已发生改动，停止集成。",
      );
      for (const file of changed) {
        const dest = NodePath.join(employeeTree, file);
        await NodeFSP.mkdir(NodePath.dirname(dest), { recursive: true, mode: 0o700 });
        await NodeFSP.writeFile(dest, next[file]!, {
          flag: allowed[file] === null ? "wx" : "w",
          mode: 0o600,
        });
      }
    }
    const parent = NodePath.dirname(plan.target);
    await NodeFSP.mkdir(parent, { recursive: true, mode: 0o700 });
    verify((await NodeFSP.realpath(parent)) === parent, "交付目录路径异常。");
    const stage = await NodeFSP.mkdtemp(NodePath.join(parent, ".stage-"));
    try {
      await materialize(stage, plan.root, plan.head, next);
      if (published) await verifyWorkspace(plan, published);
      const previous = stage + "-previous";
      if (!published)
        verify(
          !(await NodeFSP.readdir(parent)).includes(NodePath.basename(plan.target)),
          "交付目录已存在，请核对后重试。",
        );
      else
        verify(
          fingerprint(await inspect(plan.target, planPaths(plan))) === published,
          "交付目录在写入前已变化。",
        );
      if (published) await NodeFSP.rename(plan.target, previous);
      try {
        await NodeFSP.rename(stage, plan.target);
      } catch (e) {
        if (published) await NodeFSP.rename(previous, plan.target);
        throw e;
      }
      return { revision: fingerprint(next), files: [...changed] };
    } finally {
      await NodeFSP.rm(stage, { recursive: true, force: true });
    }
  });
