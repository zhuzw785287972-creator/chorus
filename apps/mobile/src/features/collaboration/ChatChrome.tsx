import IconPaperclip from "@tabler/icons-react-native/IconPaperclip";
import IconPhoto from "@tabler/icons-react-native/IconPhoto";
import IconAt from "@tabler/icons-react-native/IconAt";
import IconBook from "@tabler/icons-react-native/IconBook";
import IconChartBar from "@tabler/icons-react-native/IconChartBar";
import IconCheck from "@tabler/icons-react-native/IconCheck";
import IconChevronDown from "@tabler/icons-react-native/IconChevronDown";
import IconChevronLeft from "@tabler/icons-react-native/IconChevronLeft";
import IconCpu from "@tabler/icons-react-native/IconCpu";
import IconDots from "@tabler/icons-react-native/IconDots";
import IconEdit from "@tabler/icons-react-native/IconEdit";
import IconFolder from "@tabler/icons-react-native/IconFolder";
import IconFolderPlus from "@tabler/icons-react-native/IconFolderPlus";
import IconListCheck from "@tabler/icons-react-native/IconListCheck";
import IconMessages from "@tabler/icons-react-native/IconMessages";
import IconSettings from "@tabler/icons-react-native/IconSettings";
import IconRoute from "@tabler/icons-react-native/IconRoute";
import IconUser from "@tabler/icons-react-native/IconUser";
import IconUserCircle from "@tabler/icons-react-native/IconUserCircle";
import IconUsers from "@tabler/icons-react-native/IconUsers";
import type { projectTargets } from "@t3tools/client-runtime/collaboration-chat";
import type { Profile } from "@t3tools/contracts/collaboration";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppText as Text } from "../../components/ui/AppText";
import { ChatButton, ChatGlass, ChatRow, ChatSheet, Face, Faces, useChatColors } from "./ChatUI";
import type { Conversation, Params } from "./chatTypes";
import type { ChatIndex, Detail } from "./ChatMessages";
import { useTraits } from "./ChatModel";
import type { ModelOption } from "../../lib/modelOptions";

export type Panel =
  | "history"
  | "members"
  | "assistant"
  | "menu"
  | "mention"
  | "link"
  | "model"
  | "plus"
  | "progress"
  | "checkout"
  | "usage"
  | Detail
  | null;
type SetPanel = (panel: Panel) => void;

