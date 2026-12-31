import { collaborationAccess, localGrokId } from "@t3tools/contracts/collaboration";
import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { createModelSelection, pickModelSelection } from "@t3tools/shared/model";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { Check, ChevronDown, Cpu, RotateCcw, X } from "lucide-react";
import { useState } from "react";
import s from "./workspace.module.css";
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
  followLabel,
}: {
  value: ModelSelection | null;
  inherit: ModelSelection;
  onChange: (model: ModelSelection | null) => void;
  projectId?: ProjectId | null;
  global?: boolean;
  disabled?: boolean;
  followLabel?: string;
  picker?: { open: boolean; onOpenChange: (open: boolean) => void };
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { environmentId, settings, providers, entries, instance, modelName } =
    useCompanyProviders(projectId);
  const [localOpen, setLocalOpen] = useState(false);
  const [pending, setPending] = useState<ModelSelection | null | undefined>();
  const setOpen = (open: boolean) => {
    setPending(undefined);
    (picker?.onOpenChange ?? setLocalOpen)(open);
  };
  const selected = pending === undefined ? value : pending;
  const selection = selected ?? inherit;
  const active = instance(selection);
  const localGrok = selection.instanceId === localGrokId;
  const options = getCustomModelOptionsByInstance(
    settings,
    providers,
    selection.instanceId,
    selection.model,
  );
  const unavailable = (entry?: ProviderInstanceEntry) => {
    if (!entry?.enabled || !entry.isAvailable)
      return gt({ context: "Agent availability" })`Disabled`;
    if (!entry.installed)
      return entry.status === "warning" ? gt`Waiting for detection` : gt`Not detected`;
    if (entry.snapshot.auth.status === "unauthenticated") return gt`Needs sign-in`;
    if (entry.status === "error") return gt`Connection failed`;
    if (!entry.models.length) return gt`No models available`;
    if (!collaborationAccess(entry.snapshot)) return gt`Group chats aren’t supported yet`;
    return null;
  };
  const inConversation = !!projectId || global;
  const label = inConversation ? gt`Change chat model` : gt`Choose an Agent and model`;
  const traits = (change: (model: ModelSelection) => void) =>
    active &&
    !disabled && (
      <TraitsPicker
        provider={active.driverKind}
        models={active.models}
        model={selection.model}
        modelOptions={selection.options ?? []}
        closeOnClick={localGrok}
        {...(localGrok && {
          onResetEffort: () => change(createModelSelection(selection.instanceId, selection.model)),
        })}
        allowPromptInjectedEffort={false}
        onModelOptionsChange={(next) =>
          change(createModelSelection(selection.instanceId, selection.model, next))
        }
      />
    );
  return (
    <div className={s.modelControls + " flex min-w-0 flex-wrap items-center gap-1"}>
      <ProviderModelPicker
        open={picker?.open ?? localOpen}
        onOpenChange={setOpen}
        triggerSuffix={<ChevronDown className="size-3 shrink-0" />}
        renderPanel={(list) => (
          <div className={s.modelPanel}>
            <header className="flex shrink-0 items-center justify-between border-b px-4">
              <strong className="text-sm font-semibold">{label}</strong>
              <Button
                size="icon-sm"
                variant="ghost-muted"
                aria-label={gt`Cancel changes`}
                onClick={() => setOpen(false)}
              >
                <X />
              </Button>
            </header>
            {list}
            <div className="flex shrink-0 items-center gap-2 border-t px-4 text-xs text-muted-foreground">
              <Cpu className="size-4 shrink-0" />
              <span className="min-w-0 flex-1 truncate">{modelName(selection)}</span>
              {traits(setPending)}
            </div>
            <footer className="flex shrink-0 items-center gap-2 border-t px-3">
              {(inConversation || followLabel) && (
                <Button size="sm" variant="ghost-muted" onClick={() => setPending(null)}>
                  {selected ? <RotateCcw /> : <Check />}
                  {followLabel ?? gt`Follow assistant default`}
                </Button>
              )}
              <Button
                className="ml-auto"
                disabled={disabled || (!!pending && !!unavailable(active))}
                onClick={() => {
                  if (pending !== undefined) onChange(pending);
                  setOpen(false);
                }}
              >{gt`Done`}</Button>
            </footer>
          </div>
        )}
        environmentId={environmentId}
        activeInstanceId={selection.instanceId}
        model={selection.model}
        triggerAriaLabel={label}
        size={inConversation ? "xs" : "sm"}
        showProviderName
        triggerDetail={inConversation ? (active?.displayName ?? selection.instanceId) : null}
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
        onInstanceModelChange={(id, model) => setPending(pickModelSelection(selection, id, model))}
        getProviderSubtitle={(entry) =>
          unavailable(entry) ??
          (global
            ? gt`Global chats`
            : entry.snapshot.collaborationAccess === "brief"
              ? gt`Text and selected files`
              : gt`Read-only project access`)
        }
        getModelDisabledReason={(id, slug) => {
          const entry = entries.find((e) => e.instanceId === id);
          const reason = unavailable(entry);
          if (reason) return reason;
          return entry?.models.some((m) => m.slug === slug)
            ? null
            : gt`This model isn’t available on this computer`;
        }}
      />
      {traits(onChange)}
    </div>
  );
}
export function ResetModel({ reset, disabled = false }: { reset: () => void; disabled?: boolean }) {
  const gt = useGT();
  return (
    <Button
      size="icon-xs"
      className="@max-[300px]/composer-surface:hidden"
      variant="ghost-muted"
      disabled={disabled}
      aria-label={gt`Use the assistant’s default settings`}
      title={gt`Use the assistant’s default settings`}
      onClick={reset}
    >
      <RotateCcw />
    </Button>
  );
}
