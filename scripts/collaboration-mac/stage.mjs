// 从已按锁文件安装的依赖中收集原生模块，不复制工作区配置或用户会话。
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { selectCliRuntimeExternalDependencies } from "../lib/cli-external-packages.ts";
import { selectDesktopRuntimeExternalDependencies } from "../lib/desktop-external-packages.ts";

const [target, build = "dist-check", version = "0.1.18"] = process.argv.slice(2);
const repo = NodePath.resolve(import.meta.dirname, "../..");
if (!target || !NodePath.isAbsolute(target) || NodeFS.existsSync(target))
  throw Error("需要新的绝对输出路径");
const read = (p) => JSON.parse(NodeFS.readFileSync(NodePath.join(p, "package.json"), "utf8"));
const app = NodePath.join(target, "Contents/Resources/app");
const dest = NodePath.join(app, "node_modules");
const root = NodePath.join(repo, "node_modules/.pnpm");
const installed = new Map();
function lookup(name, base) {
  let dir = base;
  while (dir.startsWith(repo + NodePath.sep) || dir === repo) {
    const candidate = NodePath.join(dir, "node_modules", name);
    if (NodeFS.existsSync(NodePath.join(candidate, "package.json")))
      return NodeFS.realpathSync(candidate);
    dir = NodePath.dirname(dir);
  }
}
function include(name, owner, under = dest, optional = false) {
  const src = lookup(name, owner);
  if (!src && optional) return;
  if (!src || !src.startsWith(root + NodePath.sep)) throw Error("找不到锁定依赖 " + name);
  const shared = NodePath.join(dest, name);
  const location =
    !installed.has(shared) || installed.get(shared) === src ? shared : NodePath.join(under, name);
  if (installed.get(location) === src) return;
  if (installed.has(location)) throw Error("冲突 " + location);
  installed.set(location, src);
  NodeFS.cpSync(src, location, {
    recursive: true,
    filter: (entry) => {
      const rel = NodePath.relative(src, entry);
      if (NodePath.basename(entry) === "node_modules" || rel.endsWith(".map")) return false;
      if (name === "node-pty" && /^prebuilds\/(?!darwin-arm64)/.test(rel)) return false;
      if (name === "onnxruntime-node" && /^bin\/napi-v\d+\/(?!darwin(?:\/arm64|$))/.test(rel))
        return false;
      return true;
    },
  });
  const pkg = read(src);
  for (const dep of Object.keys({ ...pkg.dependencies, ...pkg.optionalDependencies })) {
    include(dep, src, NodePath.join(location, "node_modules"), !!pkg.optionalDependencies?.[dep]);
  }
}
function copyBuild(input, output) {
  NodeFS.cpSync(input, output, {
    recursive: true,
    filter: (src) => !src.endsWith(".map") && !src.endsWith(".tsbuildinfo"),
  });
}
NodeFS.mkdirSync(dest, { recursive: true });
for (const [dir, select] of [
  ["server", selectCliRuntimeExternalDependencies],
  ["desktop", selectDesktopRuntimeExternalDependencies],
]) {
  const project = NodePath.join(repo, "apps", dir);
  for (const name of Object.keys(select(read(project).dependencies))) include(name, project);
  copyBuild(
    NodePath.join(project, dir === "server" ? build : "dist-electron"),
    NodePath.join(app, "apps", dir, dir === "server" ? "dist" : "dist-electron"),
  );
}
NodeFS.copyFileSync(NodePath.join(repo, "LICENSE"), NodePath.join(app, "LICENSE-T3-Code"));
NodeFS.copyFileSync(
  NodePath.join(import.meta.dirname, "launch.cjs"),
  NodePath.join(app, "launch.cjs"),
);
NodeFS.writeFileSync(
  NodePath.join(app, "package.json"),
  JSON.stringify(
    {
      name: "chorus",
      dataDirectoryName: process.env.RD_DATA_NAME,
      productName: process.env.RD_NAME,
      appId: process.env.RD_ID,
      version,
      main: "launch.cjs",
      private: true,
      type: "module",
    },
    null,
    2,
  ),
);
console.log("原生依赖", installed.size);
