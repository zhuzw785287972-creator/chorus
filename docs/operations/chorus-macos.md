# macOS 打包与升级

本页以 Chorus **0.1.31** 为可复现示例，目标是 Apple Silicon 上本地使用的 `Chorus.app` 和 ZIP。仓库根目录的 `dist:desktop:*` 属于上游发布流程。Chorus 用 [package.sh](../../scripts/collaboration-mac/package.sh) 组装应用，打包不会自动安装、改 Git 标签或更新正在运行的版本。

## 先确定使用哪份数据

应用显示名都是 Chorus。实际的应用标识和数据目录由**打包时**的 `RD_BUILD_TAG` 决定。升级已有安装前先读旧包，找不到旧包时跳过这一步。

```sh
installed="$HOME/Applications/Chorus.app"
plutil -extract CFBundleIdentifier raw "$installed/Contents/Info.plist"
plutil -extract dataDirectoryName raw "$installed/Contents/Resources/app/package.json"
```

| 打包时的设置                   | 应用标识                         | `~/Library/Application Support/` 下的目录 |
| ------------------------------ | -------------------------------- | ----------------------------------------- |
| `unset RD_BUILD_TAG`           | `local.yanfa.workspace`          | `研发协作台`                              |
| `export RD_BUILD_TAG=check270` | `local.yanfa.workspace.check270` | `研发协作台验收check270`                  |

`check270` 是本次升级沿用的标识，和应用版本号相互独立。新安装可以不设标签。其他验收标签须为 `check` 加纯数字。升级时沿用原值，切换标签会打开另一份数据。旧目录名是为了兼容已有安装，请勿按显示名手动改目录。

## 准备构建

在 [本地开发与验证](./chorus-development.md) 中安装依赖并检查工具版本。下面各段命令在仓库根目录的同一个终端运行。请使用 macOS 自带的 `ditto`、`sips`、`iconutil`、`plutil` 和 `codesign`。

准备官方的 `node-v26.15.1-darwin-arm64.tar.gz` 原始压缩包，放在下载目录或修改下面的绝对路径。脚本会校验内置 SHA-256、提取 Node 可执行文件和许可证。用已解压的 Node 目录或本机 `node` 路径代替压缩包会失败。Electron 由仓库的 [运行时检查脚本](../../apps/desktop/scripts/ensure-electron-runtime.mjs) 准备，首次缺少缓存时需要联网。

```sh
export NODE_ARCHIVE="$HOME/Downloads/node-v26.15.1-darwin-arm64.tar.gz"
export APP_VERSION=0.1.31
export RD_BUILD_TAG=check270
```

这是复现当前安装的参数。构建新版本时修改 `APP_VERSION`，按上表选择或取消 `RD_BUILD_TAG`。务必把同一个版本传给构建环境和打包脚本的第 4 个参数，省略参数会回落到脚本里的旧版本。

## 从源码生成应用和 ZIP

