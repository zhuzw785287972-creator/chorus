import { collaborationAccess } from "@t3tools/contracts/collaboration";
import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { createModelSelection, pickModelSelection } from "@t3tools/shared/model";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { RotateCcw } from "lucide-react";
import { usePrimarySettings } from "../../hooks/useSettings";
import { getCustomModelOptionsByInstance } from "../../modelSelection";
import { providerInstanceEntriesFor, type ProviderInstanceEntry } from "../../providerInstances";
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
  global = false,
  disabled = false,
  picker,
}: {
  value: ModelSelection | null;
  inherit: ModelSelection;
  onChange: (model: ModelSelection | null) => void;
  projectId?: ProjectId | null;
  global?: boolean;
  disabled?: boolean;
  picker?: { open: boolean; onOpenChange: (open: boolean) => void };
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
  const unavailable = (entry?: ProviderInstanceEntry) => {
    if (!entry?.enabled || !entry.isAvailable) return gt`未启用`;
    if (!entry.installed) return entry.status === "warning" ? gt`等待检测` : gt`未检测到`;
    if (entry.snapshot.auth.status === "unauthenticated") return gt`需要登录`;
    if (entry.status === "error") return gt`连接失败`;
    if (!entry.models.length) return gt`暂无模型`;
    if (!collaborationAccess(entry.snapshot)) return gt`暂不支持群聊`;
    return null;
  };
  const label = projectId || global ? gt`切换会话模型` : gt`选择 Agent 和模型`;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1">
      <ProviderModelPicker
        {...picker}
        environmentId={environmentId}
        activeInstanceId={selection.instanceId}
        model={selection.model}
        triggerAriaLabel={label}
        lockedProvider={null}
        disabled={disabled}
        instanceEntries={entries.filter(
          (entry) =>
            entry.installed ||
            entry.instanceId === selection.instanceId ||
            Object.hasOwn(settings.providerInstances, entry.instanceId),
        )}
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
        getProviderSubtitle={(entry) =>
          unavailable(entry) ??
          (global
            ? gt`全局对话`
            : entry.snapshot.collaborationAccess === "brief"
              ? gt`文字与指定文件`
              : gt`项目只读`)
        }
        getModelDisabledReason={(id, slug) => {
          const entry = entries.find((e) => e.instanceId === id);
          const reason = unavailable(entry);
          if (reason) return reason;
          return entry?.models.some((m) => m.slug === slug) ? null : gt`本机未提供该模型`;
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
      aria-label={gt`跟随主助理默认设置`}
      title={gt`跟随主助理默认设置`}
      onClick={reset}
    >
      <RotateCcw />
    </Button>
  );
}
