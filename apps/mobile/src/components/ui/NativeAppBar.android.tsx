import { RNHostView, TopAppBar } from "@expo/ui/jetpack-compose";
import { fillMaxWidth, height } from "@expo/ui/jetpack-compose/modifiers";
import { useState, type ReactElement } from "react";
import { View } from "react-native";
import { NativeThemeHost } from "./NativeThemeHost.android";
import { useControlTheme } from "./useControlTheme";
import { useToolbarLayout } from "./useToolbarLayout";

/** Internal renderer. The surrounding screen owns status-bar and sheet insets. */
export function NativeAppBar(props: {
  readonly title: ReactElement;
  readonly centered?: boolean;
  readonly navigationIcon?: ReactElement;
  readonly actions?: ReactElement;
  /** Compose nodes laid out by the bar itself, so they never wait on a React Native measure. */
  readonly nativeActions?: ReactElement;
}) {
  const { colors } = useControlTheme();
  const layout = useToolbarLayout();
  const [left, setLeft] = useState(0);
  const [right, setRight] = useState(0);
  if (props.centered && !props.nativeActions) {
    // Balance unequal controls, letting the spacers shrink before a long title.
    return (
      <View className="flex-row items-center px-1" style={{ minHeight: layout.height }}>
        <View onLayout={(e) => setLeft(e.nativeEvent.layout.width)}>{props.navigationIcon}</View>
        <View style={{ flexShrink: 1, width: Math.max(0, right - left) }} />
        <View className="min-w-0 grow items-center" style={{ flexShrink: 0.1 }}>
          {props.title}
        </View>
        <View style={{ flexShrink: 1, width: Math.max(0, left - right) }} />
        <View onLayout={(e) => setRight(e.nativeEvent.layout.width)}>{props.actions}</View>
      </View>
    );
  }
  return (
    // The bar's height is fixed, so React Native lays out the screen below it from the first frame
    // instead of at zero height until Compose has measured and reported the bar.
    <NativeThemeHost style={{ width: "100%", height: layout.height }}>
      <TopAppBar
        windowInsets={{}}
        // Every header shares the list toolbar's height, so titles line up across panes.
        modifiers={[fillMaxWidth(), height(layout.height)]}
        colors={{
          containerColor: colors["--color-header"],
          titleContentColor: colors["--color-header-foreground"],
          navigationIconContentColor: colors["--color-header-foreground"],
          actionIconContentColor: colors["--color-header-foreground"],
        }}
      >
        <TopAppBar.Title>{props.title}</TopAppBar.Title>
        {props.navigationIcon ? (
          <TopAppBar.NavigationIcon>
            <RNHostView matchContents>{props.navigationIcon}</RNHostView>
          </TopAppBar.NavigationIcon>
        ) : null}
        {props.actions || props.nativeActions ? (
          <TopAppBar.Actions>
            {props.nativeActions}
            {props.actions ? <RNHostView matchContents>{props.actions}</RNHostView> : null}
          </TopAppBar.Actions>
        ) : null}
      </TopAppBar>
    </NativeThemeHost>
  );
}
