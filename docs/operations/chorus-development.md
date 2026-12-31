# 本地开发与验证

首次开发先克隆 Chorus 的 `main`。已有工作树时，直接从该工作树的根目录开始。换工作树或重开终端后，重新设置环境。

```sh
git clone https://github.com/zhuzw785287972-creator/chorus.git
cd chorus
```

## 安装依赖

准备 Git、Node.js 和 pnpm。以根目录 [package.json](../../package.json) 的 `engines.node` 和 `packageManager` 为准。当前验证使用 Node `26.15.1`、pnpm `12.26.0` 和仓库锁定的 Vite+ `1.9.0`。先让匹配的 Node 和 pnpm 位于 `PATH` 中。

```sh
git status --short --branch
node -v
pnpm -v
pnpm --filter . --filter 't3...' --filter '@t3tools/web...' \
  --filter '@t3tools/desktop...' --filter '@t3tools/scripts...' install --frozen-lockfile
export PATH="$PWD/node_modules/.bin:$PATH"
vp --version
```

此安装范围包含桌面、Web、服务端、运行脚本及其工作区依赖。`t3` 是服务端的包名。只打包时可以省去 `--filter '@t3tools/scripts...'`，但那样 `vp run dev` 可能找不到 `@effect/platform-node`。遇到这个错误，回到根目录重新执行含 `scripts` 的完整命令。

- 已安装全局 Vite+ 且需要整个仓库时，可用 `vp i --frozen-lockfile`。自动新建的工作树若已有 `.t3/setup-running`，先确认安装是否仍在运行，避免同时写依赖。
- 已有完整依赖缓存时可以加 `--offline`。如果项目原来使用自定义 pnpm store，安装时沿用同一个 `--store-dir`。缺包时允许联网补齐缓存，保留锁文件校验。不要把另一个工作树的 `node_modules` 链进来。
- 桌面包从 pnpm 的 `node_modules/.pnpm` 收集运行依赖。需要 Electron 时运行 `node apps/desktop/scripts/ensure-electron-runtime.mjs`。macOS 编译原生组件需要可用的开发工具链。缺少 Rust 时开发服务会跳过进程资源监控。

## 启动开发环境

**日常联调**用 Web 和本地服务。下面的 `--home-dir` 决定测试数据根目录，`--no-seed` 防止初始化时自动复制已有数据。使用不同的目录可以分别验证首次启动和已有数据升级。

```sh
export PATH="$PWD/node_modules/.bin:$PATH"
export T3CODE_COLLABORATION_DESKTOP=1
unset T3CODE_TEAM_HOME VITE_HTTP_URL VITE_WS_URL
dev_home=$(mktemp -d)
vp run dev --home-dir "$dev_home" --no-seed
```

打开终端输出的完整配对链接。配对后，在同一个浏览器、同一个地址和端口下打开 `/collaboration`。首次只打开首页可能尚未认证。不要分享带凭据的链接。实际端口见 `[dev-runner]`，需要同时开第二个环境时为它设置不同的 `T3CODE_DEV_INSTANCE`，并使用独立的 `dev_home`。结束时在该终端按 Ctrl+C。

**桌面联调**用 Electron 开发模式。先停止上面的服务，或者另选端口和数据目录。只检查参数时在命令末尾加 `--dry-run`。

```sh
export PATH="$PWD/node_modules/.bin:$PATH"
export T3CODE_COLLABORATION_DESKTOP=1
unset T3CODE_TEAM_HOME VITE_HTTP_URL VITE_WS_URL
node apps/desktop/scripts/ensure-electron-runtime.mjs
vp run dev:desktop --home-dir "$(mktemp -d)" --no-seed
```

`--home-dir` 下的 `userdata/statev2.sqlite` 保存开发数据。若要保留这份数据，下次启动时传回同一个目录。开发模式可能仍出现上游默认文案。最终图标、中文初始设置、应用标识和内置服务请用 [Chorus 打包流程](./chorus-macos.md) 生成的应用验证。不要将开发服务指向已安装版的 `userdata` 或 `~/.t3/userdata`。

## 从现象定位代码

