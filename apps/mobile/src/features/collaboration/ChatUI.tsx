import type { BlurViewProps } from "expo-blur";
import { GlassBackdrop } from "../../components/ui/GlassBackdrop";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { themeColorWithAlpha } from "../../lib/mobileTheme";
import { useConversationLayout } from "../layout/useConversationLayout";
import { Companion } from "./Companion";
import { chorusPalette } from "../../lib/chorusPalette";
import IconChevronLeft from "@tabler/icons-react-native/IconChevronLeft";
import IconChevronRight from "@tabler/icons-react-native/IconChevronRight";
import IconX from "@tabler/icons-react-native/IconX";
import { defaultFace } from "@t3tools/client-runtime/collaboration-chat";
import type { Profile } from "@t3tools/contracts/collaboration";
import { Image } from "expo-image";
import { useGT } from "gt-react-native";
import { formatMessageTimestamp } from "@t3tools/shared/messageTimestamp";
import { DEFAULT_MOBILE_THEME_ID, themeColorWithContrast } from "../../lib/mobileTheme";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import {
  Platform,
  type DimensionValue,
  type LayoutChangeEvent,
  type ScrollViewProps,
  type ScrollViewInstance,
  Pressable,
  ScrollView,
  View,
  useWindowDimensions,
} from "react-native";
import {
  GestureDetector,
  GestureHandlerRootView,
  usePanGesture,
} from "react-native-gesture-handler";
import { KeyboardAvoidingView, useKeyboardState } from "react-native-keyboard-controller";
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { T3_CODE_BRAND_MARK_SOURCE } from "../../components/brandAssets";
import { AppText as Text } from "../../components/ui/AppText";
import { WindowOverlay } from "../../components/ui/WindowOverlay";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";

export const ConversationBackdrop = createContext<BlurViewProps["blurTarget"]>(undefined);
export const ChatClock = createContext(formatMessageTimestamp);
export function useChatClock() {
  const format = useContext(ChatClock);
  return (at: string) => format(at, Date.parse(at));
}

export function useChatColors() {
  const { themeId, themeAppearance, themeVariables } = useAppearancePreferences();
  if (themeId !== DEFAULT_MOBILE_THEME_ID) {
    const v = themeVariables;
    const paper = v["--color-screen"];
    const ink = v["--color-foreground"];
    const blue = v["--color-md-link"];
    return {
      paper,
      raised: v["--color-card"],
      ink,
      sub: v["--color-foreground-muted"],
      soft: v["--color-card-alt"],
      border: v["--color-border"],
      blue,
      selected: v["--color-thread-selected"],
      bubble: v["--color-user-bubble"],
      panel: v["--color-drawer"],
      input: v["--color-input"],
      accent: themeColorWithContrast(blue, "#ffffff"),
      table: v["--color-md-code-bg"],
      pass: v["--color-update-foreground"],
      fail: v["--color-danger-foreground"],
    };
  }
  const dark = themeAppearance === "dark";
  const palette = chorusPalette(dark);
  return {
    ...palette,
    selected: dark ? "#262d44" : "#eff3ff",
    input: palette.soft,
    table: palette.panel,
    pass: dark ? "#79cfae" : "#227458",
    fail: dark ? "#ff908a" : "#bc3636",
  };
}

const images = [
  T3_CODE_BRAND_MARK_SOURCE,
  require("../../../../web/src/components/collaboration/avatars/penguin.svg"),
  require("../../../../web/src/components/collaboration/avatars/crab.svg"),
  require("../../../../web/src/components/collaboration/avatars/cat.svg"),
  require("../../../../web/src/components/collaboration/avatars/fox.svg"),
  require("../../../../web/src/components/collaboration/avatars/owl.svg"),
  require("../../../../web/src/components/collaboration/avatars/bear.svg"),
  require("../../../../web/src/components/collaboration/avatars/rabbit.svg"),
  require("../../../../web/src/components/collaboration/avatars/raccoon.svg"),
];

export function Face({
  person,
  size,
  logo = false,
  mood,
}: {
  person?: Profile | undefined;
  size: number;
  logo?: boolean;
  mood?: "ready" | "busy" | "done" | undefined;
}) {
  const id = !logo && person ? defaultFace(person) : 1;
  const custom = !logo && person?.avatarImage;
  if (!custom && !logo && id === 1 && person?.lead) return <Companion size={size} mood={mood} />;
  return (
    <View
      style={{ width: size, height: size, borderRadius: logo ? 0 : size / 2, overflow: "hidden" }}
    >
      <Image
        source={custom ? { uri: custom } : images[id - 1]}
        contentFit="cover"
        accessible={false}
        style={{
          width: size,
          height: size,
          transform: [{ scale: !logo && !custom && id === 1 ? 1.2 : 1 }],
        }}
      />
    </View>
  );
}

