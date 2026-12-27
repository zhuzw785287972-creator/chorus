// oxlint-disable effecttsgo/node-builtin-import -- Run only the approved entry points in a disposable macOS sandbox.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeChildProcess from "node:child_process";
import type { Capture, PlanDraft } from "@t3tools/contracts/collaboration";
import { fingerprint, inspect, verify, type Contents } from "./files.ts";
import { writeFiles } from "./trees.ts";

type Result = Capture["checks"][number];
const policy = `(version 1)
(deny default)
(import "dyld-support.sb")
(allow process-info* sysctl-read)
(allow signal (target self))
(allow file-read-metadata)
(allow file-read* file-map-executable (subpath "/usr/lib") (subpath "/Library/Developer/CommandLineTools/Library/Frameworks/Python3.framework") (subpath "/System") (subpath "/Library/Apple") (literal "/dev/null") (literal "/dev/random") (literal "/dev/urandom") (subpath "/private/var/db/timezone") (literal "/private/etc/localtime") (literal (param "EXECUTABLE")) (subpath (param "WORK")))
(allow file-write* (subpath (param "WORK")) (literal "/dev/null"))
(allow process-exec (literal (param "EXECUTABLE")))`;

export function validateChecks(plan: Pick<PlanDraft, "files" | "checks" | "inputs">) {
  const seen = new Set<string>();
  for (const argv of plan.checks ?? []) {
    const [program, entry] = argv;
    verify(!seen.has(argv.join(" ")), "请移除重复的验收命令。");
    seen.add(argv.join(" "));
    verify(
      argv.length === 2 &&
        entry &&
        !entry.startsWith("-") &&
        (plan.inputs?.includes(entry) || plan.files.includes(entry)) &&
        ((program === "node" && /\.[cm]?js$/.test(entry)) ||
          (program === "python3" && entry.endsWith(".py"))),
      "验收仅支持 node 或 python3 加一个已列明的脚本路径。请在只读材料中列出测试文件和依赖。",
    );
  }
}

const runCheck = async (argv: readonly string[], cwd: string): Promise<Result> => {
  const node = argv[0] === "node";
  // 桌面端使用随包的独立 Node，避免加载 Electron、读取应用目录或混入宿主日志。
  const nodePath = process.versions.electron
    ? NodePath.resolve(NodePath.dirname(process.execPath), "..", "Helpers", "node")
    : process.execPath;
  const exe = await NodeFSP.realpath(
    node
      ? nodePath
      : "/Library/Developer/CommandLineTools/Library/Frameworks/Python3.framework/Versions/Current/Resources/Python.app/Contents/MacOS/Python",
  );
  const flags = node
    ? ["--permission", "--allow-fs-read=" + cwd, "--allow-fs-write=" + cwd]
    : ["-I", "-B"];
  return new Promise((resolve) => {
    NodeChildProcess.execFile(
      "/usr/bin/sandbox-exec",
      ["-D", "WORK=" + cwd, "-D", "EXECUTABLE=" + exe, "-p", policy, exe, ...flags, "./" + argv[1]],
      {
        cwd,
        encoding: "utf8",
        timeout: 60000,
        maxBuffer: 256 * 1024,
        killSignal: "SIGKILL",
        env: {
          PATH: "/usr/bin:/bin",
          HOME: cwd,
          TMPDIR: cwd,
          LANG: "C",
        },
      },
      (err, stdout, stderr) => {
        const output = [
          stdout.trim(),
          stderr.trim(),
          err?.killed
            ? "进程超时或被中断。"
            : err && typeof err.code !== "number"
              ? "无法运行隔离验收。"
              : "",
        ]
          .filter(Boolean)
          .join("\n");
        resolve({
          argv,
          exit: err ? (typeof err.code === "number" ? err.code : null) : 0,
          output: output.replaceAll(cwd, ".").slice(0, 6000),
        });
      },
    );
  });
};

export async function verifyCopy(
  location: string,
  contents: Contents,
  commands: readonly (readonly string[])[],
) {
  const results: Result[] = [];
  for (const argv of commands) {
    const copy = await NodeFSP.mkdtemp(NodePath.join(NodePath.dirname(location), ".check-"));
    try {
      await writeFiles(copy, contents);
      verify(!!argv[1] && typeof contents[argv[1]] === "string", "未提供获准的验收脚本。");
      const result = await runCheck(argv, copy);
      const same =
        fingerprint(await inspect(copy, Object.keys(contents))) === fingerprint(contents);
      results.push(
        same
          ? result
          : {
              ...result,
              exit: null,
              output: result.output + "\n测试改动了被验收的文件，结果不可采信。",
            },
      );
    } catch {
      results.push({ argv, exit: null, output: "无法在隔离副本中执行或核对测试，本项未通过。" });
    } finally {
      await NodeFSP.rm(copy, { recursive: true, force: true });
    }
  }
  return results;
}
export const formatChecks = (checks: Capture["checks"]) =>
  checks
    .map(
      (c) =>
        "验收 " +
        c.argv.join(" ") +
        " · " +
        (c.exit === null ? "无有效退出码" : "退出码 " + c.exit) +
        "\n" +
        c.output,
    )
    .join("\n");
