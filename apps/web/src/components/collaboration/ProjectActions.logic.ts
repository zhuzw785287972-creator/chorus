import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import {
  getProjectOrderKey,
  pickableProjectGroups,
} from "@t3tools/client-runtime/state/project-grouping";
import { buildSidebarProjectSnapshots } from "../../sidebarProjectGrouping";
import { legacyProjectCwdPreferenceKey } from "../../uiStateStore";
import { orderItemsByPreferredIds } from "../Sidebar.logic";

// 协作会话绑定物理项目，独立工作树不能按远端仓库合并或一起移除。
export function projectSections(projects: readonly EnvironmentProject[], order: readonly string[]) {
  const ordered = orderItemsByPreferredIds({
    items: projects,
    preferredIds: order,
    getId: getProjectOrderKey,
    getPreferenceIds: (project) => [
      getProjectOrderKey(project),
      legacyProjectCwdPreferenceKey(project.workspaceRoot),
    ],
  });
  const groups = buildSidebarProjectSnapshots({
    projects: ordered,
    settings: { sidebarProjectGroupingMode: "separate", sidebarProjectGroupingOverrides: {} },
    primaryEnvironmentId: projects[0]?.environmentId ?? null,
    resolveEnvironmentLabel: () => null,
  });
  return {
    active: pickableProjectGroups(groups),
    archived: groups.filter((group) => group.archived),
  };
}
