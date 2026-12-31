import { StackActions, useNavigation } from "@react-navigation/native";
import { supervisorId } from "@t3tools/contracts/collaboration";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT, useMessages } from "gt-react-native";
import { Platform, View } from "react-native";
import { AuthAccessWriteScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import { resetRootStack } from "../../lib/root-stack-reset";
import { useEnvironments } from "../../state/environments";
import { useEnvironmentServerConfig } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useConversationLayout } from "../layout/useConversationLayout";
import { SettingsAppearanceRouteScreen } from "../settings/SettingsAppearanceRouteScreen";
import { collaborationHost } from "./collaborationHost";
import { Face } from "./ChatUI";
import { chatModels } from "./ChatModel";
import { IssuesScreen } from "../issues/IssuesScreen";
import { PullRequestsScreen } from "../pull-requests/PullRequestsScreen";
import {
  AdaptiveWorkspaceContext,
  useAdaptiveWorkspaceLayout,
} from "../layout/adaptive-workspace-context";
import { WorkspaceTabsProvider } from "../layout/workspace/WorkspaceTabsContext";
import { ListSearchBar } from "../layout/workspace/ListSearchBar";
import {
  enabledNavigationTabs,
  type SharedSlotTab,
} from "../layout/workspace/navigation-tab-order";
import { NAVIGATION_TAB_ICONS, WORKSPACE_TAB_LABELS } from "../layout/workspace/navigation-tabs";
import { SettingsListScreen, type SettingsListSection } from "../settings/SettingsRouteScreen";
import { useChatPreferences } from "./useChatPreferences";
import type { Params } from "./chatTypes";

type ChatSettingsProps = {
  environmentId: EnvironmentId;
  room?: string | undefined;
  computer: string;
  relay: boolean;
  connected: boolean;
};

export function ChatSettings(props: ChatSettingsProps) {
  const { split } = useConversationLayout();
  if (Platform.OS === "android" && split) return <SettingsAppearanceRouteScreen />;
  return <ChatSettingsList {...props} />;
}

export function ChatSettingsSidebar({
  environmentId,
  room,
  page,
  index,
}: {
  environmentId: string;
  room?: string | undefined;
  page?: string | undefined;
  index: number;
}) {
  const { environments } = useEnvironments();
  const host = collaborationHost(environments, environmentId, undefined);
  if (!host) return null;
  return (
    <ChatSettingsList
      environmentId={host.environmentId}
      room={room}
      computer={host.label}
      connected={host.connection.phase === "connected"}
      relay={host.relayManaged}
      sidebar={{ index, selected: page ?? "SettingsAppearance" }}
    />
  );
}

