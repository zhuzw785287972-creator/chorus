import { describe, expect, it } from "vite-plus/test";

import {
  conversationLayout,
  deriveLayout,
  deriveWorkspacePaneLayout,
  nativeInspectorColumnWidth,
} from "./layout";

describe("native workspace sizing", () => {
  it.each([
    { width: 669, height: 951, hasHinge: true, nativeWorkspace: true, overlay: true },
    { width: 669, height: 951, hasHinge: false, nativeWorkspace: true, overlay: false },
  ])(
    "overlays only a native unfolded portrait Duo sidebar: %j",
    ({ overlay, nativeWorkspace, ...size }) => {
      const nativeMetrics = {
        ...size,
        horizontalSizeClass: "regular" as const,
        verticalBarEdge: "none" as const,
        safeArea: { top: 24, bottom: 20, left: 0, right: 0 },
        reservedRegions: [],
      };
      const layout = deriveLayout({ ...size, nativeMetrics, nativeWorkspace });
      expect(layout.variant === "medium").toBe(overlay);
      expect(layout.listPaneWidth).toBe(overlay ? 350 : size.width === 951 ? 304 : 280);
      for (const primarySidebarPreferredVisible of [true, false]) {
        expect(
          deriveWorkspacePaneLayout({
            layout,
            viewportWidth: size.width,
            primarySidebarPreferredVisible,
            auxiliaryPanePreferredVisible: false,
          }).contentPaneWidth,
        ).toBe(
          !overlay && primarySidebarPreferredVisible
            ? size.width - (layout.listPaneWidth ?? 0)
            : size.width,
        );
      }
    },
  );

  it.each([
    { width: 600, horizontalSizeClass: "regular" as const, split: true },
    { width: 599, horizontalSizeClass: "regular" as const, split: false },
    { width: 715, horizontalSizeClass: "compact" as const, split: false },
  ])("respects UIKit collapse and native column minimums: %j", ({ split, ...size }) => {
    const nativeMetrics = {
      ...size,
      height: 800,
      verticalBarEdge: "none" as const,
      safeArea: { top: 32, bottom: 20, left: 0, right: 0 },
      reservedRegions: [],
    };
    expect(
      deriveLayout({ ...nativeMetrics, nativeMetrics, nativeWorkspace: true }).usesSplitView,
    ).toBe(split);
  });
});

describe("width classes", () => {
  it.each([
    { width: 599, height: 900, variant: "compact" },
    { width: 600, height: 900, variant: "medium" },
    { width: 720, height: 900, variant: "expanded" },
    { width: 900, height: 599, variant: "compact" },
  ] as const)("classes a window without native columns by size: %j", ({ variant, ...size }) => {
    expect(deriveLayout(size).variant).toBe(variant);
  });
});

describe("deriveWorkspacePaneLayout", () => {
  it.each([
    { width: 1_194, height: 834, horizontalSafeArea: 0, fraction: 0.4, suppressed: false },
    { width: 1_032, height: 1_376, horizontalSafeArea: 0, fraction: 0.4, suppressed: true },
  ])(
    "steps the sidebar aside for the native inspector only when the page gets too narrow ($width wide)",
    ({ width, height, horizontalSafeArea, fraction, suppressed }) => {
      const layout = deriveLayout({ width, height });
      for (const primarySidebarPreferredVisible of [true, false]) {
        expect(
          deriveWorkspacePaneLayout({
            layout,
            viewportWidth: width,
            horizontalSafeArea,
            nativeWorkspace: true,
            primarySidebarPreferredVisible,
            auxiliaryPanePreferredVisible: true,
            nativeInspectorWidth: nativeInspectorColumnWidth({
              viewportWidth: width,
              horizontalSafeArea,
              fraction,
            }),
          }),
        ).toMatchObject({
          primarySidebarVisible: primarySidebarPreferredVisible && !suppressed,
          primarySidebarSuppressedByAuxiliary: primarySidebarPreferredVisible && suppressed,
          auxiliaryPaneVisible: true,
        });
      }
    },
  );
});

describe("Chorus conversation panes", () => {
  const inset = { left: 0, right: 0 };
  it("keeps narrow covers and short landscape windows in one column", () => {
    for (const [width, height] of [
      [320, 690],
      [360, 813],
      [740, 366],
      [599, 780],
    ] as const)
      expect(conversationLayout({ width, height }, inset, null).split).toBe(false);
  });
  it("matches the open display and subtracts the crease and both safe edges", () => {
    expect(conversationLayout({ width: 744, height: 805 }, inset, null)).toMatchObject({
      split: true,
      sidebar: 249,
      work: 372,
      settings: 268,
      gap: 0,
      detailLeft: 0,
    });
    expect(
      conversationLayout(
        { width: 802, height: 720 },
        { left: 14, right: 12 },
        { x: 356, width: 22 },
      ),
    ).toMatchObject({
      split: true,
      sidebar: 342,
      work: 412,
      settings: 342,
      gap: 22,
      detailLeft: 378,
    });
  });
  it("ignores stale hinge coordinates when the window folds", () => {
    const screen = { width: 360, height: 810 };
    expect(conversationLayout(screen, inset, { x: 374, width: 10 })).toEqual(
      conversationLayout(screen, inset, null),
    );
  });
});
