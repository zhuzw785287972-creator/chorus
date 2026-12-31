import { isChorus } from "./mobileBranding";
import { chorusPalette } from "./chorusPalette";
import defaultThemeVariables from "../../generated-uniwind-default-theme-variables.json";
import {
  DEFAULT_MOBILE_THEME_ID,
  flattenThemeColor,
  getMobileThemeVariables,
  themeColorWithAlpha,
  themeColorWithContrast,
  type MobileThemeAppearance,
  type MobileThemeId,
  type MobileThemeVariables,
} from "./mobileTheme";

const defaults = defaultThemeVariables as Readonly<
  Record<MobileThemeAppearance, MobileThemeVariables>
>;

const CARD_TEXT_ROLES = [
  "--color-foreground-secondary",
  "--color-foreground-muted",
  "--color-placeholder",
  "--color-primary-text",
] as const;

// A selected row in a sidebar sits on the drawer, so it must stay visible there with its labels.
function withVisibleSelection(variables: MobileThemeVariables): MobileThemeVariables {
  const selected = themeColorWithContrast(
    flattenThemeColor(variables["--color-thread-selected"], variables["--color-drawer"]),
    flattenThemeColor(variables["--color-drawer"], variables["--color-screen"]),
    1.2,
  );
  return {
    ...variables,
    "--color-thread-selected": selected,
    "--color-thread-selected-foreground": themeColorWithContrast(
      variables["--color-thread-selected-foreground"],
      selected,
    ),
    "--color-thread-selected-foreground-muted": themeColorWithContrast(
      variables["--color-thread-selected-foreground-muted"],
      selected,
    ),
  };
}

export function getMobileThemeRuntimeVariables(
  themeId: MobileThemeId,
  appearance: MobileThemeAppearance,
  platform: string,
): MobileThemeVariables {
  return withVisibleSelection(platformThemeVariables(themeId, appearance, platform));
}

function platformThemeVariables(
  themeId: MobileThemeId,
  appearance: MobileThemeAppearance,
  platform: string,
): MobileThemeVariables {
  const usesDefaultPalette = themeId === DEFAULT_MOBILE_THEME_ID || themeId === "material-you";
  const variables = usesDefaultPalette
    ? defaults[appearance]
    : getMobileThemeVariables(themeId, appearance);
  if (isChorus && themeId === DEFAULT_MOBILE_THEME_ID) {
    const dark = appearance === "dark";
    const c = chorusPalette(dark);
    const { panel: canvas, raised: card, ink, border: line } = c;
    return {
      ...variables,
      "--color-screen": canvas,
      "--color-sheet": canvas,
      "--color-sheet-solid": canvas,
      "--color-header": canvas,
      "--color-thread-canvas": c.paper,
      "--color-user-bubble": c.bubble,
      "--color-user-bubble-foreground": ink,
      "--color-user-bubble-foreground-muted": c.sub,
      "--color-prominent-action": c.accent,
      "--color-prominent-action-foreground": "#ffffff",
      "--color-header-foreground": ink,
      "--color-header-border": canvas,
      "--color-drawer": canvas,
      "--color-drawer-foreground": ink,
      "--color-drawer-foreground-muted": c.sub,
      "--color-card": card,
      "--color-grouped-card": dark ? c.soft : card,
      "--color-card-alt": c.soft,
      "--color-foreground": ink,
      "--color-foreground-secondary": c.sub,
      "--color-foreground-muted": c.sub,
      "--color-icon": c.sub,
      "--color-thread-selected": dark ? "#262d44" : "#eff3ff",
      "--color-border": c.border,
      "--color-chevron": dark ? "#848c9f" : "#8991a3",
      "--color-subtle-strong": c.soft,
      "--color-border-subtle": line,
      "--color-separator": line,
      "--color-input": card,
      "--color-input-border": c.border,
      "--color-placeholder": c.sub,
      "--color-primary": c.accent,
      "--color-primary-foreground": "#ffffff",
      "--color-primary-text": c.blue,
      "--color-secondary": c.soft,
      "--color-secondary-foreground": c.blue,
      "--color-focus": c.blue,
      "--color-switch-active-track": c.accent,
      "--color-switch-active-thumb": "#ffffff",
      "--color-switch-inactive-track": dark ? "#505465" : "#c5cad6",
      "--color-switch-inactive-thumb": "#ffffff",
    };
  }
  const frame = themeColorWithAlpha(
    variables[usesDefaultPalette ? "--color-row-hover" : "--color-drawer"],
    1,
  );
  if (platform === "ios" && usesDefaultPalette && appearance === "light") {
    return {
      ...variables,
      "--color-header": frame,
      "--color-header-foreground": variables["--color-drawer-foreground"],
      "--color-drawer": frame,
      "--color-drawer-foreground-muted": variables["--color-foreground-muted"],
    };
  }
  if (platform !== "android") return variables;

  // Android paints the drawer as the page inside a lighter frame, so dark cards lift off both.
  const screen = variables["--color-screen"];
  const groupedCard =
    appearance === "dark"
      ? themeColorWithContrast(
          variables["--color-grouped-card"],
          [screen, flattenThemeColor(frame, screen)],
          1.2,
        )
      : variables["--color-grouped-card"];
  const readableOnCard = (role: (typeof CARD_TEXT_ROLES)[number]) =>
    [role, themeColorWithContrast(variables[role], groupedCard)] as const;
  return {
    ...variables,
    ...Object.fromEntries(CARD_TEXT_ROLES.map(readableOnCard)),
    "--color-header": frame,
    "--color-header-foreground": variables["--color-drawer-foreground"],
    "--color-drawer": screen,
    "--color-grouped-card": groupedCard,
  };
}
