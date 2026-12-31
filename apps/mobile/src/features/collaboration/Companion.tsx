import { Image } from "expo-image";
import { View } from "react-native";
import Svg, { Circle, Ellipse, G, Path } from "react-native-svg";

export function Companion({
  size,
  mood = "ready",
}: {
  size: number;
  mood?: "ready" | "busy" | "done" | undefined;
}) {
  const happy = mood === "done";
  return (
    <View
      accessible={false}
      pointerEvents="none"
      style={{ width: size, height: (size * 132) / 140 }}
    >
      <Image
        source={require("../../../assets/companion.svg")}
        contentFit="contain"
        style={{ position: "absolute", inset: 0 }}
      />
      <Svg width="100%" height="100%" viewBox="0 0 140 132" fill="none">
        {happy ? (
          <Path
            d="M43 65q6-13 13 0m28 0q6-13 13 0"
            stroke="#122248"
            strokeWidth={4.6}
            strokeLinecap="round"
          />
        ) : (
          [50, 90].map((x) => (
            <G key={x} x={x} y={62}>
              <Ellipse rx={5.1} ry={7.3} fill="#142440" />
              <Circle cx={-1.5} cy={-3.5} r={1.65} fill="#fff" />
              <Circle cx={1.7} cy={3.8} r={1.1} fill="#81c4ff" />
            </G>
          ))
        )}
        {mood === "busy" ? (
          <Ellipse cx={70} cy={74} rx={3.25} ry={3.7} fill="#152956" />
        ) : happy ? (
          <G>
            <Path d="M63 71Q70 73 77 71C76 84 64 84 63 71Z" fill="#17284c" />
            <Path d="M66 78q4-3.8 8 0q-4 5-8 0" fill="#fd918f" />
          </G>
        ) : (
          <Path d="M65 72Q70 79 75 72" stroke="#19294c" strokeWidth={3.1} strokeLinecap="round" />
        )}
      </Svg>
    </View>
  );
}
