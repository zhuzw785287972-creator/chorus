// 唯一的桌面入口。独立数据根目录同时传给桌面端和 T3 的本地后端。
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { app } = require("electron");

const { productName, dataDirectoryName, appId } = require("./package.json");
app.setName(productName);
const base = path.join(os.homedir(), "Library", "Application Support", dataDirectoryName);
const root = process.env.RD_COLLAB_TEST_HOME ? path.resolve(process.env.RD_COLLAB_TEST_HOME) : base;
if (root !== base && path.basename(root) !== "isolated-collaboration-test") {
  throw new Error("测试目录名称无效");
}
const data = path.join(root, "userdata");
const browser = path.join(root, "browser");
fs.mkdirSync(browser, { recursive: true, mode: 0o700 });
fs.mkdirSync(data, { recursive: true, mode: 0o700 });
app.setPath("userData", browser);
app.setPath("sessionData", browser);
process.env.T3CODE_HOME = root;
process.env.T3CODE_COLLABORATION_DESKTOP = "1";
process.env.T3CODE_DISABLE_AUTO_UPDATE = "1";
process.env.T3CODE_DESKTOP_APP_USER_MODEL_ID = appId;
process.env.T3CODE_TELEMETRY_DISABLED = "1";
process.env.DO_NOT_TRACK = "1";
delete process.env.VITE_DEV_SERVER_URL;
delete process.env.T3CODE_PORT;
delete process.env.T3CODE_TEAM_HOME;

function seed(name, content) {
  try {
    fs.writeFileSync(path.join(data, name), JSON.stringify(content, null, 2) + "\n", {
      flag: "wx",
      mode: 0o600,
    });
  } catch (e) {
    if (e.code !== "EEXIST") throw e;
  }
}
// 从旧版迁入的数据库可能没有对应的设置文件。只补缺项，不覆盖已有设置。
seed("client-settings.json", { settings: { language: "zh" } });
require("./apps/desktop/dist-electron/boot.cjs");
