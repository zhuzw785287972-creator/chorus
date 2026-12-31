import { ModelRow } from "../threads/ThreadSettingsRows";
import { useModelFavorites } from "../threads/use-model-favorites";
import { favoriteCatalogModels } from "../threads/thread-settings-sheet-state";
import IconBolt from "@tabler/icons-react-native/IconBolt";
import IconCheck from "@tabler/icons-react-native/IconCheck";
import IconChevronDown from "@tabler/icons-react-native/IconChevronDown";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { ProviderIcon } from "../../components/ProviderIcon";
import IconCpu from "@tabler/icons-react-native/IconCpu";
import IconRefresh from "@tabler/icons-react-native/IconRefresh";
import IconSearch from "@tabler/icons-react-native/IconSearch";
import IconShieldCheck from "@tabler/icons-react-native/IconShieldCheck";
import {
  isReasoningControl,
  selectableProviderOptionChoices,
  serviceTierSpeed,
} from "@t3tools/client-runtime/model-traits";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { collaborationAccess, localGrokId } from "@t3tools/contracts/collaboration";
import type { ProviderOptionDescriptor } from "@t3tools/contracts/model";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ServerConfig } from "@t3tools/contracts/server";
import { getProviderOptionCurrentValue } from "@t3tools/shared/model";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { AppText as Text, AppTextInput, PLAIN_INPUT_CLASS_NAME } from "../../components/ui/AppText";
import { buildModelOptions, groupByProvider, type ModelOption } from "../../lib/modelOptions";
import {
  applyProviderOptionSelection,
  resolveProviderOptionDescriptors,
} from "../../lib/providerOptions";
import { ChatSheet, useChatColors } from "./ChatUI";

export function chatModels(
  gt: ReturnType<typeof useGT>,
  config: ServerConfig | null | undefined,
  current: ModelSelection | null,
  project: ProjectId | null,
) {
  const catalog = buildModelOptions(config, current, undefined, project);
  const routes: Record<string, string> = {
    auto: gt`Automatic routing`,
    workbuddy: "WorkBuddy",
    codex: "ChatGPT",
    zhipu: gt`Zhipu`,
    xiaomi: gt`Xiaomi`,
  };
  // 本机 Grok 可能只提供完整 ID，沿用同一路由的显示名，选择值始终使用原始 ID。
  const names = new Map(
    catalog
      .filter((o) => o.providerKey === "omp-local" && o.label !== o.slug)
      .map((o) => [o.slug, o.label.split(" · ")[0]]),
  );
  const options = catalog.map((o) => {
    if (o.providerKey !== localGrokId && o.providerKey !== "omp-local") return o;
    const providerLabel =
      o.providerKey === localGrokId && o.providerLabel === "Grok Build · 本机"
        ? "Grok Build"
        : o.providerLabel === "Omp Local"
          ? "OMP"
          : o.providerLabel;
    const match = /^magpie\/([^/]+)\/(.+)$/u.exec(o.slug);
    if (!match?.[1]) return { ...o, providerLabel };
    const route = match[1];
    const model = match[2];
    const shortName = o.label === o.slug ? (names.get(o.slug) ?? model) : o.label.split(" · ")[0];
    return {
      ...o,
      providerLabel,
      shortName: shortName || o.label,
      subtitle: Object.hasOwn(routes, route) ? (routes[route] ?? route) : route,
    };
  });
  const active =
    current &&
    options.find(
      (o) => o.selection.instanceId === current.instanceId && o.selection.model === current.model,
    );
  const groups = groupByProvider(
    options.filter(
      (o) =>
        !o.isUnavailable &&
        !o.isRetired &&
        !o.isHidden &&
        !o.providerUpdateRequired?.updateRequiredModels?.some((m) => m.slug === o.slug) &&
        collaborationAccess(config?.providers.find((p) => p.instanceId === o.providerKey)),
    ),
  );
  return { active, groups };
}

function nameOf(o: ModelOption) {
  return o.shortName || o.label;
}

