// oxlint-disable effecttsgo/node-builtin-import -- Run only the approved entry points in a disposable macOS sandbox.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeChildProcess from "node:child_process";
import { CollaborationError, type Capture, type PlanDraft } from "@t3tools/contracts/collaboration";
import * as Schema from "effect/Schema";
import { signalProcessGroup } from "@t3tools/provider-core/server/processGroup";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { SpawnExecutableResolution } from "@t3tools/shared/shell";
import { fingerprint, inspect, validatePaths, verify, type Contents } from "./files.ts";
import { writeFiles } from "./trees.ts";

const isFailure = Schema.is(CollaborationError);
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

function manifest(argv: readonly string[], files: readonly string[]) {
  const [program, entry] = argv;
  verify(
    argv.length === 2 && entry && !entry.startsWith("-"),
    "验收命令只接受固定的两个参数，不能附加选项。",
  );
  if (entry === "test") {
    if (program === "mvn") return "pom.xml";
    if (program === "pnpm") return "package.json";
    if (program === "gradle")
      return files.includes("build.gradle.kts") ? "build.gradle.kts" : "build.gradle";
  }
  verify(
    (program === "node" && /\.[cm]?js$/.test(entry)) ||
      (program === "python3" && entry.endsWith(".py")),
    "仅支持 node 或 python3 加已列明的脚本，以及 mvn test、gradle test、pnpm test。",
  );
  return entry;
}

export function validateChecks(plan: Pick<PlanDraft, "files" | "checks" | "inputs">) {
  const seen = new Set<string>();
  const files = [...plan.files, ...(plan.inputs ?? [])];
  for (const argv of plan.checks ?? []) {
    verify(!seen.has(argv.join(" ")), "请移除重复的验收命令。");
    seen.add(argv.join(" "));
    const entry = manifest(argv, files);
    verify(files.includes(entry), "请在方案中列出验收入口 " + entry + " 和所需依赖。");
  }
}

// 不把 package.json 交给 shell，只展开唯一、明确获准的 Node 脚本。
function nodeTest(contents: Contents) {
  let pkg;
  try {
    pkg = JSON.parse(contents["package.json"]!);
  } catch {
    throw new CollaborationError({ message: "package.json 不是有效的 JSON。" });
  }
  verify(
    !Object.keys(contents).some((f) =>
      /^(?:\.npmrc|\.pnpmfile\..*|pnpm-workspace\.ya?ml|\.pnpmrc)$/i.test(f),
    ),
    "pnpm 隔离测试不读取额外的包管理器配置，请只列出 package.json、脚本和所需源码。",
  );
  const scripts = pkg?.scripts;
  verify(
    scripts &&
      typeof scripts === "object" &&
      typeof scripts.test === "string" &&
      !("pretest" in scripts) &&
      !("posttest" in scripts),
    "pnpm test 需要独立的 test 脚本，不能有 pretest 或 posttest 钩子。",
  );
  const match = /^node (?:\.\/)?([\p{L}\p{N}_][\p{L}\p{N}._/-]*\.[cm]?js)$/u.exec(scripts.test);
  verify(match?.[1], "pnpm test 仅支持 node 文件.js 单脚本，不允许参数、其他命令或 shell 语法。");
  const file = match[1];
  validatePaths([file]);
  verify(
    Object.hasOwn(contents, file) && typeof contents[file] === "string",
    "请把测试入口 " + file + " 加入获准的文件范围。",
  );
  return file;
}

type Launch = {
  exe: string;
  args: string[];
  note?: string;
  java?: Record<string, string>;
  node?: string;
};

const executable = (name: string) =>
  SpawnExecutableResolution.defaultValue()(name, "darwin", {
    PATH: process.env.PATH?.split(NodePath.delimiter)
      .filter((p) => NodePath.isAbsolute(p))
      .join(NodePath.delimiter),
  });

// 脚本包装器和 Corepack 可能加载宿主配置或下载工具。仅复用本机原生 pnpm。
async function nativePnpm() {
  const bin = await executable("pnpm");
  if (!bin) return;
  const file = await NodeFSP.open(bin, "r").catch(() => null);
  if (!file) return;
  try {
    const magic = Buffer.alloc(4);
    await file.read(magic);
    if (["cffaedfe", "cafebabe", "cafebabf"].includes(magic.toString("hex")))
      return await NodeFSP.realpath(bin);
  } finally {
    await file.close();
  }
}

