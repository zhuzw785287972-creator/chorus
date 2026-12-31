import { useNavigation } from "@react-navigation/native";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { Image } from "expo-image";
import { useGT } from "gt-react-native";
import { View } from "react-native";
import { T3_CODE_BRAND_MARK_SOURCE } from "../../components/brandAssets";
import { ListRow } from "../../components/ui/ListRow";
import { isChorus } from "../../lib/mobileBranding";
import type { HomeListFilterMenuEnvironment } from "../home/home-list-filter-menu";

export function CollaborationEntry(props: {
  readonly environments: readonly HomeListFilterMenuEnvironment[];
  readonly selected: EnvironmentId | null;
}) {
  const navigation = useNavigation();
  const gt = useGT();
  if (!isChorus) return null;
  const host =
    props.environments.find((e) => e.environmentId === props.selected) ??
    (props.environments.length === 1 ? props.environments[0] : undefined);
  return (
    <View className="mx-3 my-2 overflow-hidden rounded-2xl bg-grouped-card">
      <ListRow
        leading={<Image source={T3_CODE_BRAND_MARK_SOURCE} style={{ width: 30, height: 30 }} />}
        label={gt`Assistant & group chats`}
        detail={host?.label ?? gt`Choose a computer`}
        onPress={() =>
          navigation.navigate("Collaboration", host ? { environmentId: host.environmentId } : {})
        }
      />
    </View>
  );
}