function isFast(d: ProviderOptionDescriptor, value: unknown) {
  return (
    d.id === "serviceTier" &&
    d.type === "select" &&
    serviceTierSpeed(d.options.find((o) => o.id === value)) === "fast"
  );
}

export function useTraits(model: ModelOption | null | undefined, selection: ModelSelection | null) {
  const gt = useGT();
  const descriptors = resolveProviderOptionDescriptors({
    capabilities: model?.capabilities,
    selections: selection?.options,
  }).filter((d) => d.role !== "mode");
  const display = (d: ProviderOptionDescriptor, value: string | boolean | undefined) => {
    if (value === undefined) return gt`Default`;
    if (typeof value === "boolean") return value ? gt`On` : gt`Off`;
    if (d.id === "serviceTier") {
      if (isFast(d, value)) return gt({ context: "Chorus mobile conversation" })`Fast`;
      if (value === "default") return gt`Standard`;
    }
    if (isReasoningControl(d)) {
      switch (value) {
        case "off":
        case "none":
          return gt`Off`;
        case "auto":
          return gt`Auto`;
        case "low":
          return gt`Low`;
        case "medium":
          return gt`Medium`;
        case "high":
          return gt`High`;
        case "xhigh":
          return gt`Extra high`;
        case "max":
          return gt`Maximum`;
        case "persistent":
          return gt`Persistent`;
      }
    }
    return d.type === "select" ? (d.options.find((o) => o.id === value)?.label ?? value) : value;
  };
  const current = (d: ProviderOptionDescriptor) => getProviderOptionCurrentValue(d, selection);
  return {
    descriptors,
    display,
    current,
    summary: descriptors.map((d) => display(d, current(d))).join(" · "),
  };
}

export function CompactModel({
  owner,
  model,
  selection,
  open,
  disabled,
}: {
  owner?: string | undefined;
  model: ModelOption | null | undefined;
  selection: ModelSelection | null;
  open: () => void;
  disabled: boolean;
}) {
  const gt = useGT();
  const colors = useChatColors();
  const { summary } = useTraits(model, selection);
  const [width, setWidth] = useState(0);
  const name = model ? nameOf(model) : (selection?.model ?? gt`Choose model`);
  const origin = [model?.providerLabel ?? selection?.instanceId, model?.subtitle]
    .filter(Boolean)
    .join(" · ");
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[owner, gt`Conversation model`, origin, name, summary]
        .filter(Boolean)
        .join(" · ")}
      disabled={disabled}
      onPress={open}
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      className="min-h-[48px] min-w-0 grow shrink flex-row items-center gap-1 px-1 active:opacity-50"
      style={{ flexBasis: owner ? "auto" : 190 }}
    >
      {model && width >= 120 && (
        <ProviderIcon provider={model.providerDriver} iconUrl={model.providerIconUrl} size={14} />
      )}
      <Text numberOfLines={1} className="shrink font-t3-medium text-xs leading-4">
        {name}
      </Text>
      <IconChevronDown size={12} color={colors.sub} strokeWidth={2} />
      {summary && width >= 170 ? (
        <Text
          numberOfLines={1}
          className="ml-1 max-w-[40%] shrink-0 text-xs leading-4"
          style={{ color: colors.sub }}
        >
          {summary}
        </Text>
      ) : null}
    </Pressable>
  );
}

// 切换模型的临时选择按对话隔离。只有点击完成后才记住，不覆盖原生会话的偏好。
export type ChatModelHistory = Map<string, ReadonlyMap<string, ModelSelection>>;

