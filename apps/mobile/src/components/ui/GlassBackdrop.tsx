import { requireNativeView } from "expo";
import { BlurView, type BlurViewProps } from "expo-blur";
import { Platform, StyleSheet, View, type ColorValue, type ViewProps } from "react-native";

import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { themeColorWithAlpha } from "../../lib/mobileTheme";

// Older clients still use the native blur when this view is absent.
const Lens =
  Platform.OS === "android" &&
  Number(Platform.Version) >= 33 &&
  globalThis.expo?.getViewConfig?.("T3NativeControls", "ChorusLens")
    ? requireNativeView<ViewProps>("T3NativeControls", "ChorusLens")
    : null;

export function GlassBackdrop(props: {
  readonly lens?: boolean;
  readonly fallbackColor?: ColorValue;
  readonly blurTarget?: BlurViewProps["blurTarget"];
}) {
  const { themeAppearance, themeVariables } = useAppearancePreferences();
  const supportsBlur =
    Platform.OS === "ios" ||
    (Platform.OS === "android" && !!props.blurTarget && Number(Platform.Version) >= 31);
  const color = props.fallbackColor ?? themeVariables["--color-glass-fallback"];
  const colorStyle = {
    backgroundColor:
      supportsBlur || typeof color !== "string" ? color : themeColorWithAlpha(color, 1),
  };

  const backdrop = supportsBlur ? (
    <BlurView
      pointerEvents="none"
      blurTarget={props.blurTarget}
      blurMethod="dimezisBlurViewSdk31Plus"
      intensity={props.lens ? 20 : props.blurTarget ? 36 : 80}
      tint={themeAppearance === "dark" ? "dark" : "default"}
      style={StyleSheet.absoluteFill}
    />
  ) : null;
  return (
    <>
      {props.lens && backdrop && Lens ? (
        <Lens pointerEvents="none" style={StyleSheet.absoluteFill}>
          {backdrop}
        </Lens>
      ) : (
        backdrop
      )}
      <View
        pointerEvents="none"
        className="absolute inset-0 bg-glass-fallback"
        style={colorStyle}
      />
    </>
  );
}
