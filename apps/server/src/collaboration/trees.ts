// oxlint-disable effecttsgo/node-builtin-import -- A private Git index and exclusive file copies avoid touching the source worktree.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import type { Plan, PlanDraft, TreeInfo } from "@t3tools/contracts/collaboration";
import { fingerprint, inspect, verify, gitAt, validatePaths, type Contents } from "./files.ts";

export const planPaths = (p: Pick<PlanDraft, "files" | "inputs">) => [
  ...p.files,
  ...(p.inputs ?? []),
];
const literal = (name: string) => ":(literal)" + name;
const entries = (value: string) => value.split("\0").filter(Boolean);
const paths = (files: readonly string[]) => ["--", ...files.map(literal)];
const readIndex = (root: string, files: readonly string[]) =>
  gitAt(root, ["ls-files", "--stage", "-z", ...paths(files)]);

export async function baseline(root: string, files: readonly string[]) {
  validatePaths(files);
  const contents = await inspect(root, files);
  const status = ["diff", "--no-ext-diff", "--no-textconv", "--no-renames", "--name-only", "-z"];
  const [commit, branch, index, staged, unstaged, top] = await Promise.all([
    gitAt(root, ["rev-parse", "--verify", "HEAD"]),
    gitAt(root, ["rev-parse", "--abbrev-ref", "HEAD"]),
    readIndex(root, files),
    gitAt(root, [...status, "--cached", "HEAD", ...paths(files)]),
    gitAt(root, [...status, ...paths(files)]),
    gitAt(root, ["rev-parse", "--show-toplevel"]),
  ]);
  verify(top.trimEnd() === root, "请选择仓库的工作树根目录。");
  const head = commit.trim();
  const tracked = new Set(
    entries(index).map((row) => {
      verify(
        /^100(?:644|755) [a-f0-9]{40,64} 0\t/.test(row),
        "范围内有未解决的冲突、链接或子模块。",
      );
      return row.slice(row.indexOf("\t") + 1);
    }),
  );
  const tree: TreeInfo = {
    head,
    branch: branch.trim(),
    staged: entries(staged),
    unstaged: entries(unstaged),
    untracked: files.filter((f) => !tracked.has(f) && contents[f] !== null),
  };
  return { head, tree, baseline: fingerprint({ root, head, index, contents }), contents, index };
}

export async function writeFiles(dir: string, contents: Contents, source?: string) {
  for (const [path, text] of Object.entries(contents)) {
    if (text === null) continue;
    const dest = NodePath.join(dir, path);
    await NodeFSP.mkdir(NodePath.dirname(dest), { recursive: true, mode: 0o700 });
    const mode = source
      ? await NodeFSP.lstat(NodePath.join(source, path))
          .then((s) => s.mode)
          .catch(() => 0)
      : 0;
    await NodeFSP.writeFile(dest, text, { flag: "wx", mode: mode & 0o111 ? 0o700 : 0o600 });
  }
}

// 每名执行人与集成目录使用独立的 HEAD 和暂存区。只读复用源仓库对象，不登记到源仓库。
export async function materialize(dir: string, source: string, head: string, contents: Contents) {
  const files = Object.keys(contents);
  validatePaths(files);
  const [objects, index, format] = await Promise.all([
    gitAt(source, ["rev-parse", "--path-format=absolute", "--git-path", "objects"]),
    readIndex(source, files),
    gitAt(source, ["rev-parse", "--show-object-format"]),
  ]);
  const db = objects.trimEnd();
  verify(
    NodePath.isAbsolute(db) && !db.includes("\n") && /^(sha1|sha256)$/.test(format.trim()),
    "无法安全定位原仓库的对象目录。",
  );
  await gitAt(dir, ["init", "-q", "--template=", "--object-format=" + format.trim()]);
  await NodeFSP.writeFile(NodePath.join(dir, ".git/objects/info/alternates"), db + "\n", {
    flag: "wx",
    mode: 0o600,
  });
  await gitAt(dir, ["update-ref", "--no-deref", "HEAD", head]);
  await gitAt(dir, ["read-tree", "HEAD"]);
  const selected = new Set(files);
  const rest = entries(await gitAt(dir, ["ls-files", "-z"])).filter((p) => !selected.has(p));
  if (rest.length)
    await gitAt(dir, ["update-index", "--skip-worktree", "-z", "--stdin"], rest.join("\0") + "\0");
  await gitAt(dir, ["update-index", "--force-remove", "-z", "--stdin"], files.join("\0") + "\0");
  if (index) await gitAt(dir, ["update-index", "-z", "--index-info"], index);
  await writeFiles(dir, contents, source);
  verify(
    fingerprint(await inspect(dir, files)) === fingerprint(contents),
    "独立工作树与指定版本不一致。",
  );
}

export async function verifyWorkspace(plan: Plan, published: string) {
  const files = planPaths(plan);
  const contents = await inspect(plan.target, files);
  verify(fingerprint(contents) === published, "交付工作树已变动，原内容已保留。");
  const tree = await baseline(plan.target, files);
  verify(
    tree.head === plan.head && tree.index === (await readIndex(plan.root, files)),
    "交付工作树的基准或暂存区已变化，停止写入。",
  );
  const extra = entries(await gitAt(plan.target, ["ls-files", "--others", "-z"])).filter(
    (f) => !files.includes(f),
  );
  verify(!extra.length, "交付工作树出现未授权的文件，已保留，请先核对。");
  return contents;
}
