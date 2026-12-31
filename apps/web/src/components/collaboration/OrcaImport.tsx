import { useState } from "react";
import { useGT } from "gt-react";
import type { OrcaDirectory } from "@t3tools/contracts/ipc";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import {
  collaborationAccess,
  localGrokId,
  supervisorId,
  type CollaborationState,
  type CollaborationCommand,
} from "@t3tools/contracts/collaboration";
import { createModelSelection } from "@t3tools/shared/model";
import { Checkbox } from "../ui/checkbox";
import { Button, InlineButton } from "../ui/button";
import { AgentModel, useCompanyProviders } from "./AgentModel";
import s from "./workspace.module.css";

type Import = Extract<CollaborationCommand, { kind: "importDirectory" }>;
type Preview = OrcaDirectory["profiles"][number];
type Choice = { selected?: boolean; model?: ModelSelection | null };

export function OrcaImport({
  source,
  data,
  busy,
  cancel,
  submit,
}: {
  source: OrcaDirectory;
  data: CollaborationState;
  busy: boolean;
  cancel: () => void;
  submit: (action: Import) => void;
}) {
  const gt = useGT();
  const { entries, agentName, modelName } = useCompanyProviders();
  const [manager] = useState(() => data.profiles.find((p) => p.id === supervisorId)!);
  const [focus, setFocus] = useState(source.profiles[0]?.id);
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const change = (id: string, patch: Choice) =>
    setChoices((old) => ({ ...old, [id]: { ...old[id], ...patch } }));
  const mapping = (row: Preview) => {
    const person = data.profiles.find((p) => p.id === row.id || p.name === row.name);
    const supervisor = person?.id === supervisorId;
    const issue =
      row.problem ??
      (supervisor
        ? manager.soul === row.soul
          ? gt`Identical SOUL`
          : null
        : person?.id === row.id
          ? gt`Imported`
          : person
            ? gt`Duplicate name · Skipped`
            : null);
    const provider = entries.find(
      (entry) =>
        entry.enabled &&
        entry.isAvailable &&
        collaborationAccess(entry.snapshot) &&
        ((row.agent === "codex" && entry.instanceId === "codex" && entry.driverKind === "codex") ||
          (row.agent === "grok" &&
            entry.instanceId === localGrokId &&
            entry.driverKind === "cursor") ||
          (row.agent === "omp" &&
            entry.instanceId === "omp-local" &&
            entry.driverKind === "acpRegistry")),
    );
    const checking =
      !entries.length ||
      (provider?.status === "warning" &&
        (!provider.installed || provider.snapshot.version === null) &&
        !provider.models.length);
    const exact = provider?.models.some((m) => m.slug === row.model) ? provider : null;
    const choice = choices[row.id] ?? {};
    const model = supervisor
      ? manager.model
      : choice.model !== undefined
        ? choice.model
        : exact && row.model
          ? createModelSelection(exact.instanceId, row.model)
          : undefined;
    const ready = !issue && model !== undefined;
    const selected = ready && !!choice.selected;
    const note =
      issue ??
      (supervisor
        ? gt`Update assistant SOUL only`
        : model === undefined
          ? !row.model
            ? gt`No model selected in the original profile`
            : checking
              ? gt`Checking models…`
              : gt`No matching model`
          : model
            ? agentName(model) + " · " + modelName(model)
            : gt`Follow assistant`);
    return { row, supervisor, model, issue, note, ready, selected, checking };
  };
  const rows = source.profiles.map(mapping);
  const active = rows.find((x) => x.row.id === focus);
  const eligible = rows.filter((x) => x.ready && !x.supervisor);
  const staff = eligible.filter((x) => x.selected);
  const allSelected = !!staff.length && staff.length === eligible.length;
  const lead = rows.find((x) => x.selected && x.supervisor);
  const count = staff.length + (lead ? 1 : 0);
  const departments = new Set(
    staff.flatMap(({ row }) =>
      row.department && !data.departments.includes(row.department) ? [row.department] : [],
    ),
  );
  const confirm = () =>
    submit({
      kind: "importDirectory",
      supervisor: lead ? { base: manager.ruleVersion!, soul: lead.row.soul } : null,
      employees: staff.map(({ row, model }) => ({
        id: row.id,
        name: row.name,
        role: row.role,
        department: row.department,
        soul: row.soul,
        model: model ?? null,
      })),
    });
  if (source.error || !active)
    return (
      <div className="p-6" role="alert">
        {source.error ?? gt`No Agents available to import`}
      </div>
    );
  const { row, supervisor, model, note, issue } = active;
  return (
    <>
      <div className="border-b px-5 py-3 text-xs leading-5 text-muted-foreground">
        {gt`Preview local profiles only. Accounts, permissions, chats, and active work won’t be transferred. If a role is blank, the Agent’s name will be used.`}
      </div>
      <div className="grid grid-cols-[minmax(235px,38%)_minmax(0,1fr)] max-sm:grid-cols-1">
        <div className="flex h-[min(54vh,505px)] flex-col gap-1 overflow-auto border-r bg-muted/20 p-3 max-sm:h-48">
          <div className="mb-1 flex items-center justify-between px-2 text-xs">
            <strong>{gt`Local profiles · ${{ count: rows.length }}`}</strong>
            <InlineButton
              disabled={busy || !eligible.length}
              onClick={() => {
                setChoices((old) => ({
                  ...old,
                  ...Object.fromEntries(
                    eligible.map((x) => [x.row.id, { ...old[x.row.id], selected: !allSelected }]),
                  ),
                }));
              }}
            >
              {allSelected ? gt`Deselect all` : gt`Select all importable Agents`}
            </InlineButton>
          </div>
          {rows.map((x) => (
            <div
              key={x.row.id}
              className={`flex items-center gap-2 rounded-lg px-2 ${focus === x.row.id ? "bg-accent" : "hover:bg-muted/70"}`}
            >
              <Checkbox
                aria-label={gt`Import ${{ name: x.row.name }}`}
                checked={x.selected}
                disabled={!x.ready || busy}
                onCheckedChange={(v) => {
                  change(x.row.id, { selected: v });
                  setFocus(x.row.id);
                }}
              />
              <button
                className="min-w-0 flex-1 cursor-pointer py-2 text-left"
                onClick={() => setFocus(x.row.id)}
              >
                <span className="flex items-baseline justify-between gap-1">
                  <span className="truncate font-medium">{x.row.name}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {x.supervisor ? gt`Assistant` : (x.row.department ?? gt`Untagged`)}
                  </span>
                </span>
                <span
                  className={`block truncate text-xs ${x.ready ? "text-muted-foreground" : "text-warning-foreground"}`}
                >
                  {x.note}
                </span>
              </button>
            </div>
          ))}
        </div>
        <section
          key={row.id}
          className="flex h-[min(54vh,505px)] min-w-0 flex-col gap-3 overflow-auto p-5"
        >
          <div className="flex flex-wrap items-baseline gap-x-3">
            <strong>{row.name}</strong>
            <span className={s.sm}>
              {!supervisor && row.name !== row.role ? row.role + " · " : ""}
              {supervisor ? gt`Assistant` : (row.department ?? gt`Untagged`)}
            </span>
          </div>
          <div className="grid gap-1.5 text-xs text-muted-foreground">
            <div>
              {gt`Original settings`}　{row.agent} · {row.model ?? gt`Not specified`}
            </div>
            {issue ? (
              <div>{issue}</div>
            ) : supervisor ? (
              <>
                <div>
                  {gt`Keep current assistant`}　{agentName(manager.model!)} ·{" "}
                  {modelName(manager.model!)}
                </div>
                <span className="text-warning-foreground">{gt`Selecting the assistant replaces its SOUL. You can restore the previous version from history. No new assistant will be created.`}</span>
                <details>
                  <summary className="cursor-pointer">{gt`Compare with current SOUL`}</summary>
                  <div className="max-h-36 overflow-auto py-2 whitespace-pre-wrap select-text">
                    {manager.soul}
                  </div>
                </details>
              </>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  {gt`After import`}
                  <AgentModel
                    value={model ?? null}
                    inherit={manager.model!}
                    disabled={busy}
                    onChange={(m) => change(row.id, { model: m })}
                  />
                  <InlineButton
                    disabled={busy}
                    onClick={() => change(row.id, { model: null })}
                  >{gt`Follow assistant`}</InlineButton>
                </div>
                <span>
                  {model === undefined && (!active.checking || !row.model)
                    ? gt`The original model couldn’t be matched. Choose an available model or select “Follow assistant”.`
                    : note}
                </span>
                <span>{gt`Choose the model for direct chats here. Work sessions follow the assistant by default. You can change this in Manage Agents.`}</span>
              </>
            )}
          </div>
          <strong className="text-xs">{gt`Original SOUL · Characters: ${{ count: row.soul.length }}`}</strong>
          <div className="min-h-28 flex-1 overflow-auto rounded-lg border bg-muted/20 p-3 text-xs leading-5 whitespace-pre-wrap select-text">
            {row.soul || row.problem}
          </div>
        </section>
      </div>
      <div className={s.foot}>
        <span data-left="" className="self-center text-xs text-muted-foreground">
          {gt`New Agents: ${{ people: staff.length }} · New tags: ${{ dept: departments.size }}`}
          {lead ? " · " + gt`Replace assistant SOUL` : ""}
        </span>
        <Button variant="outline" size="sm" disabled={busy} onClick={cancel}>{gt`Cancel`}</Button>
        <Button
          size="sm"
          disabled={busy || !count}
          onClick={confirm}
        >{gt`Confirm import (${{ count }})`}</Button>
      </div>
    </>
  );
}
