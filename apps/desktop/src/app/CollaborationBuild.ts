declare const __COLLABORATION_DESKTOP__: boolean;

export const collaborationDesktop =
  typeof __COLLABORATION_DESKTOP__ !== "undefined" && __COLLABORATION_DESKTOP__;

export const APP_BASE_NAME = collaborationDesktop ? "Chorus" : "T3 Code";
