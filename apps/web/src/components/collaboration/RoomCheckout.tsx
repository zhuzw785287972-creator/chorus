import { AuthSourceControlWriteScope } from "@t3tools/contracts/auth";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { CollaborationState, WorkspaceChange } from "@t3tools/contracts/collaboration";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { useGT } from "gt-react";
import { type Ref } from "react";
import { usePrimarySettings } from "../../hooks/useSettings";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { vcsEnvironment } from "../../state/vcs";
import {
  BranchToolbarBranchSelector,
  type BranchToolbarBranchSelectorHandle,
} from "../BranchToolbarBranchSelector";
import { BranchToolbarEnvModeSelector } from "../BranchToolbarEnvModeSelector";
import { ComposerControl } from "../chat/ComposerControl";
import { Branch, type Draft, useCompany } from "./Workspace";

export function RoomCheckout({
  project,
  room,
  disabled,
  pending,
  onPending,
  onSwitching,
  branchRef,
}: {
  project: EnvironmentProject;
  room: CollaborationState["rooms"][number];
  disabled: boolean;
  pending: Draft["prepareWorktree"];
  onPending: (value: Draft["prepareWorktree"]) => void;
  onSwitching: (value: boolean) => void;
  branchRef: Ref<BranchToolbarBranchSelectorHandle>;
}) {
  const gt = useGT();
  const { send, open } = useCompany();
  const { environmentId } = project;
  const { worktreePath, workspaceVersion } = room;
  const cwd = worktreePath ?? project.workspaceRoot;
  const settings = usePrimarySettings();
  const canWrite = useEnvironmentScope(environmentId, AuthSourceControlWriteScope);
  const branch = useEnvironmentQuery(vcsEnvironment.branch({ environmentId, input: { cwd } }));
  const refreshBranch = useAtomCommand(vcsEnvironment.refreshBranch, { reportFailure: false });
  const refreshStatus = useAtomCommand(vcsEnvironment.refreshLocalStatusForPicker, {
    reportFailure: false,
  });
  const change = async (change: WorkspaceChange, checkoutCwd = cwd) => {
    if (!canWrite || disabled) return;
    if (
      change.action === "use" &&
      change.worktreePath === worktreePath &&
      change.branch === branch.data?.refName
    )
      return;
    onSwitching(true);
    const changed = await send({
      kind: "workspace",
      room: room.id,
      workspaceVersion,
      change,
    }).finally(() => onSwitching(false));
    if (!changed) return;
    onPending(undefined);
    if (change.action !== "use") {
      const target = { environmentId, input: { cwd: checkoutCwd } };
      void refreshBranch(target);
      void refreshStatus(target);
    }
  };
  const returnToProject = () => void change({ action: "use", worktreePath: null });
  const missing = branch.data?.isRepo === false || !!branch.error;
  if (!canWrite || disabled || missing || !branch.data)
    return (
      <>
        <ComposerControl
          size="xs"
          className="min-w-0 max-w-full shrink"
          aria-label={cwd}
          onClick={() => open("project")}
        >
          <Branch project={project} room={room} />
        </ComposerControl>
        {worktreePath && canWrite && !disabled && missing && (
          <ComposerControl
            size="xs"
            onClick={returnToProject}
          >{gt`Back to project directory`}</ComposerControl>
        )}
      </>
    );
  return (
    <>
      <BranchToolbarEnvModeSelector
        activeWorktreePath={worktreePath}
        effectiveEnvMode={pending ? "worktree" : "local"}
        envLocked={false}
        {...(worktreePath ? { onUseProjectCheckout: returnToProject } : {})}
        onEnvModeChange={(mode) =>
          onPending(
            mode === "worktree"
              ? {
                  baseBranch: "",
                  startFromOrigin: resolveProjectSettings(settings, project.id, project).settings
                    .newWorktreesStartFromOrigin,
                  workspaceVersion,
                }
              : undefined,
          )
        }
      />
      <BranchToolbarBranchSelector
        ref={branchRef}
        className="min-w-0 flex-1"
        environmentId={environmentId}
        threadId={ThreadId.make(room.id)}
        checkout={{
          projectId: project.id,
          worktreePath: pending ? null : worktreePath,
          onSelect: (ref, path) =>
            change(
              ref.worktreePath
                ? { action: "use", worktreePath: path, branch: ref.name }
                : {
                    action: "switch",
                    branch: ref.name,
                    ...(path === null && worktreePath ? { projectCheckout: true } : {}),
                  },
              path ?? project.workspaceRoot,
            ),
          onCreate: (branch) => change({ action: "createBranch", branch }),
        }}
        envLocked={false}
        effectiveEnvModeOverride={pending ? "worktree" : "local"}
        activeThreadBranchOverride={pending ? pending.baseBranch || null : branch.data.refName}
        onActiveThreadBranchOverrideChange={(baseBranch) => {
          if (pending && baseBranch) onPending({ ...pending, baseBranch, workspaceVersion });
        }}
        startFromOrigin={pending?.startFromOrigin ?? false}
        onStartFromOriginChange={(startFromOrigin) => {
          if (pending) onPending({ ...pending, startFromOrigin });
        }}
      />
    </>
  );
}