export function ChatModelSheet({
  environmentId,
  roomId,
  title,
  message,
  followLabel,
  required = false,
  history,
  catalog,
  config,
  value,
  inherit,
  commit,
  close,
  busy,
}: {
  environmentId: EnvironmentId;
  roomId: string;
  title?: string;
  required?: boolean;
  message?: string;
  followLabel?: string;
  history: ChatModelHistory;
  catalog: ReturnType<typeof chatModels>;
  config: ServerConfig | null | undefined;
  value: ModelSelection | null;
  inherit: ModelSelection | null;
  commit: (selection: ModelSelection | null) => Promise<boolean>;
  close: () => void;
  busy: boolean;
}) {
  const gt = useGT();
  const colors = useChatColors();
  const [choice, setChoice] = useState(value);
  const [last, setLast] = useState(() => new Map(history.get(roomId)));
  const [browsing, setBrowsing] = useState<string>();
  const showList = browsing !== undefined;
  const [search, setSearch] = useState("");
  const selected = choice ?? inherit;
  const groups = catalog.groups;
  const { favoriteKeys, favoritesLoaded, toggleFavorite } = useModelFavorites({
    environmentId,
    cwd: null,
  });
  const group = groups.find((p) => p.providerKey === selected?.instanceId);
  const model = group?.models.find((m) => m.selection.model === selected?.model);
  const access = collaborationAccess(
    config?.providers.find((p) => p.instanceId === selected?.instanceId),
  );
  const { descriptors, display, current } = useTraits(model, selected);
  const select = (option: ModelOption) => {
    if (selected?.instanceId !== option.providerKey || selected?.model !== option.selection.model) {
      const next = last.get(option.key) ?? option.selection;
      if (selected && model)
        setLast(new Map(last).set(model.key, selected).set(model.providerKey, selected));
      setChoice(next);
    }
    setBrowsing(undefined);
    setSearch("");
  };
  const change = (d: ProviderOptionDescriptor, v: string | boolean | undefined) => {
    if (!selected || current(d) === v) return;
    const options =
      v === undefined
        ? (selected.options ?? []).filter((o) => o.id !== d.id)
        : applyProviderOptionSelection(descriptors, { id: d.id, value: v });
    if (options) setChoice({ instanceId: selected.instanceId, model: selected.model, options });
  };
  const save = async () => {
    if (busy) return;
    if (choice !== value && !(await commit(choice))) return;
    if (choice && model)
      history.set(roomId, new Map(last).set(model.key, choice).set(model.providerKey, choice));
    else history.delete(roomId);
    close();
  };
  const InheritIcon = choice ? IconRefresh : IconCheck;
  const normalize = (v: string) => v.toLowerCase().replace(/[\s.-]/gu, "");
  const terms = search.trim().split(/\s+/u).map(normalize);
  const library = groups.find((p) => p.providerKey === browsing) ?? groups[0];
  const results = showList
    ? library?.models.filter((m) =>
        terms.every((s) =>
          normalize([m.label, m.shortName, m.slug, m.subtitle].join(" ")).includes(s),
        ),
      )
    : [];
  const favorites = showList && library ? favoriteCatalogModels([library], favoriteKeys) : [];
  const favoriteTitle = gt({ context: "section heading for favorite models" })`Favorites`;
  const footer = (
    <View
      className="flex-row items-center justify-between gap-2.5 border-t px-4 pt-1 pb-1.5"
      style={{ borderColor: colors.border }}
    >
      {required ? (
        <View />
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ selected: !choice }}
          className="min-h-[48px] shrink flex-row items-center gap-1.5"
          disabled={busy}
          onPress={() => {
            setChoice(null);
            setLast(new Map());
          }}
        >
          <InheritIcon size={16} color={colors.blue} strokeWidth={2} />
          <Text className="shrink font-t3-medium text-sm" style={{ color: colors.blue }}>
            {followLabel ?? gt`Follow assistant default`}
          </Text>
        </Pressable>
      )}
      <Pressable
        accessibilityRole="button"
        className="min-h-[48px] justify-center active:opacity-60 disabled:opacity-45"
        disabled={busy || (required && !choice) || !!(choice && !model)}
        onPress={() => void save()}
      >
        <View
          className="min-h-9 min-w-20 items-center justify-center rounded-full px-4"
          style={{ backgroundColor: colors.accent }}
        >
          <Text className="font-t3-medium text-sm" style={{ color: "white" }}>{gt`Done`}</Text>
        </View>
      </Pressable>
    </View>
  );
  const searchBox = (
    <View
      className="mx-[18px] mb-2.5 min-h-[41px] flex-row items-center gap-2 rounded-[13px] px-3"
      style={{ backgroundColor: colors.soft }}
    >
      <IconSearch size={17} strokeWidth={1.8} color={colors.sub} />
      <AppTextInput
        accessibilityLabel={gt`Search models or sources`}
        placeholder={gt`Search models or sources`}
        autoCapitalize="none"
        autoCorrect={false}
        className={PLAIN_INPUT_CLASS_NAME + " flex-1 text-sm"}
        style={{ minHeight: 48 }}
        value={search}
        onChangeText={setSearch}
      />
    </View>
  );
  const info = (d: ProviderOptionDescriptor) => {
    const v = current(d);
    if (isFast(d, v)) return gt`Fast responses may increase usage.`;
    if (d.id === "reasoningEffort") {
      switch (v) {
        case "low":
          return gt`Quick responses for simple questions.`;
        case "medium":
          return gt`Balances response time and reasoning depth.`;
        case "high":
          return gt`For complex questions that need deeper analysis.`;
        case "xhigh":
          return gt`More reasoning for multi-step analysis.`;
        case "max":
          return gt`Difficult problems may take longer.`;
        case "ultra":
          return gt`Deep reasoning with automatic subtask delegation.`;
        case "persistent":
          return gt`For long-running work that needs sustained effort.`;
      }
    }
    return null;
  };
  return (
    <ChatSheet
      title={showList ? gt`Choose model` : (title ?? gt`Conversation model`)}
      heading={
        showList ? null : (
          <Pressable
            className="min-h-[48px] flex-1 flex-row items-center gap-3 pl-0.5 active:opacity-60"
            accessibilityRole="button"
            accessibilityHint={gt`Choose model`}
            disabled={busy || !groups.length}
            onPress={() => {
              setSearch("");
              setBrowsing(group?.providerKey ?? groups[0]?.providerKey);
            }}
          >
            {model ? (
              <ProviderIcon
                provider={model.providerDriver}
                iconUrl={model.providerIconUrl}
                size={31}
              />
            ) : (
              <IconCpu size={30} color={colors.sub} />
            )}
            <View className="flex-1 gap-0.5">
              <View className="flex-row items-center gap-1">
                <Text className="shrink font-t3-bold text-base leading-5">
                  {model ? nameOf(model) : (selected?.model ?? gt`Choose model`)}
                </Text>
                <IconChevronDown size={15} color={colors.sub} />
              </View>
              <Text className="text-xs" style={{ color: colors.sub }}>
                {[
                  group?.providerLabel ?? selected?.instanceId,
                  model?.subtitle,
                  title,
                  message ??
                    (title
                      ? gt`Save the profile to apply changes.`
                      : gt`Only this chat · Next turn`),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </Text>
            </View>
          </Pressable>
        )
      }
      close={close}
      back={
        showList
          ? () => {
              setBrowsing(undefined);
              setSearch("");
            }
          : undefined
      }
      height={showList ? "76%" : undefined}
      header={
        showList ? (
          <>
            {groups.length > 1 ? (
              <View
                className="mx-4 mb-2 flex-row flex-wrap rounded-2xl px-1"
                style={{ backgroundColor: colors.soft }}
              >
                {groups.map((p) => (
                  <Pressable
                    key={p.providerKey}
                    className="min-h-[48px] grow justify-center py-1"
                    style={{ flexBasis: "30%" }}
                    accessibilityRole="button"
                    accessibilityState={{ selected: p === library }}
                    onPress={() => {
                      setBrowsing(p.providerKey);
                      setSearch("");
                    }}
                  >
                    <View
                      className="min-h-9 justify-center rounded-xl px-1"
                      style={{ backgroundColor: p === library ? colors.paper : "transparent" }}
                    >
                      <Text
                        numberOfLines={2}
                        className="text-center font-t3-medium text-sm"
                        style={{ color: p === library ? colors.ink : colors.sub }}
                      >
                        {p.providerLabel}
                      </Text>
                    </View>
                  </Pressable>
                ))}
              </View>
            ) : null}
            {searchBox}
          </>
        ) : null
      }
      footer={showList ? null : footer}
    >
      {showList ? (
        <View>
          {[true, false].map((starred) => {
            const rows = results?.filter((m) => favorites.includes(m) === starred);
            if (!rows?.length) return null;
            return (
              <View key={String(starred)}>
                {starred ? (
                  <Text className="ml-3 mb-1 text-xs text-foreground-muted">{favoriteTitle}</Text>
                ) : null}
                {rows.map((m) => (
                  <ModelRow
                    key={m.key}
                    option={{ ...m, label: nameOf(m) }}
                    selected={m === model}
                    onPress={() => select(m)}
                    isFavorite={favoriteKeys.has(m.key)}
                    favoritesLoaded={favoritesLoaded}
                    onToggleFavorite={() => void toggleFavorite(m)}
                  />
                ))}
              </View>
            );
          })}
          {!results?.length ? (
            <Text className="p-4 text-foreground-muted">{gt`No matching models`}</Text>
          ) : null}
        </View>
      ) : (
        <>
          {model
            ? descriptors.map((d) => {
                const v = current(d);
                const title =
                  d.id === "serviceTier"
                    ? gt`Response speed`
                    : d.id === "thinking"
                      ? gt`Thinking level`
                      : isReasoningControl(d)
                        ? gt`Reasoning effort`
                        : d.label;
                const choices: Array<string | boolean | undefined> =
                  d.type === "select"
                    ? selectableProviderOptionChoices(d).map((o) => o.id)
                    : [false, true];
                if (
                  v === undefined ||
                  (d.type === "select" &&
                    selected?.instanceId === localGrokId &&
                    !d.options.some((o) => o.isDefault))
                )
                  choices.unshift(undefined);
                const hint = info(d);
                if (
                  isReasoningControl(d) &&
                  d.type === "select" &&
                  choices.length > 1 &&
                  choices.includes(v)
                ) {
                  return (
                    <ReasoningSlider
                      key={d.id}
                      label={title}
                      hint={hint}
                      values={choices.map((o) => display(d, o))}
                      index={choices.indexOf(v)}
                      disabled={busy}
                      select={(i) => change(d, choices[i])}
                    />
                  );
                }
                const fast = choices.find((o) => isFast(d, o));
                if (
                  choices.length === 2 &&
                  choices.includes(v) &&
                  (d.type === "boolean" || (fast !== undefined && choices.includes("default")))
                ) {
                  const label = fast !== undefined ? gt`Fast response` : title;
                  return (
                    <View key={d.id} className="min-h-12 flex-row items-center gap-2">
                      {fast !== undefined ? (
                        <IconBolt size={17} color={v === fast ? colors.blue : colors.ink} />
                      ) : null}
                      <Text className="shrink font-t3-medium text-sm">{label}</Text>
                      <Text className="flex-1 text-right text-xs" style={{ color: colors.sub }}>
                        {hint}
                      </Text>
                      <ThemedSwitch
                        accessibilityLabel={label}
                        value={v === (fast ?? true)}
                        disabled={busy}
                        onValueChange={(on) =>
                          change(d, fast === undefined ? on : on ? fast : "default")
                        }
                      />
                    </View>
                  );
                }
                return (
                  <View key={d.id} className="mt-2">
                    <Text className="mb-2.5 font-t3-medium text-[14.5px]">{title}</Text>
                    <View className="-my-[3.5px] flex-row flex-wrap gap-x-[7px]">
                      {choices.map((option) => (
                        <Pressable
                          key={String(option)}
                          accessibilityRole="button"
                          accessibilityState={{ selected: v === option }}
                          onPress={() => change(d, option)}
                          className="min-h-[48px] grow justify-center py-[3.5px]"
                          style={{ flexBasis: "22%" }}
                        >
                          <View
                            className="min-h-[35px] flex-row items-center justify-center gap-1 rounded-[11px] border px-1 py-1"
                            style={{
                              borderColor: v === option ? "#92a1ff" : "transparent",
                              backgroundColor: v === option ? colors.selected : colors.soft,
                            }}
                          >
                            {isFast(d, option) ? <IconBolt size={14} color={colors.sub} /> : null}
                            <Text
                              className="shrink text-center text-sm"
                              style={{ color: v === option ? colors.blue : colors.ink }}
                            >
                              {display(d, option)}
                            </Text>
                          </View>
                        </Pressable>
                      ))}
                    </View>
                    {hint ? (
                      <Text className="mt-2 text-[13px] leading-5" style={{ color: colors.sub }}>
                        {hint}
                      </Text>
                    ) : null}
                  </View>
                );
              })
            : null}
          {!model || !descriptors.length ? (
            <Text className="mt-4 text-[13px] leading-5" style={{ color: colors.sub }}>
              {!model
                ? gt`No available model for this selection. Check providers on your computer.`
                : gt`No reasoning options reported. The model default will be used.`}
            </Text>
          ) : null}
          {model ? (
            <View className="mt-1 flex-row items-start gap-1.5 pt-1">
              <IconShieldCheck size={16} color={colors.sub} strokeWidth={1.7} />
              <Text className="flex-1 text-xs leading-4" style={{ color: colors.sub }}>
                {access === "brief"
                  ? gt`Only text and specified files are shared. The entire project is not accessible.`
                  : gt`Project access is read-only until development is approved.`}
              </Text>
            </View>
          ) : null}
        </>
      )}
    </ChatSheet>
  );
}

function ReasoningSlider({
  label,
  hint,
  values,
  index,
  select,
  disabled,
}: {
  label: string;
  hint: string | null;
  values: readonly string[];
  index: number;
  select: (index: number) => void;
  disabled: boolean;
}) {
  const colors = useChatColors();
  const [width, setWidth] = useState(0);
  const max = values.length - 1;
  const thumb = Math.min(width / 2, Math.max(54, ...values.map((v) => v.length * 8 + 12)));
  const left = ((width - thumb) * index) / max;
  const move = (i: number) => {
    const next = Math.max(0, Math.min(max, i));
    if (!disabled && next !== index) select(next);
  };
  const adjust = (x: number) => {
    if (width > thumb) move(Math.round(((x - thumb / 2) * max) / (width - thumb)));
  };
  return (
    <View className="pt-1">
      <View className="flex-row items-center gap-3">
        <Text className="font-t3-medium text-sm">{label}</Text>
        {hint ? (
          <Text className="flex-1 text-right text-xs" style={{ color: colors.sub }}>
            {hint}
          </Text>
        ) : null}
      </View>
      <View
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={label}
        accessibilityValue={{ min: 0, max, now: index, text: values[index] ?? "" }}
        accessibilityState={{ disabled }}
        accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
        onAccessibilityAction={({ nativeEvent }) => {
          if (nativeEvent.actionName === "increment") move(index + 1);
          if (nativeEvent.actionName === "decrement") move(index - 1);
        }}
        className="mt-0.5 h-[52px] justify-center"
        onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
        onStartShouldSetResponder={() => !disabled}
        onResponderGrant={(e) => adjust(e.nativeEvent.locationX)}
        onResponderMove={(e) => adjust(e.nativeEvent.locationX)}
      >
        <View
          pointerEvents="none"
          className="h-1.5 justify-center rounded-full"
          style={{ backgroundColor: colors.border }}
        >
          <View
            className="absolute h-1.5 rounded-full"
            style={{ backgroundColor: colors.accent, width: left + thumb / 2 }}
          />
          <View
            className="h-8 items-center justify-center rounded-full border-2"
            style={{
              left,
              width: thumb,
              borderColor: colors.paper,
              backgroundColor: colors.accent,
              boxShadow: "0 2px 5px #384af225",
            }}
          >
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              className="font-t3-medium text-[13px] text-white"
            >
              {values[index]}
            </Text>
          </View>
        </View>
      </View>
    </View>
  );
}
