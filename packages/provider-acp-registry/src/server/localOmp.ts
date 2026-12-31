// oxlint-disable effecttsgo/node-builtin-import -- Host-only macOS launch policy for a locally installed command.
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import { fromYaml } from "@t3tools/shared/schemaYaml";
import { satisfiesSemverRange } from "@t3tools/shared/semver";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const sandbox = "/usr/bin/sandbox-exec";
const run = NodeUtil.promisify(NodeChildProcess.execFile);
const cliSuffix = "/node_modules/@oh-my-pi/pi-coding-agent/dist/cli.js";

export interface LocalOmp {
  readonly cli: string;
  readonly stamp: string;
  readonly bun: string;
  readonly config: string;
  readonly models: ReadonlySet<string>;
  readonly ports: readonly number[];
}

const decodeModels = Schema.decodeUnknownOption(
  fromYaml(
    Schema.Struct({
      providers: Schema.Record(
        Schema.String,
        Schema.Struct({
          baseUrl: Schema.String,
          models: Schema.Array(
            Schema.Struct({
              id: Schema.String,
              baseUrl: Schema.optionalKey(Schema.String),
            }),
          ),
          discovery: Schema.optionalKey(Schema.Never),
          modelOverrides: Schema.optionalKey(Schema.Never),
        }),
      ),
    }),
  ),
);

export function localOmpModels(source: string) {
  const config = decodeModels(source);
  if (Option.isNone(config)) return;
  const models = new Set<string>();
  const ports = new Set<number>();
  for (const [provider, entry] of Object.entries(config.value.providers)) {
    if (!/^[\w.-]+$/.test(provider)) return;
    // OMP 会读取整份配置，任意外部端点都必须拒绝。
    const endpoints = new Set([
      entry.baseUrl,
      ...entry.models.map((m) => m.baseUrl ?? entry.baseUrl),
    ]);
    for (const endpoint of endpoints) {
      const url = URL.parse(endpoint);
      if (
        !url?.port ||
        url.port === "0" ||
        !["localhost", "127.0.0.1"].includes(url.hostname) ||
        !["http:", "https:"].includes(url.protocol) ||
        url.username ||
        url.password
      )
        return;
      ports.add(Number(url.port));
    }
    for (const model of entry.models) {
      if (!/^[a-z0-9][a-z0-9_./:+-]{0,160}$/i.test(model.id)) return;
      models.add(provider + "/" + model.id);
    }
  }
  return models.size ? { models, ports: [...ports] } : undefined;
}

