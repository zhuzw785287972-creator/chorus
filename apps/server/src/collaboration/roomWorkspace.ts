// oxlint-disable effecttsgo/node-builtin-import -- The room path must also be verified by the local read-only file bridge.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import { CollaborationError, type WorkspaceChange } from "@t3tools/contracts/collaboration";
import type { GitCommandError } from "@t3tools/contracts/git";
import { ProjectId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";
import {
  makeWorktreeSharedCheck,
  temporaryBranchName,
  resolveTemporaryBranchCollision,
} from "../orchestration-v2/worktreeSetup.ts";
import * as ServerSettings from "../serverSettings.ts";
import { withWorkspaceLease } from "../workspace/workspaceLease.ts";
import { GitWorkflowService } from "../git/GitWorkflowService.ts";
import { assertCheckoutIdle } from "../git/sharedCheckoutGuard.ts";
import { RepositoryHooks } from "../vcs/GitVcsDriver.ts";
import { VcsStatusBroadcaster } from "../vcs/VcsStatusBroadcaster.ts";
import { gitAt, local, verify } from "./files.ts";

const invalid = "工作树不存在或不属于当前项目，请重新选择工作树。";
const failure = (message: string) => new CollaborationError({ message });
const canonical = (path: string) =>
  NodeFSP.realpath(path).catch(() => {
    throw failure(invalid);
  });

async function checkout(root: string) {
  const [top, common] = (
    await gitAt(root, [
      "rev-parse",
      "--path-format=absolute",
      "--show-toplevel",
      "--git-common-dir",
    ])
  ).split("\n");
  verify(top === root && common, "请选择 Git 仓库的工作树根目录。");
  return common;
}

async function registeredWorkspace(project: string, root: string) {
  verify(NodePath.isAbsolute(root), invalid);
  // 先核对项目的 Git 登记，再读取目标。旧工作树原址可能已被另一仓库替代。
  const [common, list] = await Promise.all([
    checkout(project),
    gitAt(project, ["worktree", "list", "--porcelain", "-z"]),
  ]);
  const record = list.split("\0\0").find((row) => row.startsWith("worktree " + root + "\0"));
  verify(record && !record.includes("\0prunable "), invalid);
  verify((await canonical(root)) === root && (await checkout(root)) === common, invalid);
  const prefix = "branch refs/heads/";
  const branch = record
    .split("\0")
    .find((line) => line.startsWith(prefix))
    ?.slice(prefix.length);
  verify(branch || record.split("\0").includes("detached"), invalid);
  return { root, branch: branch ?? null };
}

export async function resolveGlobalWorkspace(projectRoot: string, folder: string | null) {
  const invalidFolder = "全局对话目录不可用，未切换到其他目录。";
  verify(folder && NodePath.dirname(folder) === projectRoot, invalidFolder);
  const valid = await NodeFSP.lstat(folder).then(
    (info) => info.isDirectory(),
    () => false,
  );
  verify(valid, invalidFolder);
  return folder;
}

export async function resolveRoomWorkspace(projectRoot: string, worktreePath: string | null) {
  const root = await canonical(projectRoot);
  if (worktreePath !== null) return registeredWorkspace(root, worktreePath);
  const branch = await gitAt(root, ["branch", "--show-current"]).catch((error: unknown) => {
    if (error instanceof Error && /fatal: not a git repository/i.test(error.message)) return "";
    throw failure("工作树分支读取失败，请检查项目目录。");
  });
  return { root, branch: branch.replace(/\n$/, "") || null };
}

async function checkBranch(cwd: string, name: string) {
  // 使用完整 ref 校验，避免 --branch 将 @{-1} 等表达式展开为另一个分支。
  const invalidBranch = "请指定有效的 Git 分支名称。";
  verify(!name.startsWith("-") && name !== "HEAD", invalidBranch);
  await gitAt(cwd, ["check-ref-format", "refs/heads/" + name]).catch(() => {
    throw failure(invalidBranch);
  });
}

// 切换分支只允许操作群聊当前工作树或项目目录，目标路径由服务端解析。
export function checkoutPath(current: string | null, change: WorkspaceChange) {
  if (change.action === "use") return change.worktreePath;
  return change.action === "switch" && change.projectCheckout ? null : current;
}

export type RoomWorkspace = (
  projectRoot: string,
  currentPath: string | null,
  change: WorkspaceChange,
  project?: string,
) => Effect.Effect<
  { worktreePath: string | null; branch: string | null },
  CollaborationError,
  Scope.Scope
>;

export function roomWorkspaceFor(
  git: GitWorkflowService["Service"],
  beforeCheckout: (cwd: string) => Effect.Effect<void, GitCommandError>,
  refresh: (cwd: string) => Effect.Effect<void>,
  setup?: {
    getSettings: ServerSettings.ServerSettingsService["Service"]["getSettings"];
    inUse: (path: string) => Effect.Effect<boolean>;
  },
): RoomWorkspace {
  // 创建与绑定共用一个作用域。只清理本轮认领、无人引用且未发生更改的工作树。
  const abandon = Effect.fn("Collaboration.abandonWorktree")(function* (
    cwd: string,
    path: string,
    branch: string,
    base: string,
  ) {
    if (!setup || (yield* setup.inUse(path))) return;
    const safe = yield* local(async () => {
      const registered = await registeredWorkspace(cwd, await canonical(path));
      if (registered.branch !== branch) return false;
      const [head, start] = (
        await gitAt(path, ["rev-parse", "HEAD", base + "^{commit}", "--"])
      ).split("\n");
      if (!head || head !== start) return false;
      return !(await gitAt(path, ["status", "--porcelain", "--ignored", "--untracked-files=all"]));
    });
    if (!safe) return;
    yield* git.removeWorktree({ cwd, path, force: false });
    yield* refresh(cwd);
    yield* git.deleteLocalBranch({ cwd, refName: branch, force: false });
  });

  return Effect.fn("Collaboration.changeWorkspace")(
    function* (projectRoot, currentPath, change, project) {
      const cwd = yield* local(() => canonical(projectRoot));
      if (change.action !== "use")
        yield* local(() =>
          checkBranch(cwd, change.action === "createWorktree" ? change.baseBranch : change.branch),
        );
      let path = checkoutPath(currentPath, change);
      if (change.action === "createWorktree") {
        yield* local(() => checkout(cwd));
        const remote = change.startFromOrigin
          ? yield* git.fetchWorktreeBaseCommit({ cwd, refName: change.baseBranch })
          : null;
        const requested = yield* temporaryBranchName(
          setup?.getSettings,
          project ? ProjectId.make(project) : null,
        );
        const branch = yield* resolveTemporaryBranchCollision(git, cwd, requested, true);
        const base = remote?.commitSha ?? change.baseBranch;
        const scope = yield* Effect.scope;
        const { worktree } = yield* git.createWorktree(
          {
            cwd,
            path: null,
            refName: base,
            baseRefName: remote ? "refs/remotes/" + remote.remoteRefName : change.baseBranch,
            newRefName: branch,
          },
          {
            progress: {
              onWorktreeClaimed: (folder) =>
                Scope.addFinalizerExit(scope, (exit) =>
                  Exit.isSuccess(exit)
                    ? Effect.void
                    : withWorkspaceLease(folder, abandon(cwd, folder, branch, base)).pipe(
                        Effect.provideService(RepositoryHooks, { _tag: "none" }),
                        Effect.catchCause((cause) =>
                          Effect.logWarning("Failed to remove an abandoned group worktree", {
                            folder,
                            cause,
                          }),
                        ),
                      ),
                ),
            },
          },
        );
        path = yield* local(() => canonical(worktree.path));
        yield* refresh(cwd);
      } else if (change.action !== "use") {
        const linked = path;
        const root =
          linked === null ? cwd : (yield* local(() => registeredWorkspace(cwd, linked))).root;
        if (path === null) yield* local(() => checkout(root));
        const input = { cwd: root, refName: change.branch };
        const options = { beforeCheckout: beforeCheckout(root) };
        if (change.action === "switch") yield* git.switchRef(input, options);
        else yield* git.createRef({ ...input, switchRef: true }, options);
        yield* refresh(root);
      }
      const selected = yield* local(() => resolveRoomWorkspace(cwd, path));
      if (
        change.action === "use" &&
        change.branch !== undefined &&
        selected.branch !== change.branch
      )
        return yield* failure("所选工作树的分支已经变化，请刷新后重新选择。");
      return {
        worktreePath: selected.root === cwd ? null : selected.root,
        branch: selected.branch,
      };
    },
    (effect) =>
      effect.pipe(
        Effect.provideService(RepositoryHooks, { _tag: "none" }),
        Effect.mapError((error) =>
          error._tag === "GitCommandError" ? failure(error.detail) : error,
        ),
      ),
  );
}

export const makeRoomWorkspace = Effect.gen(function* () {
  const git = yield* GitWorkflowService;
  const status = yield* VcsStatusBroadcaster;
  const settings = yield* ServerSettings.ServerSettingsService;
  const shared = yield* makeWorktreeSharedCheck;
  const sql = yield* SqlClient.SqlClient;
  const services = yield* Effect.context<Effect.Services<ReturnType<typeof assertCheckoutIdle>>>();
  return roomWorkspaceFor(
    git,
    (cwd) =>
      assertCheckoutIdle("Collaboration.changeWorkspace", cwd).pipe(Effect.provide(services)),
    status.refreshAfterCheckout,
    {
      getSettings: settings.getSettings,
      inUse: Effect.fn("Collaboration.worktreeInUse")(
        function* (root) {
          const rows = yield* sql<{
            path: string;
          }>`SELECT worktree_path AS path FROM collaboration_rooms WHERE worktree_path IS NOT NULL
          UNION SELECT workspace_root AS path FROM projection_projects WHERE deleted_at IS NULL`;
          return yield* shared(
            root,
            undefined,
            rows.map((r) => r.path),
          );
        },
        Effect.orElseSucceed(() => true),
      ),
    },
  );
});