| 要改的行为                             | 先看哪里                                                                                                                                                                                              |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 全局对话、项目群聊、消息与右侧工作会话 | [协作路由](../../apps/web/src/routes/_chat.collaboration.tsx) 和 [协作组件](../../apps/web/src/components/collaboration)                                                                              |
| 助理分工、项目路由、回报和交付         | [默认 SOUL](../../apps/server/src/collaboration/supervisor.soul.json)、[协作服务](../../apps/server/src/collaboration/company.ts)、[转交与汇报](../../apps/server/src/collaboration/projectRelays.ts) |
| Agent 检测、可用范围、原生会话复用     | [本机检测](../../apps/server/src/provider/localAgentDiscovery.ts)、[能力契约](../../packages/contracts/src/collaboration.ts)、[原生会话](../../apps/server/src/collaboration/nativeThreads.ts)        |
| 项目图标、界面文案、桌面入口           | [项目配置](../../t3.json)、[构建期文案](../../scripts/lib/chorus-ui.ts)、[桌面启动器](../../scripts/collaboration-mac/launch.cjs)                                                                     |

改动前对照 [AGENTS.md](../../AGENTS.md)。分支、工作树、会话、模型选择和差异视图优先复用原生能力。分工偏好写在 SOUL 中。应用权限、可写文件和验收命令由服务端校验。保留第三方授权页要求的注册名称和旧数据标识。

## 仓库检查

[Chorus CI](../../.github/workflows/ci.yml) 和 [Agent 上下文预算](../../.github/workflows/agent-context-budget.yml) 都使用 GitHub 托管的 Ubuntu 运行器。启用 Actions 后，前者检查推送到 `main` 的改动和面向 `main` 的 PR，后者在 PR 修改上下文预算时与基准分支比较。两项检查只读仓库，不负责打包、签名、部署或发布。

关闭 Actions 时，推送不会触发云端检查。可以在本地执行 `node --test .github/scripts/workflow-credentials.test.cjs` 核对工作流权限，再按下面的步骤验证实际改动。私密漏洞报告和仓库安全告警由 GitHub 单独管理。

原先由上游工作流调用的独立检查仍可手动运行。构建 Web 后，从仓库根目录用 `node apps/web/scripts/verify-eager-chunks.ts` 检查首屏资源，用 `node apps/web/scripts/verify-built-boot.ts` 在 Chromium 中验证启动。检查可信的 CLI 归档时，运行 `node scripts/smoke-cli-archive.ts --archive <归档路径> --expect-version <版本号>`。上游 Nitro 客户端的 iOS 构建指纹脚本保留在 `apps/mobile-nitro/scripts/ios-release-identity.ts`，不参与 Chorus 的 Android 构建。

## 针对性验证

Web 的浏览器用例需要 Playwright 的 Chromium。首次或浏览器版本变化时在根目录运行 `pnpm --filter @t3tools/web exec playwright install chromium --only-shell`。已配置 `PLAYWRIGHT_BROWSERS_PATH` 时，安装和测试要使用同一位置。

从根目录运行协作、迁移和项目移除相关测试。以下命令是示例，其他修改还要覆盖实际受影响的模块。

```sh
(cd apps/server && vp test run src/collaboration/ src/project/ProjectService.deletion.test.ts src/persistence/Migrations.test.ts --maxWorkers=3)
(cd apps/web && vp test run src/components/collaboration/ src/components/settings/ProjectSettingsPanel.logic.test.ts --maxWorkers=2)
```

静态检查可以用 `effect-tsgo vp check` 后跟本次修改的源码路径。准备推送前，在具备完整依赖的开发分支按项目约定运行 `vp run check:changed main`，或指定本次改动前的提交作为基准。只运行针对性测试时不要把结果写成全仓验证通过。

| 场景                     | 需要看到的结果                                                                                 |
| ------------------------ | ---------------------------------------------------------------------------------------------- |
| 全局对话指向一个临时项目 | 全局收到进度、待确认事项和结果，续问能回到指定会话。未开调度时不会自行派工。                   |
| 两个会话使用不同工作树   | 在各自根目录放不同的测试标记，核对每位 Agent 的读取结果、分支以及右侧工作会话。                |
| 方案、验收和交付         | 确认前没有开发写入，确认后只改批准范围。验收结果与交付版本匹配，应用及撤销只作用于选中的文件。 |
| 项目移除与恢复           | 用临时项目验证空会话清理、有内容时的保护、取消与重新添加。                                     |
| 新装与旧数据升级         | 验证一次初始化、助理和会话保留，以及旧数据副本可以恢复。                                       |

macOS 上的验收用例会调用系统的隔离执行器。出现 `sandbox_apply: Operation not permitted` 时，先核对运行测试的终端是否允许启动子沙箱，在有权限的本地终端复测，不要去掉验收隔离。

自动测试与真实模型派工要分开记录。实测时使用专用项目、测试账号或获准的本机工具，明确消耗的模型额度和可读取的文件。测试完关闭临时调度，退出自己启动的进程。

[使用说明](../user/chorus.md) · [打包与升级](./chorus-macos.md) · [同步官方源码](./chorus-upstream.md)