async function findBun(home: string, env: NodeJS.ProcessEnv) {
  const nvm = NodePath.join(home, ".nvm/versions/node");
  const versions = await NodeFSP.readdir(nvm).catch(() => []);
  const dirs = new Set([
    ...(env.PATH ?? "").split(NodePath.delimiter),
    NodePath.join(home, ".bun/bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    ...versions.filter((s) => /^v[\d.]+$/.test(s)).map((v) => NodePath.join(nvm, v, "bin")),
  ]);
  for (const dir of dirs) {
    if (!NodePath.isAbsolute(dir)) continue;
    const bun = await NodeFSP.realpath(NodePath.join(dir, "bun")).catch(() => undefined);
    if (
      !bun ||
      !(
        bun === NodePath.join(home, ".bun/bin/bun") ||
        /^v[\d.]+\/lib\/node_modules\/bun\/bin\/bun(?:\.exe)?$/.test(NodePath.relative(nvm, bun)) ||
        /^\/(?:opt\/homebrew|usr\/local)\/(?:Cellar\/bun\/[^/]+\/)?bin\/bun$/.test(bun)
      )
    )
      continue;
    const version = await run(bun, ["--version"], {
      cwd: "/",
      env: {},
      timeout: 2000,
      maxBuffer: 1024,
    }).then(
      ({ stdout }) => stdout.trim(),
      () => "",
    );
    if (satisfiesSemverRange(version, ">=1.4.4")) return bun;
  }
}

export async function detectLocalOmp(
  commandPath: string,
  home: string,
  env: NodeJS.ProcessEnv,
): Promise<LocalOmp | undefined> {
  if (!NodePath.isAbsolute(home) || !NodePath.isAbsolute(commandPath)) return;
  try {
    const cli = await NodeFSP.realpath(commandPath);
    if (!cli.endsWith(cliSuffix)) return;
    const root = cli.slice(0, -cliSuffix.length);
    if (
      ![NodePath.join(home, ".bun/install/global"), "/opt/homebrew/lib", "/usr/local/lib"].includes(
        root,
      ) &&
      !/^v[\d.]+\/lib$/.test(NodePath.relative(NodePath.join(home, ".nvm/versions/node"), root))
    )
      return;
    await NodeFSP.access(sandbox, NodeFSP.constants.X_OK);
    await NodeFSP.access(cli, NodeFSP.constants.X_OK);
    const config = NodePath.join(home, ".omp/agent/models.yml");
    const stat = await NodeFSP.lstat(config);
    if (!stat.isFile() || stat.size > 2_097_152 || (await NodeFSP.realpath(config)) !== config)
      return;
    const catalog = localOmpModels(await NodeFSP.readFile(config, "utf8"));
    if (!catalog) return;
    const bun = await findBun(home, env);
    if (!bun) return;
    const [program, runtime] = await Promise.all([NodeFSP.stat(cli), NodeFSP.stat(bun)]);
    const stamp = [program, runtime, stat]
      .map((file) => [file.ino, file.mtimeMs].join(":"))
      .join("-");
    return { cli, bun, config, stamp, ...catalog };
  } catch {
    // YAML 错误可能包含原文，不向客户端或日志回传。
    return;
  }
}

const policy = `(version 1)
(deny default)
(import "dyld-support.sb")
(allow sysctl-read)
(allow signal (target self))
(allow file-read-metadata)
(allow file-read* file-map-executable
  (subpath "/usr/lib") (subpath "/usr/share/icu") (subpath "/usr/share/locale")
  (subpath "/private/var/db/icu") (subpath "/System") (subpath "/Library/Apple")
  (literal "/dev/null") (literal "/dev/random") (literal "/dev/urandom")
  (subpath "/private/var/db/timezone") (literal "/private/etc/localtime")
  (literal (param "BUN")) (literal (param "CONFIG")) (subpath (param "WORK"))
  (subpath (param "OMP")) (subpath (param "PUPPETEER"))
  (literal (param "P1")) (literal (param "P2")) (literal (param "P3")) (literal (param "P4"))
  (literal (param "PACKAGE")))
(allow file-write* (subpath (param "WORK")) (literal "/dev/null"))
(allow process-exec (literal (param "BUN")))`;

export async function prepareLocalOmp(install: LocalOmp, work: string, readerPort?: number) {
  const { cli, bun, config, ports } = install;
  const root = await NodeFSP.realpath(work);
  const home = NodePath.join(root, "home");
  const agent = NodePath.join(home, ".omp/agent");
  const cwd = NodePath.join(root, "empty");
  const tmp = NodePath.join(root, "tmp");
  await NodeFSP.mkdir(home, { mode: 0o700 });
  await NodeFSP.mkdir(agent, { recursive: true, mode: 0o700 });
  await NodeFSP.mkdir(cwd, { mode: 0o700 });
  await NodeFSP.mkdir(tmp, { mode: 0o700 });
  await NodeFSP.symlink(config, NodePath.join(agent, "models.yml"));
  const overlay = NodePath.join(root, "conf.yml");
  await NodeFSP.writeFile(
    overlay,
    `dev: { autoqa: false }
memory: { backend: "off" }
autolearn: { enabled: false }
externalThinking: false
`,
    { flag: "wx", mode: 0o600 },
  );
  const modules = NodePath.resolve(cli, "../../../..");
  const params = {
    WORK: root,
    BUN: bun,
    CONFIG: config,
    OMP: NodePath.join(modules, "@oh-my-pi"),
    PUPPETEER: NodePath.join(modules, "puppeteer-core"),
    P1: modules,
    P2: NodePath.resolve(modules, ".."),
    P3: NodePath.resolve(modules, "../.."),
    P4: NodePath.resolve(modules, "../../.."),
    PACKAGE: NodePath.resolve(modules, "../package.json"),
  };
  if (
    readerPort !== undefined &&
    (!Number.isInteger(readerPort) || readerPort < 1 || readerPort > 65535)
  )
    throw new Error("无效的只读工具端口。");
  const network = (readerPort === undefined ? ports : [...ports, readerPort])
    .map((port) => '(allow network-outbound (remote tcp "localhost:' + port + '"))')
    .join("\n");
  return {
    command: sandbox,
    args: [
      ...Object.entries(params).flatMap(([key, value]) => ["-D", key + "=" + value]),
      "-p",
      policy + "\n" + network,
      bun,
      cli,
      "acp",
      "--config",
      overlay,
      "--thinking",
      "off",
      "--no-tools",
      "--no-extensions",
      "--no-skills",
      "--no-rules",
      "--no-lsp",
      "--no-context-files",
      "--no-title",
      "--offline",
      "--approval-mode",
      // 内置工具保持关闭。仅在注入只读工具时允许免询问的读取，写操作仍须审批。
      readerPort === undefined ? "always-ask" : "write",
    ],
    env: {
      HOME: home,
      TMPDIR: tmp + "/",
      PI_CODING_AGENT_DIR: agent,
      PATH: "/usr/bin:/bin",
      LANG: "en_US.UTF-8",
      NO_COLOR: "1",
    },
    cwd,
  };
}
