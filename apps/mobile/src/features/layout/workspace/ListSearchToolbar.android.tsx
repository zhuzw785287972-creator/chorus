import { mobileProduct } from "../../../lib/mobileBranding";
import { useNavigation } from "@react-navigation/native";
import { WorkspaceConnectionTitle } from "../../home/WorkspaceConnectionTitle";
import { SharedSlotTitle } from "./SharedSlotTitle";
import { openSettings } from "../../settings/settings-navigation";
import { ListSearchBar } from "./ListSearchBar";
import type { ComponentProps } from "react";

export function ListSearchToolbar(
  props: Pick<ComponentProps<typeof ListSearchBar>, "tab" | "filters" | "onRequestVisibility">,
) {
  const navigation = useNavigation();
  return (
    <ListSearchBar
      {...props}
      title={mobileProduct}
      titleContent={
        <WorkspaceConnectionTitle
          grow
          onPress={() => openSettings(navigation, "SettingsEnvironments")}
          brand={<SharedSlotTitle tab={props.tab} />}
        />
      }
    />
  );
}