export function Faces({ people, size = 25 }: { people: readonly Profile[]; size?: number }) {
  const colors = useChatColors();
  return (
    <View className="flex-row items-center">
      {people.slice(0, 3).map((p, i) => (
        <View
          key={p.id}
          style={{
            marginLeft: i ? (size === 25 ? -10 : -7) : 0,
            backgroundColor: colors.paper,
            padding: 1.5,
            borderRadius: size,
          }}
        >
          <Face person={p} size={size} />
        </View>
      ))}
    </View>
  );
}

export function ChatGlass({
  children,
  composer,
  toolbar,
  focus,
  target,
}: {
  target?: BlurViewProps["blurTarget"];
  children: ReactNode;
  composer?: boolean;
  toolbar?: boolean;
  focus?: boolean;
}) {
  const colors = useChatColors();
  const { themeAppearance } = useAppearancePreferences();
  const dark = themeAppearance === "dark";
  const glass = (
    <GlassSurface
      chrome="none"
      pointerEvents={toolbar ? "none" : "auto"}
      blurTarget={target}
      tintColor={null}
      fallbackColor={themeColorWithAlpha(colors.raised, dark ? 0.88 : 0.8)}
      style={{
        ...(toolbar && { position: "absolute", inset: 4 }),
        flexDirection: composer ? "column" : "row",
        alignItems: composer ? "stretch" : "center",
        borderRadius: composer ? 24 : 30,
        borderWidth: 1,
        borderColor: focus ? colors.blue : themeColorWithAlpha(colors.ink, dark ? 0.14 : 0.12),
        paddingHorizontal: composer ? 3 : 0,
        boxShadow: dark
          ? "0 2px 8px #00000028, inset 0 1px 1px #ffffff10"
          : "0 2px 8px #14161c0d, inset 0 1px 1px #ffffffd9",
      }}
    >
      {toolbar ? null : children}
    </GlassSurface>
  );
  // 玻璃底板内缩，按钮保留完整的触控区域。
  return toolbar ? (
    <View className="-m-1 flex-row">
      {glass}
      {children}
    </View>
  ) : (
    glass
  );
}

export function ChatButton({
  label,
  compact = false,
  onLongPress,
  onPress,
  children,
  disabled,
}: {
  label: string;
  onPress: () => void;
  children: ReactNode;
  compact?: boolean;
  disabled?: boolean;
  onLongPress?: (() => void) | undefined;
}) {
  return (
    <Pressable
      onLongPress={onLongPress}
      accessibilityLabel={label}
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      hitSlop={compact ? 5 : undefined}
      style={{ width: 48, minWidth: 38, height: 48, flexShrink: compact ? 4 : 0 }}
      className="items-center justify-center rounded-full active:opacity-50"
    >
      {children}
    </Pressable>
  );
}

export function Action({
  label,
  onPress,
  primary = false,
  compact = false,
  disabled,
  icon,
  flex,
}: {
  label: string;
  onPress: () => void;
  primary?: boolean;
  compact?: boolean;
  disabled?: boolean;
  icon?: ReactNode;
  flex?: number;
}) {
  const colors = useChatColors();
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      className="min-h-[48px] justify-center active:opacity-70"
      style={{ flex, opacity: disabled ? 0.55 : 1 }}
    >
      <View
        className="flex-row items-center justify-center gap-1 rounded-full py-2"
        style={{
          backgroundColor: primary ? colors.accent : compact ? colors.raised : colors.soft,
          minHeight: compact ? 38 : flex ? 46 : 42,
          paddingHorizontal: compact ? 6 : flex ? 10 : 17,
          ...(compact && {
            borderRadius: 12,
            borderWidth: 1,
            borderColor: primary ? colors.accent : colors.border,
          }),
        }}
      >
        {icon}
        <Text
          className="shrink text-center font-t3-medium"
          style={{
            fontSize: compact ? 13.5 : flex ? 15.5 : 14.5,
            color: primary ? "white" : colors.ink,
          }}
        >
          {label}
        </Text>
      </View>
    </Pressable>
  );
}

