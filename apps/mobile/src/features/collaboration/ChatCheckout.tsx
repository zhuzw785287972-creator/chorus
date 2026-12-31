import { trimAsciiWhitespace, type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { AuthSourceControlWriteScope } from "@t3tools/contracts/auth";
import { resolveCheckoutBranch } from "@t3tools/client-runtime/checkout-branch";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import type { WorkspaceChange } from "@t3tools/contracts/collaboration";
import { sanitizeNewRefName } from "@t3tools/shared/git";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { FormField, FormSection } from "../../components/ui/FormSection";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { ListSection } from "../../components/ui/ListSection";
import { useEnvironmentServerConfig } from "../../state/entities";
import { usePaginatedBranches } from "../../state/queries";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { vcsEnvironment } from "../../state/vcs";
import { SettingsSwitchRow } from "../settings/components/SettingsSwitchRow";
import { SheetActionButton } from "../threads/git/gitSheetComponents";
import { useRefreshBranchesOnFocus } from "../threads/use-refresh-branches-on-focus";
import { ChatSheet } from "./ChatUI";
import type { Apply, Conversation } from "./chatTypes";

export function ChatCheckout({
  room,
  project,
  environmentId,
  send,
  disabled,
  close,
}: {
  room: Conversation;
  project: EnvironmentProject | undefined;
  environmentId: EnvironmentId;
  disabled: boolean;
  send: Apply;
  close: () => void;
}) {
  const gt = useGT();
  const config = useEnvironmentServerConfig(environmentId);
  const canWrite = useEnvironmentScope(environmentId, AuthSourceControlWriteScope);
  const cwd = room.worktreePath ?? project?.workspaceRoot ?? null;
  useRefreshBranchesOnFocus(environmentId, cwd);
  const status = useEnvironmentQuery(
    cwd ? vcsEnvironment.branch({ environmentId, input: { cwd } }) : null,
  );
  const pages = usePaginatedBranches({ environmentId, cwd, query: null, refKind: "local" });
  const refresh = useAtomCommand(vcsEnvironment.refreshBranch, { reportFailure: false });
  const refreshStatus = useAtomCommand(vcsEnvironment.refreshLocalStatusForPicker, {
    reportFailure: false,
  });
  const [newBranch, setNewBranch] = useState("");
  const [base, setBase] = useState<string | null>(null);
  const [remote, setRemote] = useState<boolean | null>(null);
  const available = pages.refs.filter((b) => !b.isRemote);
  const current = resolveCheckoutBranch(
    status.data,
    available.find((b) => b.current)?.name ?? room.branch ?? null,
  );
  const baseBranch = trimAsciiWhitespace(base ?? current ?? "");
  const startFromOrigin =
    remote ??
    (project && config
      ? resolveProjectSettings(config.settings, project.id, project).settings
          .newWorktreesStartFromOrigin
      : false);
  const locked = disabled || !project || !canWrite || !config;
  const ready = status.data?.isRepo && !status.error;
  const change = async (change: WorkspaceChange) => {
    if (locked || !cwd || (!ready && change.action !== "use")) return;
    if (
      !(await send({
        kind: "workspace",
        room: room.id,
        workspaceVersion: room.workspaceVersion,
        change,
      }))
    )
      return;
    if (change.action !== "use") {
      void refresh({ environmentId, input: { cwd } });
      void refreshStatus({ environmentId, input: { cwd } });
    }
    close();
  };
  const branch = sanitizeNewRefName(newBranch);
  return (
    <ChatSheet title={gt`Branches & worktrees`} close={close} height="88%">
      <Text selectable className="text-sm text-foreground-muted">
        {cwd ?? gt`Project unavailable`}
      </Text>
      {room.worktreePath ? (
        <Button
          tone="text"
          label={gt`Use project checkout`}
          disabled={locked}
          onPress={() => void change({ action: "use", worktreePath: null })}
        />
      ) : null}
      {status.error || pages.error || status.data?.isRepo === false ? (
        <Text className="text-sm text-danger-foreground">
          {status.error || pages.error || gt`Not a Git repository`}
        </Text>
      ) : null}
      {ready && !locked ? (
        <>
          <FormSection title={gt`New branch`}>
            <FormField
              value={newBranch}
              onChangeText={setNewBranch}
              placeholder="feature/mobile-polish"
              autoCapitalize="none"
              autoCorrect={false}
              accessibilityLabel={gt`New branch name`}
            />
            <SheetActionButton
              icon="plus"
              label={gt`Create & checkout`}
              tone="primary"
              disabled={!branch}
              onPress={() => void change({ action: "createBranch", branch })}
            />
          </FormSection>
          <FormSection title={gt`New worktree`}>
            <FormField
              label={gt`Base branch`}
              value={base ?? current ?? ""}
              onChangeText={setBase}
              autoCapitalize="none"
              autoCorrect={false}
              accessibilityLabel={gt`Worktree base branch`}
            />
            <SettingsSwitchRow
              label={gt`Start from origin`}
              value={startFromOrigin}
              onValueChange={setRemote}
            />
            <SheetActionButton
              icon="square.split.2x1"
              label={gt`Create worktree`}
              tone="primary"
              disabled={!baseBranch}
              onPress={() => void change({ action: "createWorktree", baseBranch, startFromOrigin })}
            />
          </FormSection>
        </>
      ) : null}
      <ListSection
        title={gt`Existing branches`}
        footer={pages.isPending && !available.length ? gt`Loading branches...` : undefined}
      >
        {available.map((option, i) => (
          <ListChoiceRow
            key={option.name}
            label={option.name}
            description={
              option.worktreePath ?? (option.isDefault ? gt`Default branch` : gt`Local branch`)
            }
            selected={option.current}
            disabled={!ready || locked || option.current}
            separated={i > 0}
            onPress={() =>
              void change(
                option.worktreePath
                  ? { action: "use", worktreePath: option.worktreePath, branch: option.name }
                  : { action: "switch", branch: option.name },
              )
            }
          />
        ))}
      </ListSection>
      {pages.data?.nextCursor ? (
        <Button
          tone="text"
          disabled={pages.isFetchingNextPage}
          label={gt`Load more`}
          onPress={pages.loadNext}
        />
      ) : null}
    </ChatSheet>
  );
}