// 在标准安装目录中只接受唯一的完整发行包，不调用项目自带 wrapper。
async function cachedGradle() {
  const base = NodePath.join(
    HostProcess.HomeDirectory.defaultValue(),
    ".gradle",
    "wrapper",
    "dists",
  );
  let selected: string | undefined;
  for await (const marker of NodeFSP.glob("gradle-*/*/gradle-*.zip.ok", { cwd: base })) {
    const [folder, hash, flag] = marker.split(NodePath.sep);
    const version = folder?.match(/^(gradle-\d+(?:\.\d+)+)-(?:all|bin)$/)?.[1];
    if (!folder || !hash || !version || flag !== folder + ".zip.ok") continue;
    const candidate = NodePath.join(base, folder, hash, version);
    const jar = NodePath.join(
      candidate,
      "lib",
      "gradle-launcher-" + version.slice("gradle-".length) + ".jar",
    );
    if ((await NodeFSP.realpath(jar).catch(() => null)) !== jar) continue;
    if (!(await executable(NodePath.join(candidate, "bin", "gradle")))) continue;
    verify(!selected, "检测到多个 Gradle 发行包，请设置 GRADLE_HOME 指定验收版本。");
    selected = candidate;
  }
  return selected;
}
async function installedHome(program: "java" | "gradle" | "mvn") {
  const home =
    program === "java"
      ? process.env.JAVA_HOME
      : program === "gradle"
        ? process.env.GRADLE_HOME
        : (process.env.MAVEN_HOME ?? process.env.M2_HOME);
  const bin = await executable(
    home && NodePath.isAbsolute(home) ? NodePath.join(home, "bin", program) : program,
  );
  if (bin && bin !== "/usr/bin/java")
    return NodePath.dirname(NodePath.dirname(await NodeFSP.realpath(bin)));
  if (program === "gradle" && !home) {
    const cached = await cachedGradle();
    if (cached) return cached;
  }
  // /usr/bin/java 是 macOS 的图形安装提示器，直接选择本机已安装的 JDK。
  if (program === "java" && !home) {
    const root = "/Library/Java/JavaVirtualMachines";
    for (const dir of (await NodeFSP.readdir(root).catch(() => [])).sort().reverse()) {
      if (!dir.endsWith(".jdk")) continue;
      const candidate = NodePath.join(root, dir, "Contents", "Home");
      if (
        await NodeFSP.access(NodePath.join(candidate, "bin", "java"), NodeFSP.constants.X_OK).then(
          () => true,
          () => false,
        )
      )
        return NodeFSP.realpath(candidate);
    }
  }
  throw new CollaborationError({
    message:
      program === "java"
        ? "未找到本机 JDK，请检查 JAVA_HOME。"
        : program === "mvn"
          ? "未找到 Maven，请检查 MAVEN_HOME 或 PATH。"
          : "未找到 Gradle，请配置 GRADLE_HOME 或 PATH。隔离验收不执行项目包装脚本。",
  });
}

async function javaLaunch(program: "gradle" | "mvn", cwd: string, home: string): Promise<Launch> {
  const tool = await installedHome(program);
  const jdk = await installedHome("java");
  const exe = NodePath.join(jdk, "bin", "java");
  const maven = program === "mvn";
  const libs = NodePath.join(tool, "lib");
  const base = maven ? NodePath.join(tool, "boot") : libs;
  const prefix = maven ? "plexus-classworlds-" : "gradle-launcher-";
  const jar = (await NodeFSP.readdir(base).catch(() => [])).filter(
    (n) => n.startsWith(prefix) && n.endsWith(".jar"),
  );
  verify(jar.length === 1, "未找到唯一的 " + prefix + " 启动器，请检查本机工具安装。");
  const boot = NodePath.join(base, jar[0]!);
  const java = {
    JLIB: NodePath.join(jdk, "lib"),
    JRE: NodePath.join(jdk, "jre", "lib"),
    JCONF: NodePath.join(jdk, "conf"),
    TOOLLIB: libs,
    BOOT: boot,
  };
  const args = [
    "-Xmx256m",
    "-XX:-UsePerfData",
    "-Duser.home=" + home,
    "-Djava.io.tmpdir=" + home,
    "-Dfile.encoding=UTF-8",
    "-Djava.awt.headless=true",
    "-classpath",
    boot,
  ];
  if (maven) {
    // 只加载 Maven 发行包的核心类，不读取本机 settings、扩展和依赖仓库。
    const conf = NodePath.join(home, "m2.conf");
    const settings = NodePath.join(home, "settings.xml");
    await NodeFSP.writeFile(
      conf,
      "main is org.apache.maven.cli.MavenCli from plexus.core\n[plexus.core]\nload ${maven.home}/lib/*.jar\n",
    );
    await NodeFSP.writeFile(settings, "<settings><offline>true</offline></settings>");
    args.push(
      "-Dmaven.home=" + tool,
      "-Dclassworlds.conf=" + conf,
      "-Dmaven.multiModuleProjectDirectory=" + cwd,
      "-Dmaven.repo.local=" + NodePath.join(home, "repository"),
      "org.codehaus.plexus.classworlds.launcher.Launcher",
      "-o",
      "-B",
      "-s",
      settings,
      "-gs",
      settings,
      "test",
    );
  } else {
    args.push(
      "-Dgradle.user.home=" + NodePath.join(home, "gradle"),
      "-Dorg.gradle.jvmargs=",
      "-Dorg.gradle.native=false",
      "org.gradle.launcher.GradleMain",
      "--no-daemon",
      "--offline",
      "--max-workers=1",
      "--console=plain",
      "test",
    );
  }
  return { exe, args, java };
}

