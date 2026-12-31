import { projectTargets } from "@t3tools/client-runtime/collaboration-chat";
import { useGT } from "gt-react";
import { Check, ChevronDown, Folder, FolderPlus, Link2, Plus, Unlink } from "lucide-react";
import { useState } from "react";
import { ComposerControl } from "../chat/ComposerControl";
import { Button } from "../ui/button";
import { Label } from "../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Modal } from "./Directory";
import { ProjectLabel } from "./Workspace";

export { projectTargets };

export type TargetChoice =
  | { kind: "auto" }
  | { kind: "use" | "link" | "unlink"; id: string }
  | { kind: "create"; projectId: string };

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
        aria-label={gt`Linked projects`}
        aria-haspopup="dialog"
        aria-expanded={visible}
        className={target ? "min-w-0 max-w-1/2 shrink" : "min-w-0 max-w-full shrink"}
        onClick={() => {
          setProjectId(target?.project.id ?? null);
          setVisible(true);
        }}
      >
        <Folder />
        <span className="truncate" dir="auto">
          {target
            ? target.project.title + " / " + target.room.title
            : destination
              ? gt`Choose another project`
              : linked.length
                ? gt`Auto-detect projects · Linked: ${{ count: linked.length }}`
                : gt`Auto-detect projects`}
        </span>
        <ChevronDown />
      </ComposerControl>
      {visible && (
        <Modal
          title={gt`Link project chat`}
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
                <span className="flex-1 text-left">{gt`Auto-detect projects`}</span>
                {!destination && <Check />}
              </Button>
              <p className="px-2 text-xs text-muted-foreground">
                {gt`Auto-detect can handle multiple projects at once. If you select a chat, only the next message goes directly to it.`}
              </p>
            </div>
            {!authorized && (
              <div className="flex items-center justify-between gap-2 rounded-md border p-2 text-sm">
                {gt`Linking and forwarding require delegation permissions.`}
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setVisible(false);
                    grant();
                  }}
                >{gt`Manage permissions`}</Button>
              </div>
            )}
            {!!linked.length && (
              <div className="space-y-1">
                <h3>{gt`Linked`}</h3>
                {linked.map(({ room: r, project: p }) => {
                  const name = p.title + " / " + r.title;
                  const archived = !!p.archivedAt || !!r.archived;
                  return (
                    <div key={r.id} className="flex min-w-0 items-center gap-2">
                      <Button
                        variant="ghost"
                        disabled={disabled || !authorized || archived}
                        className="h-auto min-w-0 flex-1 justify-start"
                        aria-label={gt`Target chat · ${{ name }}`}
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
                              ? gt`Archived`
                              : (r.worktreePath ?? r.branch ?? p.workspaceRoot)}
                          </span>
                        </span>
                        {r.id === destination && <Check />}
                      </Button>
                      <Button
                        variant="ghost-muted"
                        size="sm"
                        disabled={disabled}
                        aria-label={gt`Unlink · ${{ name }}`}
                        onClick={() => void select({ kind: "unlink", id: r.id })}
                      >
                        <Unlink />
                        {gt({ context: "Disconnect a linked project chat" })`Unlink`}
                      </Button>
                    </div>
                  );
                })}
              </div>
            )}
            {project ? (
              <div className="space-y-2 border-t pt-4">
                <Label htmlFor="linked-project">{gt`Choose project`}</Label>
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
                  {gt`Create and link`}
                </Button>
                {!!attachable.length && (
                  <p className="pt-1 text-xs text-muted-foreground">{gt`Link existing chat`}</p>
                )}
                {attachable.map((r) => (
                  <Button
                    key={r.id}
                    variant="ghost"
                    disabled={disabled || !authorized}
                    className="h-auto w-full justify-start"
                    aria-label={gt`Link chat · ${{ title: r.title }}`}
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
                {gt`Add project`}
              </Button>
            )}
          </div>
        </Modal>
      )}
    </>
  );
}