export function ChatRow({
  icon,
  label,
  detail,
  description,
  onPress,
  disabled,
  arrow = true,
  destructive = false,
}: {
  icon?: ReactNode;
  label: string;
  detail?: string | undefined;
  description?: string | undefined;
  onPress?: () => void;
  disabled?: boolean;
  arrow?: boolean;
  destructive?: boolean;
}) {
  const colors = useChatColors();
  return (
    <Pressable
      accessibilityRole={onPress ? "button" : undefined}
      disabled={!onPress || disabled}
      onPress={onPress}
      style={{
        opacity: disabled ? 0.5 : 1,
        borderBottomWidth: description ? 0 : 0.5,
        borderColor: colors.input,
      }}
      className="min-h-[51px] flex-row items-center gap-3 px-1.5 py-3.5 active:opacity-60"
    >
      {icon}
      {description ? (
        <View className="flex-1 gap-1.5">
          <Text className="font-t3-bold text-[15px]">{label}</Text>
          <Text
            className="text-[13.5px] leading-[20px]"
            numberOfLines={2}
            style={{ color: colors.sub }}
          >
            {description}
          </Text>
        </View>
      ) : (
        <Text
          className="flex-1 text-[15.5px]"
          style={destructive ? { color: colors.fail } : undefined}
        >
          {label}
        </Text>
      )}
      {detail ? (
        <Text className="max-w-[46%] text-right text-[13px]" style={{ color: colors.sub }}>
          {detail}
        </Text>
      ) : null}
      {onPress && arrow ? (
        <IconChevronRight size={15} strokeWidth={1.8} color={colors.sub} />
      ) : null}
    </Pressable>
  );
}

export function useDrawerSwipe(open: boolean, toggle: () => void) {
  // 横滑一旦识别就取消列表项的点击，避免收起侧栏时误切会话。
  return usePanGesture({
    // Keep list rows free for the configured swipe actions.
    hitSlop: open ? { top: 0, height: 80 } : 0,
    activeOffsetX: [-12, 12],
    failOffsetY: [-14, 14],
    maxPointers: 1,
    onDeactivate: (event) => {
      const x = event.translationX * (open ? -1 : 1);
      if (!event.canceled && x > 65 && Math.abs(event.translationY) < x * 0.55) runOnJS(toggle)();
    },
  });
}

