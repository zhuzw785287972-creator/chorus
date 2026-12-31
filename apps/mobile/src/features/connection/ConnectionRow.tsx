import type { EnvironmentMachineKind } from "@t3tools/contracts/environment";
import { useGT } from "gt-react-native";
import type { ReactNode } from "react";
import { Pressable, useWindowDimensions, View } from "react-native";
import { EnvironmentMachineSymbol } from "../../components/EnvironmentMachineSymbol";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { isChorus } from "../../lib/mobileBranding";
import { ConnectionStatusDot, type ConnectionStatusDotState } from "./ConnectionStatusDot";
import { connectionRowStyles } from "./connectionRowStyles";

export function ConnectionRowContent(props: {
  readonly state: ConnectionStatusDotState;
  readonly machine: EnvironmentMachineKind;
  readonly pulse: boolean;
  readonly cloud?: boolean;
  readonly title: ReactNode;
  readonly chevron?: ReactNode;
  readonly children: ReactNode;
}) {
  const title =
    typeof props.title === "string" ? (
      <Text
        className="min-w-0 flex-shrink text-base font-t3-bold leading-snug text-foreground"
        numberOfLines={isChorus ? 2 : 1}
      >
        {props.title}
      </Text>
    ) : (
      props.title
    );

  const dot = (
    <ConnectionStatusDot state={props.state} pulse={props.pulse} size={props.cloud ? 7 : 8} />
  );
  const icon = (
    <EnvironmentMachineSymbol
      kind={props.machine}
      size={isChorus ? 20 : 14}
      tintColorClassName={isChorus ? "accent-icon" : "accent-foreground-muted"}
    />
  );
  if (!isChorus) {
    return (
      <>
        <View
          className={
            props.cloud ? "min-w-0 flex-row items-center gap-2" : "flex-row items-center gap-1.5"
          }
        >
          {dot}
          {icon}
          {title}
        </View>
        {props.children}
      </>
    );
  }
  return (
    <View className="flex-row items-center gap-2.5">
      <View className="size-6 items-center justify-center">
        {icon}
        <View className="absolute -bottom-1 -end-1">{dot}</View>
      </View>
      <View className="min-w-0 flex-1 gap-1">
        <View className="flex-row items-center gap-1.5">
          {title}
          {props.chevron}
        </View>
        {props.children}
      </View>
    </View>
  );
}

export function ConnectionRowControls(props: {
  readonly label: string;
  readonly opensDetails?: boolean | undefined;
  readonly pinned?: boolean | undefined;
  readonly onTogglePinned?: (() => void) | undefined;
  readonly disabled?: boolean | undefined;
  readonly value: boolean;
  readonly onValueChange: (enabled: boolean) => void;
  readonly children?: ReactNode;
}) {
  const gt = useGT();
  const { width, fontScale } = useWindowDimensions();
  // Reserve enough space for the address without shrinking either touch target.
  const stackActions = isChorus && props.onTogglePinned && width / fontScale < 340;
  return (
    <View className={stackActions ? "shrink-0 items-center" : connectionRowStyles.actions}>
      {props.onTogglePinned ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            props.pinned
              ? gt`Unpin ${{ environment: props.label }}`
              : gt`Pin ${{ environment: props.label }}`
          }
          accessibilityState={{ selected: props.pinned === true }}
          onPress={props.onTogglePinned}
          className={connectionRowStyles.pin}
        >
          <SymbolView
            name="pin"
            size={15}
            tintColorClassName={props.pinned ? "accent-foreground" : "accent-icon-muted"}
            type="monochrome"
          />
        </Pressable>
      ) : null}
      {props.opensDetails && !stackActions ? (
        <View className="h-6 w-px bg-icon-muted opacity-60" />
      ) : null}
      <ThemedSwitch
        accessibilityLabel={gt`Enable ${{ environment: props.label }}`}
        style={{ alignSelf: "center" }}
        disabled={props.disabled}
        onValueChange={props.onValueChange}
        value={props.value}
      />
      {props.children}
    </View>
  );
}