function ChatSettingsList({
  environmentId,
  room,
  computer,
  relay,
  connected,
  sidebar,
}: ChatSettingsProps & {
  sidebar?: { index: number; selected: string };
}) {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const open = (params: Params) =>
    navigation.dispatch(StackActions.push("Collaboration", { environmentId, ...params }));
  const saved = useChatPreferences();
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const access = useEnvironmentScope(environmentId, AuthAccessWriteScope);
  const config = useEnvironmentServerConfig(environmentId);
  const query = useEnvironmentQuery(
    canRead && access
      ? serverEnvironment.collaborationLive({
          environmentId,
          input: { room: room ?? "", window: {} },
        })
      : null,
  );
  const profiles = canRead && access ? query.data?.profiles : undefined;
  const assistant = profiles?.find((p) => p.id === supervisorId);
  const provider = assistant?.model
    ? chatModels(gt, config, assistant.model, null).active?.providerLabel
    : undefined;
  const shortcuts: SettingsListSection["rows"] = enabledNavigationTabs(
    saved?.navigationTabOrder,
    saved?.hiddenNavigationTabs,
  ).flatMap((tab): SettingsListSection["rows"] => {
    if (tab === "threads" || tab === "workflows") return [];
    const row = { id: tab, icon: NAVIGATION_TAB_ICONS[tab], label: m(WORKSPACE_TAB_LABELS[tab]) };
    return tab === "usage"
      ? [{ ...row, target: "SettingsUsage" }]
      : [{ ...row, onPress: () => open({ panel: tab }) }];
  });
  const leading: SettingsListSection[] = [
    {
      title: gt`Assistant & collaboration`,
      rows: [
        {
          id: "assistant",
          leading: <Face person={assistant} size={24} />,
          label: gt`Assistant settings`,
          ...(!sidebar && provider && { value: provider, valuePosition: "trailing" as const }),
          terms: ["SOUL", gt`Avatar`, gt`Version history`],
          onPress: () => open({ panel: "edit", person: supervisorId }),
        },
        {
          id: "people",
          icon: "person.2",
          label: gt`Manage agents`,
          ...(!sidebar &&
            profiles && {
              value: String(profiles.filter((p) => !p.lead).length),
              valuePosition: "trailing" as const,
            }),
          terms: [gt`Tags`, gt`Autonomous delegation`],
          onPress: () => open({ panel: "people" }),
        },
      ],
    },
    {
      title: gt`Chats`,
      rows: [
        {
          id: "archived",
          icon: "archivebox",
          label: gt`Archived chats`,
          onPress: () => open({ panel: "archived" }),
        },
        { id: "trash", icon: "trash", label: gt`Trash`, onPress: () => open({ panel: "trash" }) },
      ],
    },
    ...(shortcuts.length ? [{ rows: shortcuts }] : []),
  ];
  const address = [
    computer,
    relay ? "T3 Connect" : null,
    connected ? gt`Connected` : gt`Reconnecting to the computer…`,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <WorkspaceTabsProvider settingsOpen>
      <SettingsListScreen
        sidebar={!!sidebar}
        selected={sidebar?.selected ?? null}
        leading={leading}
        computer={address}
        computerLabel={computer}
        connected={connected}
        {...(sidebar && {
          onSelect: (name) =>
            resetRootStack(navigation, (state) => ({
              ...state,
              routes:
                name === "SettingsAppearance"
                  ? state.routes.slice(0, sidebar.index + 1)
                  : [...state.routes.slice(0, sidebar.index + 1), { name }],
              index: name === "SettingsAppearance" ? sidebar.index : sidebar.index + 1,
            })),
          onBack: () =>
            sidebar.index === 0
              ? navigation.goBack()
              : resetRootStack(navigation, (state) => ({
                  ...state,
                  routes: state.routes.slice(0, sidebar.index),
                  index: sidebar.index - 1,
                })),
        })}
      />
    </WorkspaceTabsProvider>
  );
}

export function ChatRepository({ tab }: { tab: SharedSlotTab }) {
  const navigation = useNavigation();
  const layout = useAdaptiveWorkspaceLayout();
  const messages = useMessages();
  const List = tab === "issues" ? IssuesScreen : PullRequestsScreen;
  // 从群聊逐级进入详情，返回时保留列表和群聊的草稿。
  return (
    <AdaptiveWorkspaceContext
      value={{
        ...layout,
        selectDetail: (detail, sheet) => {
          navigation.dispatch(StackActions.push(detail.name, detail.params));
          if (sheet) navigation.dispatch(StackActions.push(sheet.name, sheet.params));
        },
      }}
    >
      <WorkspaceTabsProvider initialTab={tab}>
        <View className="flex-1 bg-screen">
          <List
            renderFrame={(filters, list) => (
              <>
                <ListSearchBar
                  tab={tab}
                  filters={filters}
                  title={messages(WORKSPACE_TAB_LABELS[tab])}
                  onBack={navigation.goBack}
                />
                {list}
              </>
            )}
          />
        </View>
      </WorkspaceTabsProvider>
    </AdaptiveWorkspaceContext>
  );
}
