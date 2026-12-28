// oxlint-disable effecttsgo/node-builtin-import -- The local checkout needs lstat, realpath and exclusive publication on the same filesystem.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeChildProcess from "node:child_process";
import * as NodeUtil from "node:util";
import * as Schema from "effect/Schema";
import * as Effect from "effect/Effect";
import { CollaborationError, MAX_SNAPSHOT_FILE_BYTES } from "@t3tools/contracts/collaboration";

const run = NodeUtil.promisify(NodeChildProcess.execFile);
export const fingerprint = (value: unknown) =>
  NodeCrypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
const failed = (message: string) => new CollaborationError({ message });
const isFailure = Schema.is(CollaborationError);
export const local = <T>(fn: () => Promise<T>) =>
  Effect.tryPromise({
    try: fn,
    catch: (e) =>
      isFailure(e) ? e : failed("无法读取或创建独立工作区，请检查项目、仓库和文件权限。"),
  });
export function verify(ok: unknown, message: string): asserts ok {
  if (!ok) throw failed(message);
}
export function validatePaths(files: readonly string[]) {
  verify(files.length, "需要列出本版方案允许改动的文件。");
  const seen = new Set<string>();
  for (const file of files) {
    const key = file.normalize("NFC").toLowerCase();
    verify(
      !seen.has(key) &&
        !NodePath.isAbsolute(file) &&
        file
          .split("/")
          .every(
            (p) =>
              !!p &&
              p !== "." &&
              p !== ".." &&
              !/^[.](?:git|env|ssh|t3|codex)(?:$|[.])/i.test(p) &&
              !/[\\:\x00-\x1f]/.test(p) &&
              p === p.trim() &&
              !p.endsWith("."),
          ),
      "方案中有重复、受保护或不安全的文件路径。",
    );
    seen.add(key);
  }
}

async function fileText(root: string, file: string) {
  const full = NodePath.join(root, file);
  const info = await NodeFSP.lstat(full).catch((e: NodeJS.ErrnoException) => {
    if (e.code === "ENOENT") return null;
    throw e;
  });
  if (!info) {
    let parent = NodePath.dirname(full);
    while (parent !== root) {
      const stat = await NodeFSP.lstat(parent).catch((e: NodeJS.ErrnoException) => {
        if (e.code === "ENOENT") return null;
        throw e;
      });
      if (stat) {
        verify(
          stat.isDirectory() && (await NodeFSP.realpath(parent)) === parent,
          "拒绝通过链接访问目录。",
        );
        break;
      }
      parent = NodePath.dirname(parent);
    }
    return null;
  }
  verify(
    info.isFile() &&
      info.nlink === 1 &&
      info.size <= MAX_SNAPSHOT_FILE_BYTES &&
      (await NodeFSP.realpath(full)) === full,
    "文件过大、非普通文件或存在链接，请缩小改动范围。",
  );
  const bytes = await NodeFSP.readFile(full);
  const text = bytes.toString("utf8");
  verify(!text.includes("\0") && Buffer.from(text).equals(bytes), "仅支持 UTF-8 文本文件。");
  return text;
}
export type Contents = Record<string, string | null>;
export async function inspect(root: string, files: readonly string[]) {
  validatePaths(files);
  verify(
    NodePath.isAbsolute(root) && (await NodeFSP.realpath(root)) === root,
    "项目路径已变动，请重新核对工作树。",
  );
  const contents: Contents = Object.create(null);
  for (const file of files) contents[file] = await fileText(root, file);
  return contents;
}
export const readMaterials = (root: string, files: readonly string[]) =>
  local(() => inspect(root, files));
export async function gitAt(cwd: string, args: string[], input?: string) {
  const child = run(
    "git",
    [
      "--no-optional-locks",
      "-c",
      "core.fsmonitor=false",
      "-c",
      "core.hooksPath=/dev/null",
      "-C",
      cwd,
      ...args,
    ],
    {
      maxBuffer: 64 * 1024 * 1024,
      timeout: 30000,
      encoding: "utf8",
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        LANG: "C",
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_CONFIG_GLOBAL: "/dev/null",
        GIT_TERMINAL_PROMPT: "0",
        GIT_NO_LAZY_FETCH: "1",
      },
    },
  );
  child.child.stdin?.on("error", () => {}).end(input);
  return (await child).stdout;
}
