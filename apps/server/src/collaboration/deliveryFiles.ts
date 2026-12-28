// oxlint-disable effecttsgo/node-builtin-import -- Exclusive same-directory publication and lstat are required to preserve existing user files.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import { fingerprint, inspect, verify } from "./files.ts";

const changed = "文件在操作期间已变化，未覆盖外部修改。";
export async function fileStamp(file: string) {
  const info = await NodeFSP.lstat(file, { bigint: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (!info) return null;
  verify(
    info.isFile() && info.nlink === 1n && (await NodeFSP.realpath(file)) === file,
    "拒绝通过链接或特殊文件应用交付。",
  );
  const mode = Number(info.mode & 0o7777n);
  verify(mode <= 0o777, "不能修改带特殊权限的文件。");
  return {
    mode,
    stamp: fingerprint([info.dev, info.ino, info.size, info.mtimeNs, mode].map(String)),
  };
}

// 每个原件先移到同一文件系统内的私有目录，发布与恢复都使用排他创建。
// 数据库提交之前保留原件，任何一步失败按相反顺序恢复。
export function fileBatch() {
  const cleanups: ((success: boolean) => Promise<void>)[] = [];
  const replace = async (
    root: string,
    name: string,
    expected: string | null,
    stamp: string | null,
    text: string | null,
  ) => {
    const dest = NodePath.join(root, name);
    const parent = NodePath.dirname(dest);
    verify((await inspect(root, [name]))[name] === expected, changed);
    const info = await fileStamp(dest);
    verify((info?.stamp ?? null) === stamp, changed);
    let dir = root;
    for (const part of name.split("/").slice(0, -1)) {
      dir = NodePath.join(dir, part);
      const folder = dir;
      try {
        await NodeFSP.mkdir(folder, { mode: 0o700 });
        cleanups.push(async (success) => {
          if (!success) await NodeFSP.rmdir(folder);
        });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      }
      verify(
        (await NodeFSP.realpath(folder)) === folder && (await NodeFSP.lstat(folder)).isDirectory(),
        changed,
      );
    }
    const tmp = await NodeFSP.mkdtemp(NodePath.join(parent, ".chorus-"));
    const before = NodePath.join(tmp, "original");
    const after = NodePath.join(tmp, "new");
    let moved = false;
    let created = false;
    let written: string | null = null;
    cleanups.push(async (success) => {
      verify((await NodeFSP.realpath(tmp)) === tmp, changed);
      if (!success) {
        if (created) {
          verify(written && (await fileStamp(dest))?.stamp === written, changed);
          await NodeFSP.unlink(dest);
        }
        if (moved) await NodeFSP.link(before, dest);
      }
      if (moved) await NodeFSP.unlink(before);
      await NodeFSP.rm(after, { force: true });
      await NodeFSP.rmdir(tmp);
    });
    verify((await NodeFSP.realpath(tmp)) === tmp, changed);
    if (text !== null) {
      await NodeFSP.writeFile(after, text, { mode: 0o600, flag: "wx" });
      if (info) await NodeFSP.chmod(after, info.mode);
      written = (await fileStamp(after))!.stamp;
    }
    if (info) {
      await NodeFSP.rename(dest, before);
      moved = true;
      verify(
        (await fileStamp(before))?.stamp === stamp &&
          (await inspect(tmp, ["original"])).original === expected,
        changed,
      );
    }
    if (text !== null) {
      await NodeFSP.link(after, dest);
      created = true;
      await NodeFSP.unlink(after);
    }
    verify(
      (await inspect(root, [name]))[name] === text &&
        ((await fileStamp(dest))?.stamp ?? null) === written,
      changed,
    );
    return written;
  };
  const finish = async (success: boolean) => {
    const errors: unknown[] = [];
    for (const cleanup of cleanups.reverse()) {
      try {
        await cleanup(success);
      } catch (e) {
        errors.push(e);
      }
    }
    return errors;
  };
  return { replace, finish };
}