要启用 T3 Connect，请先在构建目录准备[公开连接配置](./chorus-android.md#启用-t3-connect)。桌面版与手机端应使用同一套配置。

`T3CODE_COLLABORATION_DESKTOP=1` 要在服务端、Web 和 Electron 三次构建**之前**生效。只在启动时设置，无法补回构建阶段遗漏的品牌文案。该命令为每次打包生成一个新目录，输出路径在最后两行。

```sh
(
  set -eu
  export PATH="$PWD/node_modules/.bin:$PATH"
  export T3CODE_COLLABORATION_DESKTOP=1 T3CODE_WEB_SOURCEMAP=false
  : "${APP_VERSION:?请设置本次版本号}" "${NODE_ARCHIVE:?请设置 Node 压缩包的绝对路径}"
  test "$(node -v)" = v26.15.1
  test "$(uname -m)" = arm64
  test -f "$NODE_ARCHIVE"
  node apps/desktop/scripts/ensure-electron-runtime.mjs
  runtime="$PWD/apps/desktop/node_modules/electron/dist"
  test "$(cat "$runtime/version")" = 44.13.3

  mkdir -p release
  run=$(mktemp -d "$PWD/release/chorus-$APP_VERSION.XXXXXX")
  build="build/${run##*/}"
  (cd apps/server && vp pack --out-dir "$build")
  (cd apps/web && vp build --outDir "../server/$build/client")
  (cd apps/desktop && vp pack)
  bash scripts/collaboration-mac/package.sh \
    "$runtime" "$run/bundle" "$build" "$APP_VERSION" "$NODE_ARCHIVE"

  app="$run/bundle/Chorus.app"
  codesign --verify --deep --strict "$app"
  plutil -extract CFBundleShortVersionString raw "$app/Contents/Info.plist"
  plutil -extract CFBundleIdentifier raw "$app/Contents/Info.plist"
  grep -Fq '<title>Chorus</title>' "$app/Contents/Resources/app/apps/server/dist/client/index.html"
  zip="$run/Chorus-$APP_VERSION-arm64.zip"
  ditto -c -k --keepParent "$app" "$zip"
  shasum -a 256 "$zip"
  printf 'App  %s\nZIP  %s\n' "$app" "$zip"
)
```

- `vp pack` 先构建服务端。Web 产物写到同一个构建目录的 `client/`，桌面主进程和预加载脚本写到 `apps/desktop/dist-electron/`。
- 第 3 个参数 `"$build"` 相对 `apps/server/`，第 2 个参数 `"$run/bundle"` 必须是**尚不存在的绝对路径**。[stage.mjs](../../scripts/collaboration-mac/stage.mjs) 从当前工作区的 `node_modules/.pnpm` 收集原生依赖。不要混用其他工作树的依赖。
- 脚本生成本机 ad hoc 签名并验证，未做 Developer ID 签名和公证。ZIP 中只有 `Chorus.app`，不含用户数据。分发或备份时一并记录源码提交、版本、应用标识和 ZIP 校验值。

## 隔离试用

打包命令在子 Shell 里运行。把最后输出的 App 路径复制到下面 `app` 变量中，在单独的终端前台运行。正常退出这个实例后再升级。测试目录的最后一级必须叫 `isolated-collaboration-test`。

```sh
app="/替换成刚才输出的完整路径/Chorus.app"
test_root=$(mktemp -d) &&
RD_COLLAB_TEST_HOME="$test_root/isolated-collaboration-test" "$app/Contents/MacOS/Chorus"
```

检查首次设置、中文界面、蓝色 C、版本和项目会话。要测旧数据兼容性，先退出旧版，再将备份**复制**到隔离目录。复制时保留 `isolated-collaboration-test/userdata/statev2.sqlite` 这一层级。不要用符号链接，也不要在副本中执行指向真实仓库的派工、验收或应用变更。隔离的是 Chorus 数据，外部工具、登录状态和磁盘项目仍可能共享。

## 保留数据升级

1. 先核对新旧包中的 `CFBundleIdentifier` 和 `dataDirectoryName`。确认没有运行中、排队或待确认的操作，正常退出旧版及验收实例。
2. 将旧应用和对应的 Application Support 目录完整备份到独立位置。保留 `userdata/` 下的 `statev2.sqlite`、设置和其他文件，以及 `browser/` 下的桌面状态。保护好备份，避免放进 Git。运行中的 SQLite 可能还有日志，不能只复制正在使用的数据库主文件。
3. 将旧应用移出安装位置，再把验证过的新 `Chorus.app` 放到 `~/Applications/Chorus.app`。不要把两个应用包的内容合并。用 `open "$HOME/Applications/Chorus.app"` 打开指定副本。
4. 在「关于」核对版本，检查助理、项目、历史会话和模型配置。看到首次设置页时先退出，重新核对应用路径、数据目录标识和测试环境变量，保留原数据。
5. 如需回退，先退出并另外保存升级后的数据，再恢复同一次备份的旧应用与旧数据。不要让旧版直接打开已迁移的新库。

[桌面入口](../../scripts/collaboration-mac/launch.cjs) 会设置独立的数据目录、关闭自动更新，并且只在缺少初始设置文件时写入中文默认值。合并源码后需要重新打包和安装，才能在桌面版中看到更新。

[返回开发说明](./chorus-development.md) · [同步上游](./chorus-upstream.md)
