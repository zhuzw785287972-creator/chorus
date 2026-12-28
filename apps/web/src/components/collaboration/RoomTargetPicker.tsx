import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { useGT } from "gt-react";
import { Check, ChevronDown, FolderPlus, Link2, Plus, Unlink } from "lucide-react";
import { useState } from "react";
import { ComposerControl } from "../chat/ComposerControl";
import { Button } from "../ui/button";
import { Label } from "../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Modal } from "./Directory";
import { ProjectLabel } from "./Workspace";
import type { Room } from "./roomSections";

export type TargetChoice =
  | { kind: "auto" }
  | { kind: "use" | "link" | "unlink"; id: string }
  | { kind: "create"; projectId: string };

export function projectTargets(
  projects: readonly EnvironmentProject[],
  rooms: readonly Room[],
  origin: string,
  manager: string,
  selected: string | undefined,
) {
  const available = projects.filter((p) => !p.archivedAt && !p.isScratch);
  const byId = new Map<string, EnvironmentProject>(projects.map((p) => [p.id, p]));
  const linked: { room: Room; project: EnvironmentProject }[] = [];
  const choices = new Map<string, Room[]>();
  for (const r of rooms) {
    const p = byId.get(r.projectId);
    if (!p || p.isScratch || r.global || r.deleted || r.manager !== manager) continue;
    if (origin && r.origin === origin) linked.push({ room: r, project: p });
    else if (!r.origin && !r.archived && !p.archivedAt) {
      const list = choices.get(p.id);
      if (list) list.push(r);
      else choices.set(p.id, [r]);
    }
  }
  const target = linked.find(
    ({ room, project }) => room.id === selected && !room.archived && !project.archivedAt,
  );
  return { available, linked, choices, target };
}

