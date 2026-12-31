import { threadTitleSnoozes } from "@t3tools/client-runtime/state/thread-list";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { CollaborationCommand } from "@t3tools/contracts/collaboration";
import { useGT, useMessages } from "gt-react-native";
import { useState, type ComponentProps } from "react";
import { useWindowDimensions } from "react-native";
import { copyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import * as Dialog from "../../components/ui/Dialog";
import { SymbolView } from "../../components/ui/AppSymbol";
import { ChatRow, ChatSheet, useChatColors } from "./ChatUI";
import { useEnvironmentServerConfig } from "../../state/entities";
import { ThreadSwipeable } from "../home/thread-swipe-actions";
import { useThreadSwipes } from "../threads/thread-row-layout";
import type { Apply, Conversation } from "./chatTypes";

type Swipe = ComponentProps<typeof ThreadSwipeable>;
type Organize = Extract<CollaborationCommand, { kind: "organize" }>;

export function ChatSwipe({
  room,
  now,
  environmentId,
  send,
  disabled,
  backgroundColor,
  children,
}: {
  room: Conversation;
  now: number;
  environmentId: EnvironmentId;
  send: Apply;
  disabled: boolean;
  backgroundColor: string;
  children: (menu: () => void, ...args: Parameters<Swipe["children"]>) => React.ReactNode;
}) {
  const gt = useGT();
  const messages = useMessages();
  const colors = useChatColors();
  const [panel, setPanel] = useState<"menu" | ReturnType<typeof threadTitleSnoozes> | null>(null);
  const menu = () => setPanel("menu");
  const closePanel = () => setPanel(null);
  const { width } = useWindowDimensions();
  const preferences = useThreadSwipes();
  const config = useEnvironmentServerConfig(environmentId);
  const apply = (action: Organize["action"], value?: string) =>
    void send({
      kind: "organize",
      rooms: [room.id],
      action,
      ...(value !== undefined ? { value } : {}),
      ...(action === "read" ? { through: room.lastSeq ?? 0 } : {}),
    });
  const edit = (group: boolean) =>
    void Dialog.prompt({
      title: group ? gt`Group name` : gt`Rename chat`,
      initialValue: group ? (room.group ?? "") : room.title,
      confirmText: gt`Save`,
      onConfirm: (value) => apply(group ? "group" : "rename", value),
    });
  const snoozed = !!room.snoozedUntil && Date.parse(room.snoozedUntil) > now;
  const snooze = () => {
    if (snoozed) return apply("snooze", "");
    if (!config) return;
    setPanel(threadTitleSnoozes(new Date(), config.settings.snoozePresets, messages));
  };
  const button = (label: string, icon: Swipe["primaryAction"]["icon"], onPress: () => void) => ({
    label,
    icon,
    onPress,
    accessibilityLabel: label + " · " + room.title,
  });
  const choices = {
    settle: room.done
      ? button(gt`Reopen`, "arrow.uturn.backward", () => apply("undone"))
      : button(gt`Done`, "checkmark", () => apply("done")),
    pin: room.pinned
      ? button(gt`Unpin`, "pin.slash", () => apply("unpin"))
      : button(gt`Pin`, "pin", () => apply("pin")),
    "mark-unread": button(room.unread ? gt`Mark read` : gt`Mark unread`, "envelope.badge", () =>
      apply(room.unread ? "read" : "unread"),
    ),
    "copy-thread": button(gt`Copy chat link`, "text.bubble", () =>
      copyTextWithHaptic(
        `chorus://collaboration/${encodeURIComponent(environmentId)}/${encodeURIComponent(room.id)}`,
        { target: "chat" },
      ),
    ),
    snooze: button(snoozed ? gt`Unsnooze` : gt`Snooze`, "clock", snooze),
  };
  const available = (id: typeof preferences.full) =>
    (id === "mark-unread" && !room.lastSeq) || (id === "snooze" && !config) ? null : choices[id];
  const primary = available(preferences.full);
  const secondary = available(preferences.secondary);
  const confirm = (trash: boolean) =>
    void Dialog.confirm({
      title: room.title,
      confirmText: trash ? gt`Move to trash` : gt`Archive chat`,
      destructive: trash,
      onConfirm: () => apply(trash ? "delete" : "archive"),
    });
  return (
    <>
      {disabled || (!primary && !secondary) ? (
        children(menu, () => {}, { accessibilityActions: [], onAccessibilityAction: () => {} })
      ) : (
        <ThreadSwipeable
          threadKey={"chorus:" + environmentId + ":" + room.id}
          threadTitle={room.title}
          backgroundColor={backgroundColor}
          compactActions
          fullSwipeWidth={Math.min(width * 0.85, 334) - 26}
          fullSwipeAction={primary ? "primary" : "none"}
          primaryAction={primary ?? secondary!}
          secondaryAction={primary ? secondary : null}
          onDelete={() => confirm(true)}
        >
          {(close, accessibility) => children(menu, close, accessibility)}
        </ThreadSwipeable>
      )}
      {panel && !disabled ? (
        <ChatSheet
          title={panel === "menu" ? room.title : gt`Snooze until`}
          close={closePanel}
          back={panel === "menu" ? undefined : menu}
        >
          {panel === "menu"
            ? [
                button(gt`Rename chat`, "pencil", () => edit(false)),
                button(gt`Group name`, "folder", () => edit(true)),
                ...Object.keys(choices).map((key) => available(key as typeof preferences.full)),
                button(gt`Archive chat`, "archivebox", () => confirm(false)),
                button(gt`Move to trash`, "trash", () => confirm(true)),
              ].map(
                (item) =>
                  item && (
                    <ChatRow
                      key={item.label}
                      icon={
                        <SymbolView
                          name={item.icon}
                          tintColor={item.icon === "trash" ? colors.fail : colors.sub}
                          size={19}
                        />
                      }
                      label={item.label}
                      destructive={item.icon === "trash"}
                      arrow={item.icon === "clock" && !snoozed}
                      onPress={() => {
                        closePanel();
                        item.onPress();
                      }}
                    />
                  ),
              )
            : panel.map((preset) => (
                <ChatRow
                  key={preset.id}
                  label={preset.title}
                  detail={preset.subtitle}
                  arrow={false}
                  onPress={() => {
                    closePanel();
                    const value = preset.pick();
                    if (value) apply("snooze", value);
                    else Dialog.alert(gt`That snooze time has passed. Choose another time.`);
                  }}
                />
              ))}
        </ChatSheet>
      ) : null}
    </>
  );
}
