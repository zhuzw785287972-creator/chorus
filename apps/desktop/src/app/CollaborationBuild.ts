declare const __COLLABORATION_DESKTOP__: boolean;

export const collaborationDesktop =
  typeof __COLLABORATION_DESKTOP__ !== "undefined" && __COLLABORATION_DESKTOP__;
