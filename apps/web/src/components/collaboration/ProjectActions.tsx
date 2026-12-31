import {
  buildProjectGroups,
  selectProjectGroupingSettings,
} from "@t3tools/client-runtime/state/project-grouping";
import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { settlePromise } from "@t3tools/client-runtime/state/runtime";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { ContextMenuItem } from "@t3tools/contracts/ipc";
import { useGT, useMessages } from "gt-react";
import { Archive, ChevronDown, ChevronRight, Ellipsis, Pin } from "lucide-react";
import { createContext, use, useState, type MouseEvent, type ReactNode } from "react";
import { contextMenuSourceOf, openContextMenuFromKeyboard } from "../../contextMenuSource";
import { editorLabelForPlatform } from "../../editorLabels";
import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { useClientSettings } from "../../hooks/useSettings";
import {
  sortLogicalProjectsByRanks,
  useProjectSortRanks,
} from "../../hooks/useSidebarProjectGroups";
import { useProjectGroupUpdate } from "../../hooks/useProjectGroupUpdate";
import { useRemoveProjectMembers } from "../../hooks/useRemoveProjectMembers";
import { readLocalApi } from "../../localApi";
import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useUiStateStore } from "../../uiStateStore";
import { useOpenInActions } from "../chat/OpenInPicker";
import {
  useProjectFolderDrag,
  type ProjectDragActions,
} from "../sidebar/SidebarProjectFolderHeader";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { toastManager } from "../ui/toast";
import { Modal } from "./Directory";
import { projectSections } from "./ProjectActions.logic";
import type { RoomView } from "./roomSections";

const ProjectDrag = createContext<ProjectDragActions | null>(null);

export function ProjectList({
  projects,
  children,
}: {
  projects: readonly EnvironmentProject[];
  children: (project: SidebarProjectSnapshot) => ReactNode;
}) {
  const gt = useGT();
  const order = useUiStateStore((state) => state.projectOrder);
  const [expanded, setExpanded] = useState(false);
  const [dragged, setDragged] = useState<string | null>(null);
  const settings = useClientSettings(selectProjectGroupingSettings);
  const sort = useClientSettings((s) => s.sidebarProjectSortOrder);
  const ranks = useProjectSortRanks(sort, "visible");
  const messages = useMessages();
  const { active, archived } = projectSections(projects, order);
  const groups = [...active, ...archived];
  // 分组只改变展示顺序，每个工作树独立保留菜单、权限和删除检查。
  const renderSection = (items: SidebarProjectSnapshot[]) =>
    buildProjectGroups(
      {
        projects: sortLogicalProjectsByRanks(items, ranks),
        settings,
      },
      messages,
    ).map((group) => {
      if (group.members.length === 1) return children(group.representative);
      return (
        <section key={group.key} aria-label={group.label} className="min-w-0">
          <div className="truncate px-2 pt-2 text-xs font-medium text-muted-foreground">
            {group.label}
          </div>
          <div className="ml-2 border-l pl-1">
            {group.members.map((member) => children(member.project))}
          </div>
        </section>
      );
    });
  const draggedProject = groups.find((p) => p.projectKey === dragged);
  const onDropProject = (target: SidebarProjectSnapshot) => {
    if (!draggedProject) return;
    useUiStateStore
      .getState()
      .reorderProjects(groups, groups.indexOf(draggedProject), groups.indexOf(target));
    setDragged(null);
  };

  return (
    <ProjectDrag
      value={{
        draggedProject,
        onDragProject: sort === "manual" ? setDragged : undefined,
        onDropProject,
      }}
    >
      {renderSection(active.filter((p) => p.pinned))}
      {renderSection(active.filter((p) => !p.pinned))}
      {archived.length > 0 && (
        <>
          <Button
            variant="ghost-muted"
            size="sm"
            className="mt-2 w-full justify-start"
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            <Archive />
            {gt`Archived projects`} <span className="tabular-nums">{archived.length}</span>
            {expanded ? <ChevronDown /> : <ChevronRight />}
          </Button>
          {expanded && renderSection(archived)}
        </>
      )}
    </ProjectDrag>
  );
}

