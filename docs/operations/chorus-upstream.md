# 同步 T3 Code 官方源码

Chorus 自己的 `main` 保留产品功能和历史。`upstream/main` 跟踪 [T3 Code 官方仓库](https://github.com/pingdotgg/t3code) 的主分支。今后每次升级都从 **Chorus 的 main** 创建临时分支和工作树，在那里合入固定的上游提交。验收通过后再让 `main` 指向验收过的提交。

0.1.31 对应的本地合并提交为 `8ef4c15efd`，已包含的上游基线为 `cf024c7b21`。下次同步以本次 fetch 得到的提交为准。应用版本、Chorus 的 Git 标签、上游提交和数据目录标识各自独立。

## 一次性检查远端

在 Chorus 主目录打开终端。以下各步骤在同一个终端分段执行，保留变量。任一命令异常就先处理原因。

```sh
repo=$(git rev-parse --show-toplevel)
git -C "$repo" status --short --branch
git -C "$repo" worktree list
git -C "$repo" remote get-url origin
git -C "$repo" remote get-url upstream
git -C "$repo" remote get-url --push upstream
```

主目录应在 `main`，没有未提交文件。新工作树只包含已提交的内容。主目录有修改时先检查 `git diff`、`git diff --cached` 和未跟踪文件，单独备份并确认处理方式。需要带进升级版的改动应先在获准后提交。

现有配置从 `https://github.com/pingdotgg/t3code.git` 读取，推送地址为 `DISABLED`。**仅在缺少 `upstream` 时**运行以下初始化命令。若已配置但地址不同，先确认来源。维护者的 `origin` 指向 `https://github.com/zhuzw785287972-creator/chorus.git`。从个人 Fork 开发时，`origin` 可以指向自己的 Fork。

```sh
git remote add --no-tags -t main upstream https://github.com/pingdotgg/t3code.git
git remote set-url --push upstream DISABLED
```

## 检查本次增量

```sh
git -C "$repo" fetch --no-tags upstream &&
base=$(git -C "$repo" rev-parse refs/heads/main) &&
target=$(git -C "$repo" rev-parse refs/remotes/upstream/main) &&
git -C "$repo" rev-list --left-right --count "$base...$target" &&
git -C "$repo" log --oneline "$base..$target"
```

计数左边是 Chorus 独有提交数，右边是上游尚未合入的提交数。**右边为 0 就结束**。`--no-tags` 可避免引入上游同名版本标签。确认要同步的变更范围后，后续使用记录下来的 `target`，即使别人又执行了 fetch，目标也不会跟着变。

## 在独立工作树合并

```sh
id="t3-$(date +%Y%m%d)-$(git -C "$repo" rev-parse --short "$target")"
branch="upgrade/$id"
wt="${repo}.worktrees/$id"
git -C "$repo" worktree add -b "$branch" "$wt" "$base" &&
git -C "$wt" merge --no-ff --no-commit "$target"
```

新目录位于主仓库旁的 `chorus.worktrees/` 下。如果分支或目录已存在，先用 `git worktree list` 核实之前的进度，勿直接覆盖。合并停在提交之前。发生冲突时，运行 `git -C "$wt" diff --name-only --diff-filter=U`，逐个打开文件处理，检查后用 `git -C "$wt" add -- 相对路径` 暂存。此处 `ours` 是 Chorus，`theirs` 是本次上游。避免整仓选某一侧。

| 高风险位置                                                                                                           | 合并时重点核对                                                                                                                                                         |
| -------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [数据库迁移清单](../../apps/server/src/persistence/Migrations.ts)                                                    | 上游的新编号可能已被协作迁移占用。比对编号、名称和实际 SQL，保留已发布迁移的身份与顺序。对冲突的新步骤安排未使用的编号并检查关联引用。在空库和旧版副本上各跑一次升级。 |
| [协作服务](../../apps/server/src/collaboration) 和 [通信契约](../../packages/contracts/src/collaboration.ts)         | 保留原生会话关联、权限校验、项目回报和交付范围。工具支持原生会话时仍要单独核对协作能力。                                                                               |
| [Web 入口](../../apps/web/src/routes/_chat.collaboration.tsx)、侧栏与原生组件                                        | 如果上游换了接口，按新接口接入。检查工作树选择、模型选择、工作会话和返回原对话。                                                                                       |
| [桌面打包](../../scripts/collaboration-mac)、[品牌处理](../../scripts/lib/chorus-ui.ts) 和 [项目图标](../../t3.json) | 对照 Node、Electron、依赖清单和产物路径。保留 Chorus 名称、数据目录和第三方授权标识。                                                                                  |
| `package.json`、`pnpm-workspace.yaml`、`pnpm-lock.yaml` 和 `patches/`                                                | 先处理依赖与补丁冲突，再用合并后的工具版本检查锁文件。检查补丁的应用结果，避免格式化破坏补丁上下文。                                                                   |

合并时保留 Chorus 对 `.repos/` 的删除，检查 `git -C "$wt" ls-files -- .repos` 的输出是否为空。上游新增的参考源码仍可能被 Git 纳入合并。需要查阅 Effect 或 Alchemy 时，按 `pnpm-workspace.yaml` 的版本查看上游源码即可，无需恢复 `sync:repos`。

同步前检查上游新增或恢复的 `.github/workflows/`、复合 Action、协作模板和安全反馈地址。保留 Chorus 的反馈入口、只读检查及分支保护。上游发版、签名、中继部署、预览和贡献者管理流程由上游维护，合并时逐项核对，避免重新启用。用 `git -C "$wt" diff --cached --name-status -- .github CONTRIBUTING.md SECURITY.md` 查看这部分变动。

有冲突或新出现的意外文件时先查明来源。提交前从磁盘重读合并结果，核对未暂存和已暂存两份差异。`--check` 若提示补丁上下文空格，逐项与上游原文件比对。

```sh
git -C "$wt" status --short
git -C "$wt" diff --name-only --diff-filter=U
git -C "$wt" diff
git -C "$wt" diff --cached --stat
git -C "$wt" diff --cached --check
git -C "$wt" diff --cached
```

确认冲突全部解决，工作树里只剩本次合并的预期改动，再在升级分支完成合并提交。

```sh
git -C "$wt" rev-parse --verify MERGE_HEAD &&
git -C "$wt" commit -m "merge(chorus): 同步 T3 Code $id"
```

## 记录候选版本并验收

```sh
tested=$(git -C "$wt" rev-parse HEAD)
git -C "$wt" merge-base --is-ancestor "$target" "$tested" &&
git -C "$wt" status --short --branch &&
git -C "$wt" diff --stat "$target" "$tested"
```

差异统计展示合入上游后仍由 Chorus 维护的改动。检查关键能力没有意外消失。用 `printf '%s\n' "$wt"` 查看工作树路径。另开终端进入这个目录，所有依赖安装、测试与打包都在那里进行。

1. 按[本地开发与验证](./chorus-development.md)安装锁定依赖，跑受影响的测试、静态检查和协作回归。检查迁移、权限、分支和不同工作树的隔离。
2. 按[打包与升级](./chorus-macos.md)生成应用，用隔离数据验收。验证旧数据时使用副本，核对助理、历史会话、待确认方案和授权。
3. 记录 `base`、`target`、`tested` 和实际测试结果。如果修复了问题，在升级分支单独提交，重新记录 `tested` 并针对新版本复验。

## 验收后合回 main

确认可以合回后，在原终端执行。下面只允许主目录仍在原来的 `main`、两个工作区都干净且升级分支仍为已验收版本。合并提交已在升级分支创建，因此这里可以直接快进到同一提交。

```sh
test "$(git -C "$repo" branch --show-current)" = main &&
test "$(git -C "$repo" rev-parse HEAD)" = "$base" &&
test "$(git -C "$wt" rev-parse HEAD)" = "$tested" &&
test -z "$(git -C "$repo" status --porcelain)" &&
test -z "$(git -C "$wt" status --porcelain)" &&
git -C "$repo" merge-base --is-ancestor "$target" "$tested" &&
git -C "$repo" merge --ff-only "$tested" &&
test "$(git -C "$repo" rev-parse HEAD)" = "$tested" &&
git -C "$repo" status --short --branch
```

命令链中途停止时先核对 `git status` 和两边的提交。若 `main` 已经前进，保留新提交，先执行 `base=$(git -C "$repo" rev-parse main)` 和 `git -C "$wt" merge --no-ff --no-commit "$base"`。按前面步骤核对差异、提交、更新 `tested` 然后重新验收。不要强制移动 `main`。

回到主目录，重新读取文件，按锁文件安装依赖并复测。**合并只更新源码。** 安装新应用、打版本标签和推送都是独立操作。

## 收尾与中止

已完成合回且不需要保留临时工作树时，先检查忽略文件，尤其是 `.t3`、`.env`、测试数据库和未移出的安装包。停止从该目录启动的进程，确认没有会话仍绑定它。忽略文件也会随工作树一起移除。

```sh
git -C "$wt" status --short --ignored
git -C "$repo" worktree list
```

保留好需要的产物后，再按本次的精确路径和分支名清理。

```sh
git -C "$repo" merge-base --is-ancestor "$branch" main &&
git -C "$repo" worktree remove "$wt" &&
git -C "$repo" branch -d -- "$branch" &&
git -C "$repo" worktree list
```

- **合并提交前取消**，在存在 `MERGE_HEAD` 时运行 `git -C "$wt" merge --abort`。需要保留的手工解决结果先另存。
- **已经提交但还没合回**，保留升级分支和工作树排查，`main` 不变。
- **已经合回后发现问题**，先定位有问题的提交，在新分支准备回退并验证。应用和数据库按[保留数据升级](./chorus-macos.md#保留数据升级)中的回退步骤处理。源码回退无法自动撤销已执行的数据库迁移。

[返回文档目录](../README.md)
