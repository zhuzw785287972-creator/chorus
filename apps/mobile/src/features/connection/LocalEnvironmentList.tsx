import { MOBILE_SHAPE } from "../../lib/designTokens";
import { T } from "gt-react-native";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ComponentProps } from "react";
import { View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { ConnectionEnvironmentRow } from "./ConnectionEnvironmentRow";

type EnvironmentRowProps = ComponentProps<typeof ConnectionEnvironmentRow>;

export function LocalEnvironmentList({
  environments,
  expandedId,
  onToggle,
  draftUrls,
  ...rowActions
}: Pick<
  EnvironmentRowProps,
  | "onDraftUrlChange"
  | "onReconnect"
  | "onRemove"
  | "onSetEnabled"
  | "onSetPinned"
  | "onUpdate"
  | "opensDetails"
> & {
  readonly environments: ReadonlyArray<EnvironmentRowProps["environment"]>;
  readonly expandedId: EnvironmentId | null;
  readonly onToggle: (environmentId: EnvironmentId) => void;
  readonly draftUrls?: Readonly<Partial<Record<EnvironmentId, string>>>;
}) {
  if (environments.length === 0) {
    return (
      <View
        collapsable={false}
        style={{ borderRadius: MOBILE_SHAPE.card }}
        className="items-center gap-3 bg-grouped-card px-6 py-8"
      >
        <View className="h-12 w-12 items-center justify-center rounded-[16px] bg-subtle">
          <SymbolView
            name="point.3.connected.trianglepath.dotted"
            size={20}
            tintColorClassName="accent-icon-muted"
            type="monochrome"
          />
        </View>
        <Text className="text-center text-sm leading-normal text-foreground-muted">
          <T>No environments connected yet.</T>
          {"\n"}
          <T>
            Tap <Text className="font-t3-bold text-foreground">+</Text> to add one.
          </T>
        </Text>
      </View>
    );
  }

  return (
    <View
      collapsable={false}
      style={{ borderRadius: MOBILE_SHAPE.card }}
      className="overflow-hidden bg-grouped-card"
    >
      {environments.map((environment) => (
        <View key={environment.environmentId} collapsable={false}>
          <ConnectionEnvironmentRow
            environment={environment}
            expanded={expandedId === environment.environmentId}
            draftUrl={draftUrls?.[environment.environmentId]}
            onToggle={() => onToggle(environment.environmentId)}
            {...rowActions}
          />
        </View>
      ))}
    </View>
  );
}