async function launch(
  argv: readonly string[],
  cwd: string,
  home: string,
  contents: Contents,
): Promise<Launch> {
  const [program] = argv;
  const entry = manifest(argv, Object.keys(contents));
  verify(typeof contents[entry] === "string", "未提供获准的验收文件 " + entry + "。");
  if (program === "mvn" || program === "gradle") return javaLaunch(program, cwd, home);
  if (program === "python3") {
    const exe = await NodeFSP.realpath(
      "/Library/Developer/CommandLineTools/Library/Frameworks/Python3.framework/Versions/Current/Resources/Python.app/Contents/MacOS/Python",
    ).catch(() => null);
    verify(exe, "未找到开发工具中的 Python 3。");
    return { exe, args: ["-I", "-B", "./" + entry] };
  }
  const script = program === "pnpm" ? nodeTest(contents) : entry;
  const nodePath = process.versions.electron
    ? NodePath.resolve(NodePath.dirname(process.execPath), "..", "Helpers", "node")
    : process.execPath;
  const exe = await NodeFSP.realpath(nodePath).catch(() => null);
  verify(exe, "未找到独立 Node 运行时。");
  if (program === "pnpm") {
    const pnpm = await nativePnpm();
    if (pnpm)
      return {
        exe: pnpm,
        args: [
          "--config.shell-emulator=true",
          "--config.manage-package-manager-versions=false",
          "--config.offline=true",
          "test",
        ],
        node: exe,
        note: "原生 pnpm test · node " + script,
      };
  }
  return {
    exe,
    args: ["--permission", "--allow-fs-read=" + cwd, "--allow-fs-write=" + cwd, "./" + script],
    ...(program === "pnpm"
      ? {
          note:
            "未找到原生 pnpm。pnpm test 已解析为 node " +
            script +
            "，在隔离副本直接运行该脚本，未启动 pnpm。",
        }
      : {}),
  };
}