export function RoomTargetPicker({
  catalog,
  destination,
  authorized,
  disabled,
  choose,
  grant,
  addProject,
}: {
  catalog: ReturnType<typeof projectTargets>;
  destination: string | undefined;
  authorized: boolean;
  disabled: boolean;
  choose: (action: TargetChoice) => Promise<boolean>;
  grant: () => void;
  addProject: () => void;
}) {
  const gt = useGT();
  const [visible, setVisible] = useState(false);
  const [projectId, setProjectId] = useState<string | null>(null);
  const { linked, available, target, choices } = catalog;
  const project = available.find((p) => p.id === projectId) ?? available[0];
  const attachable = project ? (choices.get(project.id) ?? []) : [];
  const select = async (action: TargetChoice) => {
    if (await choose(action)) setVisible(false);
  };
  return (
    <>
      <ComposerControl
        size="xs"
        disabled={disabled}
        aria-label={gt`关联项目`}
        aria-haspopup="dialog"
        aria-expanded={visible}
        className={target ? "min-w-0 max-w-1/2 shrink" : "min-w-0 max-w-full shrink"}
        onClick={() => {
          setProjectId(target?.project.id ?? null);
          setVisible(true);
        }}
      >
        <Link2 />
        <span className="truncate" dir="auto">
          {target
            ? target.project.title + " / " + target.room.title
            : destination
              ? gt`重新选择项目`
              : linked.length
                ? gt`自动识别项目 · 已关联 ${{ count: linked.length }}`
                : gt`关联项目`}
        </span>
        <ChevronDown />
      </ComposerControl>
      {visible && (
        <Modal
          title={gt`关联项目会话`}
          close={() => {
            if (!disabled) setVisible(false);
          }}
        >
          <div className="space-y-4">
            <div className="space-y-1">
              <Button
                variant="ghost"
                size="sm"
                className="w-full justify-start"
                aria-pressed={!destination}
                disabled={disabled}
                onClick={() => void select({ kind: "auto" })}
              >
                <span className="flex-1 text-left">{gt`自动识别项目`}</span>
                {!destination && <Check />}
              </Button>
              <p className="px-2 text-xs text-muted-foreground">
                {gt`自动识别可同时处理多个项目。选择具体会话后，仅下一条消息直接发往该会话。`}
              </p>
            </div>
            {!authorized && (
              <div className="flex items-center justify-between gap-2 rounded-md border p-2 text-sm">
                {gt`关联和转发需要助理调度授权。`}
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setVisible(false);
                    grant();
                  }}
                >{gt`管理授权`}</Button>
              </div>
            )}
            {!!linked.length && (
              <div className="space-y-1">
                <h3>{gt`已关联`}</h3>
                {linked.map(({ room: r, project: p }) => {
                  const name = p.title + " / " + r.title;
                  const archived = !!p.archivedAt || !!r.archived;
                  return (
                    <div key={r.id} className="flex min-w-0 items-center gap-2">
                      <Button
                        variant="ghost"
                        disabled={disabled || !authorized || archived}
                        className="h-auto min-w-0 flex-1 justify-start"
                        aria-label={gt`指定会话 · ${{ name }}`}
                        aria-pressed={r.id === destination}
                        onClick={() => void select({ kind: "use", id: r.id })}
                      >
                        <span className="min-w-0 flex-1 text-left whitespace-normal">
                          <span className="block wrap-anywhere" dir="auto">
                            {name}
                          </span>
                          <span
                            className="block text-xs wrap-anywhere text-muted-foreground"
                            dir="ltr"
                          >
                            {archived
                              ? gt`已归档`
                              : (r.worktreePath ?? r.branch ?? p.workspaceRoot)}
                          </span>
                        </span>
                        {r.id === destination && <Check />}
                      </Button>
                      <Button
                        variant="ghost-muted"
                        size="sm"
                        disabled={disabled}
                        aria-label={gt`解除关联 · ${{ name }}`}
                        onClick={() => void select({ kind: "unlink", id: r.id })}
                      >
                        <Unlink />
                        {gt`解除关联`}
                      </Button>
                    </div>
                  );
                })}
              </div>
            )}
            {project ? (
              <div className="space-y-2 border-t pt-4">
                <Label htmlFor="linked-project">{gt`选择项目`}</Label>
                <Select
                  value={project.id}
                  onValueChange={(id) => setProjectId(id)}
                  disabled={disabled}
                >
                  <SelectTrigger id="linked-project" className="w-full">
                    <SelectValue>
                      <ProjectLabel project={project} />
                    </SelectValue>
                  </SelectTrigger>
                  <SelectPopup
                    alignItemWithTrigger={false}
                    className="w-(--anchor-width) wrap-anywhere"
                  >
                    {available.map((p) => (
                      <SelectItem key={p.id} value={p.id}>
                        <span className="min-w-0 whitespace-normal wrap-anywhere" dir="auto">
                          {p.title}
                          <span className="block text-xs text-muted-foreground" dir="ltr">
                            {p.workspaceRoot}
                          </span>
                        </span>
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
                <p dir="ltr" className="text-xs wrap-anywhere text-muted-foreground">
                  {project.workspaceRoot}
                </p>
                <Button
                  size="sm"
                  variant="outline"
                  className="w-full"
                  disabled={disabled || !authorized}
                  onClick={() => void select({ kind: "create", projectId: project.id })}
                >
                  <Plus />
                  {gt`新建并关联`}
                </Button>
                {!!attachable.length && (
                  <p className="pt-1 text-xs text-muted-foreground">{gt`关联已有会话`}</p>
                )}
                {attachable.map((r) => (
                  <Button
                    key={r.id}
                    variant="ghost"
                    disabled={disabled || !authorized}
                    className="h-auto w-full justify-start"
                    aria-label={gt`关联会话 · ${{ title: r.title }}`}
                    onClick={() => void select({ kind: "link", id: r.id })}
                  >
                    <Link2 />
                    <span className="min-w-0 text-left whitespace-normal wrap-anywhere">
                      <span className="block" dir="auto">
                        {r.title}
                      </span>
                      <span className="block text-xs text-muted-foreground" dir="ltr">
                        {r.worktreePath ?? r.branch ?? project.workspaceRoot}
                      </span>
                    </span>
                  </Button>
                ))}
              </div>
            ) : (
              <Button
                variant="outline"
                onClick={() => {
                  setVisible(false);
                  addProject();
                }}
              >
                <FolderPlus />
                {gt`添加项目`}
              </Button>
            )}
          </div>
        </Modal>
      )}
    </>
  );
}