export function ProjectActions({
  project,
  removalBlock,
  children,
}: {
  project: SidebarProjectSnapshot;
  removalBlock: () => RoomView | undefined;
  children: ReactNode;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { environmentId, workspaceRoot, memberProjects, pinned, archived } = project;
  const drag = useProjectFolderDrag(project, use(ProjectDrag)!);
  const [name, setName] = useState<string | null>(null);
  const operate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const { updateProjectGroup, canOrganizeProjectGroup } = useProjectGroupUpdate();
  const organize = operate && canOrganizeProjectGroup(memberProjects);
  const removeProject = useRemoveProjectMembers();
  const { copyToClipboard } = useCopyToClipboard({
    onCopy: () => toastManager.add({ type: "success", title: gt`Project path copied` }),
    onError: () => toastManager.add({ type: "error", title: gt`Couldn’t copy project path` }),
  });
  const editors = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (config) => config?.availableEditors,
  );
  const { effectiveEditors, canOpenEditor, openInEditor } = useOpenInActions({
    environmentId,
    availableEditors: editors ?? [],
    openInCwd: workspaceRoot,
  });

  const showMenu = async (event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const api = readLocalApi();
    if (!api) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const position =
      event.type === "click"
        ? { x: bounds.left, y: bounds.bottom }
        : { x: event.clientX, y: event.clientY };
    const blocked = removalBlock();
    const removalLabels = {
      live: gt`Remove project (active chats remain, archive the project instead)`,
      archive: gt`Remove project (contains archived chats)`,
      trash: gt`Remove project (items remain in Trash)`,
    };
    const items: ContextMenuItem[] = [
      { id: "rename", label: gt`Rename project`, icon: "pencil", disabled: !operate },
      { id: "copy", label: gt`Copy project path`, icon: "copy" },
      ...effectiveEditors.map((editor) => ({
        id: `open:${editor}`,
        disabled: !canOpenEditor,
        label: gt`Open in ${{ editor: editorLabelForPlatform(editor, navigator.platform, messages) }}`,
      })),
      ...(archived
        ? []
        : [
            {
              id: "pin",
              label: pinned ? gt`Unpin project` : gt`Pin project`,
              icon: pinned ? "pin-off" : "pin",
              disabled: !organize,
              separatorBefore: true,
            },
          ]),
      {
        id: "archive",
        label: archived ? gt`Restore project` : gt`Archive project`,
        icon: archived ? "archive-restore" : "archive",
        disabled: !organize,
      },
      {
        id: "remove",
        label: blocked ? removalLabels[blocked] : gt`Remove project`,
        destructive: true,
        icon: "trash-2",
        disabled: !operate || !!blocked,
        separatorBefore: true,
      },
    ];
    const source = contextMenuSourceOf(event);
    const choice = await settlePromise(() => api.contextMenu.show(items, position, source));
    if (choice._tag === "Failure" || !choice.value) return;
    const action = choice.value;
    switch (action) {
      case "rename":
        if (operate) setName(project.title);
        return;
      case "copy":
        copyToClipboard(workspaceRoot);
        return;
      case "pin":
        if (organize)
          await updateProjectGroup(
            memberProjects,
            { pinned: !pinned },
            gt`Couldn’t update project pin`,
          );
        return;
      case "archive":
        if (organize)
          await updateProjectGroup(
            memberProjects,
            { archived: !archived },
            gt`Couldn’t update project archive status`,
          );
        return;
      case "remove":
        if (operate && !removalBlock())
          await removeProject(memberProjects, project, memberProjects);
        return;
      default: {
        const editor = effectiveEditors.find((id) => action === `open:${id}`);
        if (editor && canOpenEditor) await openInEditor(editor);
      }
    }
  };

  return (
    <>
      <div
        {...drag}
        onContextMenu={showMenu}
        onKeyDown={openContextMenuFromKeyboard}
        className="flex min-w-0 flex-1 items-center gap-1 rounded-(--control-radius) data-thread-move-over:bg-sidebar-row-hover data-thread-move-over:ring-1 data-thread-move-over:ring-inset data-thread-move-over:ring-primary/70"
      >
        {children}
        {pinned && !archived && (
          <Pin aria-label={gt`Pinned`} className="size-3 text-muted-foreground" />
        )}
        <Button
          variant="ghost-muted"
          size="icon-sm"
          aria-label={gt`Project actions for ${{ project: project.title }}`}
          aria-haspopup="menu"
          onClick={showMenu}
        >
          <Ellipsis />
        </Button>
      </div>
      {name !== null && (
        <Modal title={gt`Rename project`} close={() => setName(null)}>
          <form
            className="flex flex-col gap-4"
            onSubmit={async (event) => {
              event.preventDefault();
              const title = name.trim();
              if (!title || !operate) return;
              if (
                title === project.title ||
                (await updateProjectGroup(memberProjects, { title }, gt`Couldn’t rename project`))
                  ._tag === "Success"
              )
                setName(null);
            }}
          >
            <Input
              aria-label={gt`Project name`}
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <div className="flex justify-end gap-2">
              <Button
                variant="outline"
                type="button"
                onClick={() => setName(null)}
              >{gt`Cancel`}</Button>
              <Button type="submit" disabled={!operate || !name.trim()}>{gt`Save`}</Button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}
