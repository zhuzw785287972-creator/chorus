import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { getClientSettings, __setClientSettingsForTests } from "../../hooks/useSettings";
import { useUiStateStore } from "../../uiStateStore";
import { expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { ProjectActions, ProjectList } from "./ProjectActions";
import { projectSections } from "./ProjectActions.logic";

const now = "2026-01-01T00:00:00.000Z";
function project(title: string, props: Partial<EnvironmentProject> = {}): EnvironmentProject {
  return {
    environmentId: EnvironmentId.make("local"),
    id: ProjectId.make(title),
    title,
    workspaceRoot: "/work/" + title,
    scripts: [],
    createdAt: now,
    updatedAt: now,
    defaultModelSelection: null,
    repositoryIdentity: {
      canonicalKey: "example/repo",
      locator: {
        source: "git-remote",
        remoteName: "origin",
        remoteUrl: "https://example.test/repo.git",
      },
    },
    ...props,
  };
}

function sidebar(projects: EnvironmentProject[]) {
  return (
    <ProjectList projects={projects}>
      {(p) => (
        <ProjectActions
          key={p.id}
          project={p}
          removalBlock={() => (p.title === "beta" ? "live" : undefined)}
        >
          <button type="button">{p.title}</button>
        </ProjectActions>
      )}
    </ProjectList>
  );
}

it("keeps checkouts separate, respects saved order within pinned and open sections", () => {
  const { active, archived } = projectSections(
    [
      project("a"),
      project("b"),
      project("c", { pinnedAt: now }),
      project("d", { archivedAt: now }),
    ],
    ["local:/work/b", "local:/work/a"],
  );
  expect(active.map((p) => p.title)).toEqual(["c", "b", "a"]);
  expect(archived.map((p) => p.title)).toEqual(["d"]);
  expect(active.every((p) => p.memberProjects.length === 1)).toBe(true);
});

it("uses the native context menu for both entry points, protects rooms and restores archived projects", async () => {
  await using _screen = await render(
    sidebar([
      project("alpha", { pinnedAt: now }),
      project("beta"),
      project("old", { archivedAt: now }),
    ]),
  );
  const item = (name: string) => page.getByRole("menuitem", { name, exact: true });
  await page.getByRole("button", { name: "beta", exact: true }).click({ button: "right" });
  await expect
    .element(item("Remove project (active chats remain, archive the project instead)"))
    .toBeDisabled();
  await expect.element(item("Copy project path")).toBeEnabled();
  await userEvent.keyboard("{Escape}");
  await page.getByRole("button", { name: "Project actions for alpha" }).click();
  await expect.element(item("Unpin project")).toBeVisible();
  await expect.element(item("Archive project")).toBeVisible();
  await userEvent.keyboard("{Escape}");
  const archived = page.getByRole("button", { name: "Project actions for old" });
  await expect.element(archived).not.toBeInTheDocument();
  await page.getByRole("button", { name: /Archived projects/ }).click();
  await archived.click();
  await expect.element(item("Restore project")).toBeVisible();
  await userEvent.keyboard("{Escape}");
});

it("groups checkouts visually but never combines their actions or mixes pinned and archived projects", async () => {
  const original = getClientSettings();
  __setClientSettingsForTests({
    ...original,
    sidebarProjectGroupingMode: "repository",
    sidebarProjectSortOrder: "updated_at",
  });
  try {
    await using _screen = await render(
      sidebar([
        project("alpha"),
        project("beta"),
        project("pin", { pinnedAt: now }),
        project("old", { archivedAt: now }),
      ]),
    );
    const entry = (name: string) => page.getByRole("button", { name, exact: true }).element();
    const group = entry("alpha").closest("section[aria-label]");
    expect(group).not.toBeNull();
    expect(group).toContainElement(entry("beta"));
    expect(group).not.toContainElement(entry("pin"));
    expect(group?.textContent).not.toContain("old");
    expect(group!.querySelector('[draggable="true"]')).toBeNull();
  } finally {
    __setClientSettingsForTests(original);
  }
});

it("reorders by dragging within a section, preserving the pinned boundary", async () => {
  const original = getClientSettings();
  __setClientSettingsForTests({ ...original, sidebarProjectSortOrder: "manual" });
  const previous = useUiStateStore.getState().projectOrder;
  try {
    useUiStateStore.setState({ projectOrder: [] });
    await using _screen = await render(
      sidebar([project("one", { pinnedAt: now }), project("two"), project("three")]),
    );
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    await userEvent.dragAndDrop(button("two"), button("one"));
    expect(useUiStateStore.getState().projectOrder).toEqual([]);
    await userEvent.dragAndDrop(button("two"), button("three"));
    expect(useUiStateStore.getState().projectOrder).toEqual([
      "local:/work/one",
      "local:/work/three",
      "local:/work/two",
    ]);
  } finally {
    __setClientSettingsForTests(original);
    useUiStateStore.setState({ projectOrder: previous });
  }
});