export function ChatHeader({
  openList,
  empty,
  running,
  done,
  compactHeight,
  manager,
  room,
  project,
  members,
  back,
  create,
  panel,
  disabled,
}: {
  openList: () => void;
  empty: boolean;
  running: boolean;
  done?: boolean | undefined;
  compactHeight: boolean;
  manager: Profile | undefined;
  room: Conversation;
  project: string;
  members: readonly Profile[];
  back: (() => void) | undefined;
  create: () => void;
  panel: SetPanel;
  disabled: boolean;
}) {
  const gt = useGT();
  const colors = useChatColors();
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const narrow = width < 370;
  const goBack = !room.global && back;
  const nav = (
    <ChatButton
      label={goBack ? gt`Return to original chat` : gt`Chat list`}
      onPress={goBack || openList}
    >
      {goBack ? (
        <IconChevronLeft size={24} strokeWidth={1.85} color={colors.ink} />
      ) : (
        <View className="justify-between" style={{ width: 17, height: 11 }}>
          <View style={{ height: 1.5, width: 17, backgroundColor: colors.ink, borderRadius: 2 }} />
          <View style={{ height: 1.5, width: 12, backgroundColor: colors.ink, borderRadius: 2 }} />
        </View>
      )}
    </ChatButton>
  );
  const menu = (
    <ChatButton label={gt`Chat options`} onPress={() => panel("menu")}>
      <IconDots size={20} strokeWidth={2} color={colors.ink} />
    </ChatButton>
  );
  return (
    <View style={{ paddingTop: insets.top, backgroundColor: colors.paper }}>
      {room.global ? (
        <View
          className="flex-row justify-between items-start"
          style={{
            marginHorizontal: 15,
            marginTop: 3,
            paddingTop: 6,
            minHeight: empty ? 54 : compactHeight ? 70 : 82,
          }}
        >
          <ChatGlass toolbar>{nav}</ChatGlass>
          {!empty && (
            <Pressable
              accessibilityLabel={gt`Assistant settings`}
              accessibilityRole="button"
              onPress={() => panel("assistant")}
              className="absolute items-center active:opacity-70"
              style={{ left: 92, right: 92, top: -3 }}
            >
              <Face
                person={manager}
                size={compactHeight ? 49 : 55}
                mood={running ? "busy" : done ? "done" : "ready"}
              />
              <View className="flex-row items-center">
                <Text
                  numberOfLines={1}
                  className="shrink font-t3-bold"
                  style={{ fontSize: 13.5, lineHeight: 19, color: colors.ink }}
                >
                  {manager?.name ?? gt`Assistant`}
                </Text>
                {running ? (
                  <View
                    style={{
                      width: 6,
                      height: 6,
                      marginLeft: 4,
                      borderRadius: 4,
                      backgroundColor: colors.blue,
                    }}
                  />
                ) : (
                  <IconChevronDown size={11} color={colors.sub} strokeWidth={2} />
                )}
              </View>
            </Pressable>
          )}
          <ChatGlass toolbar>
            <ChatButton label={gt`New global chat`} disabled={disabled} onPress={create}>
              <IconEdit size={20} strokeWidth={1.8} color={colors.ink} />
            </ChatButton>
            {menu}
          </ChatGlass>
        </View>
      ) : (
        <View
          className="min-h-[56px] flex-row items-center justify-between"
          style={{
            paddingHorizontal: narrow ? 2 : 5,
            borderBottomColor: colors.border,
            borderBottomWidth: width >= 600 ? 1 : 0,
          }}
        >
          {nav}
          <Pressable
            accessibilityRole="button"
            className="min-h-[48px] flex-1 items-center justify-center active:opacity-60"
            style={{ paddingLeft: narrow ? 48 : 58 }}
            onPress={() => panel("members")}
          >
            <Text className="font-t3-bold" style={{ fontSize: 16 }} numberOfLines={1}>
              {room.title}
            </Text>
            <Text numberOfLines={1} style={{ fontSize: 12, color: colors.sub }}>
              {project}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Chat members`}
            onPress={() => panel("members")}
            className="min-h-[48px] min-w-[48px] items-center justify-center"
          >
            <Faces people={members} size={narrow ? 21 : 25} />
          </Pressable>
          {menu}
        </View>
      )}
    </View>
  );
}

export function MenuSheet({
  show,
  panel,
  room,
  index,
  manager,
  members,
  assistantModel,
  create,
  open,
  hasProgress,
  model,
  disabled,
  canManage,
  mention,
  attach,
  filesSupported,
}: {
  show: "menu" | "assistant" | "members" | "mention" | "plus";
  panel: SetPanel;
  room: Conversation;
  index: ChatIndex;
  manager: Profile | undefined;
  members: readonly Profile[];
  assistantModel: ModelOption | null | undefined;
  create: () => void;
  open: (p: Params) => void;
  hasProgress: boolean;
  model: string;
  disabled: boolean;
  canManage: boolean;
  mention: (name: string) => void;
  attach?: ((kind: "files" | "library") => void) | undefined;
  filesSupported: boolean;
}) {
  const gt = useGT();
  const colors = useChatColors();
  const close = () => panel(null);
  const { summary } = useTraits(assistantModel, manager?.model ?? null);
  const [expandedSoul, expandSoul] = useState(false);
  const icon = { color: colors.ink, size: 20, strokeWidth: 1.7 };
  const manage = (params: Params) => {
    close();
    open(params);
  };
  const assistant = (
    <ChatRow
      icon={<Face size={24} person={manager} />}
      label={show === "menu" ? gt`Assistant settings` : (manager?.name ?? gt`Assistant`)}
      onPress={() => panel("assistant")}
    />
  );
  const membersLink = (
    <ChatRow
      icon={<IconUsers {...icon} />}
      label={gt`Chat members`}
      onPress={() => panel("members")}
    />
  );
  const settings = (
    <ChatRow
      icon={<IconSettings {...icon} />}
      label={show === "assistant" ? gt`Other settings` : gt`Settings`}
      onPress={() => manage({ panel: "settings" })}
    />
  );
  const titles = {
    menu: gt`Current chat`,
    assistant: manager?.name ?? gt`Assistant`,
    members: gt`Chat members`,
    mention: gt`Mention a member`,
    plus: gt`Chat actions`,
  };
  return (
    <ChatSheet title={titles[show]} close={close}>
      {show === "menu" ? (
        <>
          <ChatRow
            icon={<IconMessages {...icon} />}
            label={gt`Switch chats`}
            onPress={() => panel("history")}
          />
          {room.global ? assistant : membersLink}
          {!room.global && room.id ? (
            <ChatRow
              icon={<IconRoute {...icon} />}
              label={gt`Branches & worktrees`}
              detail={room.branch ?? undefined}
              onPress={() => panel("checkout")}
            />
          ) : null}
          <ChatRow
            icon={<IconChartBar {...icon} />}
            label={gt`Token usage`}
            onPress={() => panel("usage")}
          />
          <ChatRow
            icon={<IconEdit {...icon} />}
            label={gt`New global chat`}
            disabled={!canManage}
            onPress={create}
          />
          {hasProgress ? (
            <ChatRow
              icon={<IconListCheck {...icon} />}
              label={gt`View progress`}
              onPress={() => panel("progress")}
            />
          ) : null}
          {settings}
          {room.id ? (
            <ChatRow
              icon={<IconSettings {...icon} />}
              label={gt`Manage chat`}
              onPress={() => manage({ room: room.id, panel: "people" })}
            />
          ) : null}
        </>
      ) : null}
      {show === "assistant" ? (
        <>
          <View className="items-center py-2">
            <Face person={manager} size={94} />
          </View>
          <ChatRow
            icon={<IconUser {...icon} />}
            label={gt`Your assistant`}
            description={[
              assistantModel?.providerLabel ?? manager?.model?.instanceId,
              assistantModel?.shortName ??
                assistantModel?.label ??
                manager?.model?.model ??
                gt`Default`,
              summary,
            ]
              .filter(Boolean)
              .join(" · ")}
            arrow={false}
            onPress={() => manager && manage({ panel: "edit", person: manager.id })}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: expandedSoul }}
            onPress={() => expandSoul(!expandedSoul)}
            className="flex-row items-center gap-3 px-1.5 py-3"
          >
            <IconBook {...icon} />
            <View className="flex-1 gap-1.5">
              <Text className="font-t3-bold text-[15px]">{"SOUL"}</Text>
              <Text
                numberOfLines={expandedSoul ? undefined : 3}
                className="text-[14px] leading-[22px]"
                style={{ color: colors.sub }}
              >
                {manager?.soul}
              </Text>
            </View>
          </Pressable>
          {settings}
        </>
      ) : null}
      {show === "plus" ? (
        <>
          {attach ? (
            <>
              <ChatRow
                icon={<IconPhoto {...icon} />}
                label={gt`Photo library`}
                disabled={disabled}
                onPress={() => attach("library")}
              />
              {filesSupported ? (
                <ChatRow
                  icon={<IconPaperclip {...icon} />}
                  label={gt`Attach file`}
                  disabled={disabled}
                  onPress={() => attach("files")}
                />
              ) : null}
            </>
          ) : null}
          {room.global ? (
            <ChatRow
              icon={<IconFolder {...icon} />}
              label={gt`Link project`}
              disabled={disabled}
              onPress={() => panel("link")}
            />
          ) : (
            <ChatRow
              icon={<IconAt {...icon} />}
              label={gt`Mention a member`}
              disabled={disabled}
              onPress={() => panel("mention")}
            />
          )}
          <ChatRow
            icon={<IconCpu {...icon} />}
            label={gt`Conversation model`}
            detail={model}
            disabled={disabled}
            onPress={() => panel("model")}
          />
        </>
      ) : null}
      {show === "members" || show === "mention" ? (
        <>
          {show === "members" ? (
            <ChatRow icon={<IconUserCircle {...icon} size={26} />} label={gt`Me`} />
          ) : null}
          {members.map((p) => {
            const thread = index.workThread(p.id);
            return (
              <ChatRow
                key={p.id}
                icon={<Face person={p} size={27} />}
                label={p.name}
                arrow={show === "members"}
                detail={show === "mention" ? undefined : thread ? gt`View session` : gt`Settings`}
                onPress={() => {
                  if (show === "mention") mention(p.name);
                  else if (thread) panel({ work: thread });
                  else manage({ panel: "edit", person: p.id });
                }}
              />
            );
          })}
          {show === "members" ? (
            <ChatRow
              icon={<IconUsers {...icon} />}
              label={gt`Manage members`}
              onPress={() => manage({ room: room.id, panel: "people" })}
            />
          ) : null}
        </>
      ) : null}
    </ChatSheet>
  );
}

export function LinkSheet({
  catalog,
  close,
  select,
  allowed,
  grant,
  disabled,
}: {
  catalog: ReturnType<typeof projectTargets>;
  close: () => void;
  select: (id: string | undefined, kind: "use" | "create" | "link") => void;
  allowed: boolean;
  grant: () => void;
  disabled: boolean;
}) {
  const gt = useGT();
  const colors = useChatColors();
  const icon = { color: colors.ink, size: 20, strokeWidth: 1.7 };
  const [expanded, setExpanded] = useState(false);
  return (
    <ChatSheet title={gt`Route next message to`} close={close}>
      <ChatRow
        label={gt`Detect project automatically`}
        icon={<IconRoute {...icon} />}
        onPress={() => select(undefined, "use")}
      />
      {!allowed ? (
        <ChatRow
          label={gt`Assistant permissions`}
          icon={<IconSettings {...icon} />}
          onPress={grant}
        />
      ) : null}
      {catalog.linked.map(({ room, project }) => (
        <ChatRow
          key={room.id}
          label={project.title}
          disabled={disabled || !allowed || !!room.archived || !!project.archivedAt}
          detail={room.title}
          icon={
            room.id === catalog.target?.room.id ? (
              <IconCheck {...icon} color={colors.blue} />
            ) : (
              <IconFolder {...icon} />
            )
          }
          onPress={() => select(room.id, "use")}
        />
      ))}
      {catalog.available.length ? (
        <ChatRow
          icon={<IconFolderPlus {...icon} />}
          label={gt`Link a project chat`}
          disabled={disabled || !allowed}
          onPress={() => setExpanded(!expanded)}
        />
      ) : (
        <Text className="text-sm text-foreground-muted">{gt`Add a project on the computer to start a project chat.`}</Text>
      )}
      {expanded
        ? catalog.available.map((p) => (
            <View key={p.id} className="ml-3">
              <ChatRow
                label={p.title}
                icon={<IconFolder {...icon} />}
                detail={gt({ context: "Chorus mobile conversation" })`New chat`}
                disabled={disabled || !allowed}
                onPress={() => select(p.id, "create")}
              />
              {catalog.choices.get(p.id)?.map((r) => (
                <ChatRow
                  key={r.id}
                  label={r.title}
                  icon={<IconMessages {...icon} />}
                  detail={r.branch ?? p.title}
                  disabled={disabled || !allowed}
                  onPress={() => select(r.id, "link")}
                />
              ))}
            </View>
          ))
        : null}
    </ChatSheet>
  );
}