// 同一层里切换详情与列表，让返回键先收起当前面板。
export function ChatLayer({
  floating = false,
  children,
  close,
  drawer = false,
  avoidKeyboard = true,
  work,
  dockWidth,
  height,
}: {
  children: ReactNode;
  close: () => void;
  drawer?: boolean;
  avoidKeyboard?: boolean;
  work?: boolean | undefined;
  dockWidth?: number | undefined;
  floating?: boolean | undefined;
  height?: DimensionValue | undefined;
}) {
  const gt = useGT();
  const colors = useChatColors();
  const insets = useSafeAreaInsets();
  const keyboardVisible = useKeyboardState((state) => avoidKeyboard && state.isVisible);
  const swipe = useDrawerSwipe(true, close);
  const { height: windowHeight, width: windowWidth } = useWindowDimensions();
  const layout = useConversationLayout();
  const background = useContext(ConversationBackdrop);
  const blur =
    Platform.OS === "ios" ||
    (Platform.OS === "android" && background && Number(Platform.Version) >= 31);
  const dim = blur ? <GlassBackdrop blurTarget={background} fallbackColor="#11121826" /> : null;
  const inset = keyboardVisible ? 8 : insets.bottom + 8;
  const paneWidth = windowWidth - layout.detailLeft - layout.right;
  const lens =
    blur && !drawer && !dockWidth && (work || floating) ? (
      <GlassBackdrop
        lens
        blurTarget={background}
        fallbackColor={themeColorWithAlpha(colors.raised, 0.84)}
      />
    ) : null;
  const sheet = {
    borderRadius: 25,
    marginHorizontal: 8,
    marginBottom: inset,
    overflow: "hidden" as const,
    borderWidth: 1,
    borderColor: themeColorWithAlpha(colors.ink, 0.08),
    backgroundColor: lens ? "transparent" : themeColorWithAlpha(colors.raised, blur ? 0.89 : 1),
    boxShadow: "0 6px 22px #0000001c, inset 0 1px 1px #ffffff2b",
  };
  const offset = useSharedValue(drawer ? -334 : windowHeight);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- 挂载后启动原生位移动画，避免 Android 弹窗错过布局入场回调时内容停在屏幕外。
  useEffect(() => {
    offset.set(withTiming(0, { duration: drawer ? 210 : 200 }));
  }, [drawer, offset]);
  const slide = useAnimatedStyle(() => ({
    transform: drawer ? [{ translateX: offset.get() }] : [{ translateY: offset.get() }],
  }));
  if (drawer && dockWidth) {
    return (
      <View
        style={{
          width: dockWidth,
          backgroundColor: colors.panel,
          borderRightColor: colors.border,
          borderRightWidth: 1,
          paddingTop: insets.top,
          paddingHorizontal: 10,
        }}
      >
        <View style={{ flex: 1, paddingBottom: keyboardVisible ? 5 : Math.max(insets.bottom, 5) }}>
          {children}
        </View>
      </View>
    );
  }

  // Keep WorkReply mounted when the window moves between sheet and split layouts.
  if (work) {
    return (
      <View
        accessibilityViewIsModal={!dockWidth}
        onAccessibilityEscape={close}
        style={
          dockWidth
            ? { width: dockWidth }
            : {
                position: "absolute",
                inset: 0,
                justifyContent: "flex-end",
                paddingTop: insets.top + 6,
              }
        }
      >
        <Pressable
          accessibilityLabel={gt`Close panel`}
          accessibilityRole="button"
          onPress={close}
          style={{
            position: "absolute",
            inset: 0,
            backgroundColor: blur ? "transparent" : "#14151a33",
            display: dockWidth ? "none" : "flex",
          }}
        >
          {!dockWidth && dim}
        </Pressable>
        <Animated.View
          style={[
            !dockWidth && slide,
            { paddingBottom: dockWidth && !keyboardVisible ? Math.max(insets.bottom, 8) : 7 },
            dockWidth
              ? {
                  flex: 1,
                  backgroundColor: colors.panel,
                  borderLeftColor: colors.border,
                  borderLeftWidth: 1,
                  paddingTop: insets.top,
                }
              : { ...sheet, height, flexShrink: 1, maxHeight: "97%" },
          ]}
        >
          {lens}
          {children}
        </Animated.View>
      </View>
    );
  }
  return (
    <WindowOverlay background={dim} onRequestClose={close}>
      <GestureHandlerRootView className="flex-1">
        <KeyboardAvoidingView
          enabled={avoidKeyboard}
          behavior="padding"
          className="flex-1 justify-end"
          style={{ backgroundColor: blur ? "transparent" : "#14151a33", paddingTop: insets.top }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={drawer ? gt`Close conversation list` : gt`Close panel`}
            onPress={close}
            className="absolute inset-0"
          />
          {drawer ? (
            <GestureDetector gesture={swipe}>
              <Animated.View
                style={[
                  slide,
                  {
                    flex: 1,
                    width: "85%",
                    maxWidth: 334,
                    backgroundColor: themeColorWithAlpha(colors.panel, blur ? 0.92 : 1),
                    marginTop: -insets.top,
                    paddingTop: Math.max(insets.top, 8),
                    paddingBottom: keyboardVisible ? 9 : Math.max(insets.bottom, 9),
                    paddingHorizontal: 13,
                    borderTopRightRadius: 26,
                    borderBottomRightRadius: 26,
                  },
                ]}
              >
                {/* 浮动侧栏不在聊天窗口的模糊范围内，内部菜单使用实色背景。 */}
                <ConversationBackdrop.Provider value={undefined}>
                  {children}
                </ConversationBackdrop.Provider>
              </Animated.View>
            </GestureDetector>
          ) : (
            <Animated.View
              style={[
                slide,
                {
                  ...sheet,
                  height,
                  maxHeight: "92%",
                  paddingBottom: floating ? 0 : 8,
                  width: Math.min(floating ? 424 : 457, paneWidth - 16),
                  alignSelf: "center",
                  marginLeft: layout.detailLeft + 8,
                  marginRight: layout.right + 8,
                },
              ]}
            >
              {lens}
              {children}
            </Animated.View>
          )}
        </KeyboardAvoidingView>
      </GestureHandlerRootView>
    </WindowOverlay>
  );
}

// 群聊和工作会话共用定位规则。键盘或内容变高后仍跟随最新消息，手动上翻则保留位置。
export function useConversationScroll(hasAnchor: boolean) {
  const list = useRef<ScrollViewInstance>(null);
  const locating = useRef(hasAnchor);
  const layout = useRef({ viewport: 0, height: 0, y: -1 });
  const follow = useRef(!hasAnchor);
  const [atEnd, setAtEnd] = useState(!hasAnchor);
  const latest = () => {
    locating.current = false;
    follow.current = true;
    setAtEnd(true);
    requestAnimationFrame(() => {
      if (follow.current) list.current?.scrollToEnd({ animated: false });
    });
  };
  const position = () => {
    if (follow.current) return latest();
    const { viewport, height, y } = layout.current;
    if (!locating.current || !viewport || !height || y < 0) return;
    locating.current = false;
    if (y + viewport >= height - 48) return latest();
    list.current?.scrollTo({ y, animated: false });
  };
  const pause = () => {
    locating.current = false;
    follow.current = false;
  };
  const anchor = ({ nativeEvent }: LayoutChangeEvent) => {
    layout.current.y = nativeEvent.layout.y;
    position();
  };
  const scroll = {
    ref: list,
    onScrollBeginDrag: pause,
    onScroll: ({ nativeEvent }) => {
      const { layoutMeasurement, contentOffset, contentSize } = nativeEvent;
      const bottom = contentOffset.y + layoutMeasurement.height >= contentSize.height - 48;
      if (locating.current) return;
      if (bottom) follow.current = true;
      setAtEnd(bottom);
    },
    scrollEventThrottle: 64,
    onContentSizeChange: (_, height) => {
      layout.current.height = height;
      position();
    },
    onLayout: ({ nativeEvent }) => {
      layout.current.viewport = nativeEvent.layout.height;
      position();
    },
  } satisfies ScrollViewProps & { ref: typeof list };
  return { scroll, anchor, atEnd, latest, pause };
}

export function ChatSheet({
  dockWidth,
  work,
  scroll,
  heading,
  title,
  close,
  back,
  children,
  footer,
  header,
  height,
}: {
  title: string;
  dockWidth?: number | undefined;
  work?: boolean;
  heading?: ReactNode;
  scroll?: ReturnType<typeof useConversationScroll>["scroll"];
  close: () => void;
  back?: (() => void) | undefined;
  children: ReactNode;
  footer?: ReactNode;
  header?: ReactNode;
  height?: DimensionValue | undefined;
}) {
  const gt = useGT();
  const colors = useChatColors();
  const { width } = useWindowDimensions();
  return (
    <ChatLayer
      close={back ?? close}
      height={height}
      floating={!!heading}
      work={work}
      dockWidth={dockWidth}
    >
      {heading ? (
        <View className="flex-row items-center gap-1 pl-5 pr-2 py-3">
          {heading}
          <ChatButton label={gt`Close`} onPress={close}>
            <View
              className="size-7 items-center justify-center rounded-full"
              style={{ backgroundColor: colors.soft }}
            >
              <IconX size={17} color={colors.sub} strokeWidth={2} />
            </View>
          </ChatButton>
        </View>
      ) : (
        <>
          <View
            className="mt-[7px] mb-1 h-[4.5px] w-[35px] self-center rounded-full bg-[#b2b2b4]"
            style={dockWidth ? { display: "none" } : undefined}
          />
          <View
            className="min-h-[51px] flex-row items-center justify-between px-2"
            style={
              dockWidth
                ? { minHeight: 56, borderBottomWidth: 1, borderColor: colors.border }
                : undefined
            }
          >
            {back ? (
              <ChatButton label={gt`Back`} onPress={back}>
                <IconChevronLeft size={22} color={colors.ink} strokeWidth={1.8} />
              </ChatButton>
            ) : (
              <View className="w-[48px]" />
            )}
            <Text
              accessibilityRole="header"
              numberOfLines={2}
              className="flex-1 text-center font-t3-bold text-[17px]"
            >
              {title}
            </Text>
            <ChatButton label={gt`Close`} onPress={close}>
              <IconX size={19} color={colors.ink} strokeWidth={1.8} />
            </ChatButton>
          </View>
        </>
      )}
      {header}
      <ScrollView
        {...scroll}
        keyboardShouldPersistTaps="handled"
        className={dockWidth ? "flex-1" : "shrink"}
        contentContainerStyle={{
          paddingHorizontal: dockWidth || width < 370 ? 14 : 20,
          paddingBottom: footer ? 12 : 22,
        }}
      >
        {children}
      </ScrollView>
      {footer}
    </ChatLayer>
  );
}