const runCheck = async (
  argv: readonly string[],
  cwd: string,
  contents: Contents,
): Promise<Result> => {
  const home = await NodeFSP.mkdtemp(NodePath.join(cwd, ".runtime-"));
  const { exe, args, note, java, node } = await launch(argv, cwd, home, contents);
  const params: Record<string, string> = { WORK: cwd, EXECUTABLE: exe, ...java };
  let rules = policy;
  const env: NodeJS.ProcessEnv = { PATH: "/usr/bin:/bin", HOME: home, TMPDIR: home, LANG: "C" };
  if (node) {
    // pnpm 的内置执行器只能派生本机 Node，禁用系统 shell 和脚本继续派生进程。
    params.NODE = node;
    rules +=
      '\n(allow process-fork) (allow file-read* file-map-executable (literal (param "NODE"))) (allow process-exec (literal (param "NODE")))';
    env.PATH = NodePath.dirname(node);
    env.CI = "true";
    env.NODE_OPTIONS = ["--permission", "--allow-fs-read=" + cwd, "--allow-fs-write=" + cwd]
      .map((s) => JSON.stringify(s))
      .join(" ");
  }
  if (java)
    rules +=
      '\n(allow file-read* file-map-executable (subpath (param "JLIB")) (subpath (param "JCONF")) (subpath (param "JRE")) (subpath (param "TOOLLIB")) (literal (param "BOOT")))';
  // Gradle 的文件锁必须保留 UDP 端口。仍禁止发包、收包、TCP 监听和外连。
  if (argv[0] === "gradle") rules += '\n(allow network-bind (local udp "localhost:*"))';
  // 测试可生成自己的临时文件，不得覆盖或删除已批准的文件。
  for (const [index, name] of Object.keys(contents).entries()) {
    const key = "SOURCE" + index;
    params[key] = NodePath.join(cwd, name);
    rules += '\n(deny file-write* (literal (param "' + key + '")))';
  }
  const definitions = Object.entries(params).flatMap(([key, value]) => ["-D", key + "=" + value]);
  return new Promise((resolve) => {
    const child = NodeChildProcess.spawn(
      "/usr/bin/sandbox-exec",
      [...definitions, "-p", rules, exe, ...args],
      {
        cwd,
        env,
        detached: true,
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    const logs: Buffer[] = [];
    let size = 0;
    let reason = "";
    const cancel = (message: string) => {
      if (reason) return;
      reason = message;
      if (child.pid) {
        try {
          signalProcessGroup(child.pid, "SIGKILL");
        } catch {
          child.kill("SIGKILL");
        }
      }
    };
    const timeout = AbortSignal.timeout(60000);
    const stop = () => cancel("验收超时，已终止本轮进程。");
    timeout.addEventListener("abort", stop, { once: true });
    const append = (chunk: Buffer) => {
      size += chunk.length;
      if (size > 256 * 1024) cancel("验收输出超过 256 KiB，进程已中止。");
      else logs.push(chunk);
    };
    child.stdout.on("data", append);
    child.stderr.on("data", append);
    child.once("error", () => cancel("无法启动 macOS 隔离验收，请检查 sandbox-exec 和工具安装。"));
    child.once("close", (code) => {
      timeout.removeEventListener("abort", stop);
      const log = Buffer.concat(logs).toString("utf8").trim();
      let diagnostic = "";
      if (code !== 0 && /\bBindException\b/.test(log) && argv[0] === "gradle")
        diagnostic = "Gradle 绑定端口失败，隔离验收只允许文件锁保留本地 UDP 端口。";
      else if (
        code !== 0 &&
        /offline mode|not been downloaded|could not resolve|cannot find module|ERR_MODULE_NOT_FOUND|ModuleNotFoundError/i.test(
          log,
        )
      )
        diagnostic = "隔离副本缺少依赖，未使用外网或本机缓存。";
      else if (
        code !== 0 &&
        /UnsupportedClassVersionError|Unsupported class file major version|Could not determine java version/i.test(
          log,
        )
      )
        diagnostic = "当前 JDK 与构建工具不兼容，请核对 JAVA_HOME。";
      else if (
        code !== 0 &&
        /Operation not permitted(?! \(Receive failed\))|Permission denied/i.test(log)
      )
        diagnostic = "隔离验收禁止访问宿主配置、其他文件、外网或未授权程序。";
      else if (code === null) diagnostic = "隔离验收被中断。";
      const output = [note, reason || diagnostic, log]
        .filter(Boolean)
        .join("\n")
        .replaceAll(cwd, ".");
      resolve({
        argv,
        exit: reason ? null : code,
        output:
          output.length > 6000 ? output.slice(0, 2998) + "\n…\n" + output.slice(-2998) : output,
      });
    });
  });
};

export async function verifyCopy(
  location: string,
  contents: Contents,
  commands: readonly (readonly string[])[],
) {
  const results: Result[] = [];
  for (const argv of commands) {
    const copy = await NodeFSP.mkdtemp(
      NodePath.join(NodePath.dirname(location), argv[0] === "gradle" ? "chorus-check-" : ".check-"),
    );
    try {
      const files = Object.keys(contents);
      validatePaths(files);
      await writeFiles(copy, contents);
      const result = await runCheck(argv, copy, contents);
      const same = fingerprint(await inspect(copy, files)) === fingerprint(contents);
      results.push(
        same
          ? result
          : {
              ...result,
              exit: null,
              output: "测试改动了被验收的文件，结果不可采信。\n" + result.output,
            },
      );
    } catch (error) {
      results.push({
        argv,
        exit: null,
        output: isFailure(error) ? error.message : "无法在隔离副本中执行或核对测试，本项未通过。",
      });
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
