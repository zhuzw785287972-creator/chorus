import { use } from "react";
import { useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { conversationLayout } from "../../lib/layout";
import { useNativeLayoutMetrics } from "../../native/native-layout-metrics";
import { WindowHingeContext } from "../../native/window-hinge-context";

export function useConversationLayout() {
  const window = useWindowDimensions();
  const metrics = useNativeLayoutMetrics();
  const hinge =
    use(WindowHingeContext) ??
    metrics?.reservedRegions.find(
      (region) => region.kind === "division" && region.height >= window.height / 2,
    );
  return conversationLayout(window, useSafeAreaInsets(), hinge ?? null);
}
