import type { ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { randomUuidV4 } from "@t3tools/provider-core/server/randomUuid";
import {
  buildTemporaryWorktreeBranchName,
  flattenTemporaryWorktreeBranchName,
  formatGeneratedBranchName,
} from "@t3tools/shared/git";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import type { GitWorkflowService } from "../git/GitWorkflowService.ts";
import type { ServerSettingsService } from "../serverSettings.ts";
import { isWithinRoot } from "../workspace/KnownWorkspaces.ts";
import * as ProjectionStore from "./ProjectionStore.ts";

export const temporaryBranchName = Effect.fn("WorktreeSetup.temporaryBranchName")(function* (
  getSettings: ServerSettingsService["Service"]["getSettings"] | undefined,
  projectId: ProjectId | null,
) {
  const uuid = yield* randomUuidV4;
  const branch = buildTemporaryWorktreeBranchName(() => uuid.replaceAll("-", ""));
  if (!getSettings) return branch;
  const settings = yield* getSettings.pipe(
    Effect.map((settings) => resolveProjectSettings(settings, projectId).settings),
    Effect.orElseSucceed(() => null),
  );
  if (settings?.branchNamingMode !== "static" && settings?.branchNamingMode !== "custom")
    return branch;
  return formatGeneratedBranchName(branch.slice(-8), {
    mode: settings.branchNamingMode,
    prefix: settings.branchNamePrefix,
    instructions: "",
  });
});

export const resolveTemporaryBranchCollision = Effect.fn(
  "WorktreeSetup.resolveTemporaryBranchCollision",
)(function* (
  git: Pick<GitWorkflowService["Service"], "hasCommit">,
  cwd: string,
  branch: string,
  generated: boolean,
) {
  const parts = branch.split("/");
  for (let depth = 1; depth < parts.length; depth++) {
    if (yield* git.hasCommit({ cwd, refName: `refs/heads/${parts.slice(0, depth).join("/")}` })) {
      return generated ? branch.replaceAll("/", "-") : flattenTemporaryWorktreeBranchName(branch);
    }
  }
  return branch;
});

export const makeWorktreeSharedCheck = Effect.gen(function* () {
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  return Effect.fn("ThreadLaunchService.worktreeIsShared")(function* (
    root: string,
    owner?: ThreadId,
    otherRoots: readonly string[] = [],
  ) {
    const realPath = (target: string) =>
      fileSystem.realPath(target).pipe(Effect.orElseSucceed(() => path.resolve(target)));
    const checkoutRoot = yield* realPath(root);
    const bindings = yield* projections.getThreadWorktreePaths({ includeArchived: true });
    for (const binding of bindings) {
      if (binding.threadId === owner) continue;
      if (isWithinRoot(path, yield* realPath(binding.worktreePath), checkoutRoot)) return true;
    }
    for (const other of otherRoots) {
      if (isWithinRoot(path, yield* realPath(other), checkoutRoot)) return true;
    }
    return false;
  });
});
