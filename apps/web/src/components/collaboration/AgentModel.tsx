import { supportsCollaboration } from "@t3tools/contracts/collaboration";
import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { createModelSelection, pickModelSelection } from "@t3tools/shared/model";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { RotateCcw } from "lucide-react";
import { usePrimarySettings } from "../../hooks/useSettings";
import { getCustomModelOptionsByInstance } from "../../modelSelection";
import { providerInstanceEntriesFor } from "../../providerInstances";
import {
  useEnvironmentProvidersIgnoringCheckedAt,
  usePrimaryEnvironmentId,
} from "../../state/environments";
import { EMPTY_SERVER_PROVIDERS } from "../../state/server";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { TraitsPicker } from "../chat/TraitsPicker";
import { Button } from "../ui/button";

export function useCompanyProviders(projectId: ProjectId | null = null) {
  const environmentId = usePrimaryEnvironmentId();
  const settings = usePrimarySettings();
  const byEnvironment = useEnvironmentProvidersIgnoringCheckedAt();
  const providers =
    (environmentId ? byEnvironment.get(environmentId) : undefined) ?? EMPTY_SERVER_PROVIDERS;
  const entries = providerInstanceEntriesFor(providers, settings, projectId);
  const instance = (selection: ModelSelection) =>
    entries.find((entry) => entry.instanceId === selection.instanceId);
  const agentName = (selection: ModelSelection) =>
    instance(selection)?.displayName ?? selection.instanceId;
  const modelName = (selection: ModelSelection) =>
    instance(selection)?.models.find((m) => m.slug === selection.model)?.name ?? selection.model;
  return { environmentId, settings, providers, entries, instance, agentName, modelName };
}
export function AgentModel({
  value,
  inherit,
  onChange,
  projectId = null,
  disabled = false,
}: {
  value: ModelSelection | null;
  inherit: ModelSelection;
  onChange: (model: ModelSelection | null) => void;
  projectId?: ProjectId | null;
  disabled?: boolean;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { environmentId, settings, providers, entries, instance } = useCompanyProviders(projectId);
  const selection = value ?? inherit;
  const active = instance(selection);
  const options = getCustomModelOptionsByInstance(
    settings,
    providers,
    selection.instanceId,
    selection.model,
  );
  const label = projectId ? gt`切换会话模型` : gt`选择 Agent 和模型`;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1">
      <ProviderModelPicker
        environmentId={environmentId}
        activeInstanceId={selection.instanceId}
        model={selection.model}
        triggerAriaLabel={label}
        lockedProvider={null}
        disabled={disabled}
        instanceEntries={entries}
        modelOptionsByInstance={options}
        onAddProvider={() => {
          if (environmentId)
            void navigate({ to: "/settings/providers", search: { environmentId } });
        }}
        onOpenProviderSetup={(instanceId) => {
          if (environmentId)
            void navigate({ to: "/settings/providers", search: { environmentId, instanceId } });
        }}
        onInstanceModelChange={(id, model) => onChange(pickModelSelection(selection, id, model))}
        getModelDisabledReason={(id) => {
          const entry = entries.find((e) => e.instanceId === id);
          if (!entry?.enabled || !entry.isAvailable) return gt`请先在服务商设置中启用该 Agent`;
          if (!supportsCollaboration(entry.driverKind, id))
            return gt`只读协作支持 Codex 和本机 Grok Build`;
          return null;
        }}
      />
      {active && !disabled && (
        <TraitsPicker
          provider={active.driverKind}
          models={active.models}
          model={selection.model}
          modelOptions={selection.options ?? []}
          closeOnClick={false}
          allowPromptInjectedEffort={false}
          onModelOptionsChange={(next) =>
            onChange(createModelSelection(selection.instanceId, selection.model, next))
          }
        />
      )}
    </div>
  );
}
export function ResetModel({ reset, disabled = false }: { reset: () => void; disabled?: boolean }) {
  const gt = useGT();
  return (
    <Button
      size="icon-xs"
      variant="ghost-muted"
      disabled={disabled}
      aria-label={gt`跟随主管默认设置`}
      title={gt`跟随主管默认设置`}
      onClick={reset}
    >
      <RotateCcw />
    </Button>
  );
}
