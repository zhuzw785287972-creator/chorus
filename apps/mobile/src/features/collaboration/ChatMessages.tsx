import { useNavigation } from "@react-navigation/native";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import IconCheck from "@tabler/icons-react-native/IconCheck";
import IconPencil from "@tabler/icons-react-native/IconPencil";
import IconFolder from "@tabler/icons-react-native/IconFolder";
import IconCircleCheck from "@tabler/icons-react-native/IconCircleCheck";
import IconCircleX from "@tabler/icons-react-native/IconCircleX";
import IconArrowUpRight from "@tabler/icons-react-native/IconArrowUpRight";
import IconChevronDown from "@tabler/icons-react-native/IconChevronDown";
import IconChevronRight from "@tabler/icons-react-native/IconChevronRight";
import IconFileDiff from "@tabler/icons-react-native/IconFileDiff";
import IconFileText from "@tabler/icons-react-native/IconFileText";
import {
  chatSystemNotice,
  displayBody,
  routedChatMessage,
  planExamples,
  resultSummary,
  type indexGroupMessages,
} from "@t3tools/client-runtime/collaboration-chat";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import type { CollaborationState, Profile } from "@t3tools/contracts/collaboration";
import { useGT, useMessages } from "gt-react-native";
import { type ReactNode, useState } from "react";
import { Pressable, View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { SelectableMarkdownText } from "../../native/SelectableMarkdownText";
import { useMarkdownPreviewStyles } from "../files/FileMarkdownPreview";
import { Action, ChatButton, Face, useChatClock, useChatColors } from "./ChatUI";
import { useScaledTextRole } from "../settings/appearance/useScaledTextRole";
import { ReadAloudButton } from "../read-aloud/ReadAloudButton";
import { deliveryRows } from "./deliveryRows";
import type { Conversation } from "./chatTypes";

export type ChatLine = CollaborationState["messages"][number];
export type ChatIndex = ReturnType<typeof indexGroupMessages>;
export type Detail =
  | { work: string }
  | { plan: number }
  | { revise: number }
  | { diff: number; report: number };

export function DateStamp({ at, today }: { at: string; today: Date }) {
  const gt = useGT();

  const clockTime = useChatClock();
  const date = new Date(at);
  return (
    <Text className="text-center text-[12.5px] leading-[19px] text-foreground-muted">
      {date.toDateString() === today.toDateString() ? gt`Today` : date.toLocaleDateString()}
      {"　"}
      {clockTime(at)}
    </Text>
  );
}

export function ChatText({
  text,
  global = false,
  people = [],
  mention,
}: {
  text: string;
  global?: boolean;
  people?: readonly Profile[];
  mention?: ((p: Profile) => void) | undefined;
}) {
  const colors = useChatColors();
  const styles = useMarkdownPreviewStyles();
  const body = useScaledTextRole("body");
  const typography = {
    fontSize: global ? body.fontSize : body.fontSize - 0.5,
    lineHeight: body.lineHeight + (global ? 4 : 1),
    color: colors.ink,
  };
  const names = people.length && text.includes("@") ? people.map((p) => p.name) : undefined;
  if (!names && !/[`*#[\]>_~|$\\]/u.test(text))
    return (
      <Text selectable style={typography}>
        {text}
      </Text>
    );
  return (
    <SelectableMarkdownText
      markdown={text}
      memberNames={names}
      {...(names && mention
        ? {
            onLinkPress: (href: string) => {
              const person = people.find((p) => "@" + p.name === href);
              if (person) mention(person);
            },
          }
        : {})}
      preserveSoftBreaks
      textStyle={{
        ...styles.nativeTextStyle,
        ...typography,
        strongColor: colors.ink,
        linkColor: colors.blue,
        underlineLinks: !names,
      }}
    />
  );
}

export function CaseRows({ rows, headers }: { rows: string[][]; headers?: string[] | undefined }) {
  const colors = useChatColors();
  return (
    <View className="rounded-[14px] px-3.5" style={{ backgroundColor: colors.table }}>
      {headers ? (
        <View className="flex-row items-center justify-between gap-2 pt-2">
          <Text className="shrink text-xs" style={{ color: colors.sub }}>
            {headers[0]}
          </Text>
          <Text className="shrink text-xs" style={{ color: colors.sub }}>
            {headers[1]}
          </Text>
        </View>
      ) : null}
      {Array.from(rows.entries(), ([index, cells]) => {
        const marker = headers && cells[1]?.match(/([✓✔✅✗✘❌])\uFE0F?$/u)?.[1];
        const passed = !!marker && /[✓✔✅]/u.test(marker);
        const Status = passed ? IconCircleCheck : IconCircleX;
        return (
          <View
            key={index}
            className="flex-row items-center justify-between gap-2 py-2.5"
            style={{ borderTopWidth: index ? 0.5 : 0, borderColor: colors.border }}
          >
            <Text selectable className="shrink text-[14.5px]">
              {cells[0]}
            </Text>
            {cells[1] ? (
              <View className="shrink flex-row items-center gap-2.5">
                <Text selectable className="shrink text-[14.5px]">
                  {marker ? cells[1].slice(0, cells[1].lastIndexOf(marker)).trimEnd() : cells[1]}
                </Text>
                {marker ? (
                  <Status
                    accessible
                    accessibilityLabel={marker}
                    size={17}
                    strokeWidth={1.8}
                    color={passed ? colors.pass : colors.fail}
                  />
                ) : null}
              </View>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

export function Bubble({
  children,
  label,
  caption,
  dispatch = false,
  reply,
}: {
  children: ReactNode;
  label?: string;
  caption?: ReactNode;
  dispatch?: boolean;
  reply?: (() => void) | undefined;
}) {
  const colors = useChatColors();
  const gt = useGT();
  const Body = reply ? Pressable : View;
  return (
    <View className="items-end gap-1" style={{ maxWidth: dispatch ? "83%" : "87%" }}>
      {caption}
      <Body
        onLongPress={reply}
        accessibilityLabel={label}
        accessibilityHint={reply ? gt`Long press to reply` : undefined}
        accessible={!!reply}
        style={{
          backgroundColor: colors.bubble,
          minHeight: 48,
          justifyContent: "center",
          borderRadius: 19,
          borderTopRightRadius: 5,
          paddingVertical: 10,
          paddingHorizontal: 14,
        }}
      >
        {children}
      </Body>
    </View>
  );
}

export function Speaker({
  person,
  name,
  preview,
  at,
  global = false,
  view,
  members,
  reply,
  children,
}: {
  person?: Profile | undefined;
  name: string;
  preview?: string;
  at: string;
  global?: boolean;
  view?: (() => void) | undefined;
  members?: (() => void) | undefined;
  reply?: (() => void) | undefined;
  children: ReactNode;
}) {
  const colors = useChatColors();
  const gt = useGT();
  const open = view ?? members;
  const Header = open || reply ? Pressable : View;
  const time = useChatClock()(at);
  const body = useScaledTextRole("body");
  if (global) {
    return (
      <View className="mt-[18px]">
        {open || reply ? (
          <Pressable
            accessibilityRole={open ? "button" : undefined}
            accessibilityLabel={[name, time, preview].filter(Boolean).join(" · ")}
            accessibilityHint={reply ? gt`Long press to reply` : undefined}
            onPress={open}
            onLongPress={reply}
          >
            {children}
          </Pressable>
        ) : (
          children
        )}
      </View>
    );
  }
  return (
    <View>
      <Header
        accessibilityRole={open ? "button" : undefined}
        accessibilityLabel={
          open || reply
            ? [
                view ? gt`View ${{ name }}’s session` : name,
                members && gt`Chat members`,
                time,
                preview,
              ]
                .filter(Boolean)
                .join(" · ")
            : undefined
        }
        accessibilityHint={reply ? gt`Long press to reply` : undefined}
        onLongPress={reply}
        onPress={open}
        className="min-h-[48px] flex-row items-start gap-[7px]"
        style={{
          paddingTop: 17,
          paddingBottom: 5,
          paddingLeft: 42,
        }}
      >
        <View className="absolute top-[17px] left-0">
          <Face size={32} person={person} />
        </View>
        <View className="min-w-0 flex-1 flex-row items-center gap-[7px]" style={{ minHeight: 20 }}>
          <Text
            className="shrink font-t3-bold"
            style={{ fontSize: body.fontSize - 1.5 }}
            numberOfLines={1}
          >
            {name}
          </Text>
          <Text className="text-2xs" style={{ color: colors.sub }}>
            {time}
          </Text>
          {view ? (
            <View className="ml-auto flex-row items-center">
              <Text className="text-2xs" style={{ color: colors.sub }}>{gt`View session`}</Text>
              <IconChevronRight size={12} color={colors.sub} strokeWidth={2} />
            </View>
          ) : null}
        </View>
      </Header>
      <View style={{ paddingLeft: 42 }}>{children}</View>
    </View>
  );
}

function LinkRow({
  label,
  children,
  onPress,
}: {
  label: string;
  children: ReactNode;
  onPress: () => void;
}) {
  const colors = useChatColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      className="mt-2 min-h-[48px] flex-row items-center gap-[6px] rounded-[10px] px-2.5 py-2 active:opacity-60"
      style={{ backgroundColor: colors.panel }}
    >
      {children}
      <IconChevronRight color={colors.sub} size={15} strokeWidth={1.8} />
    </Pressable>
  );
}

export function ChatMessage({
  environmentId,
  windowsDrivePaths,
  line,
  consecutiveSystem,
  room,
  index,
  data,
  people,
  projects,
  open,
  details,
  reply,
}: {
  environmentId: EnvironmentId;
  windowsDrivePaths: boolean | undefined;
  line: ChatLine;
  consecutiveSystem: boolean;
  room: Conversation;
  index: ChatIndex;
  data: CollaborationState;
  people: readonly Profile[];
  projects: readonly EnvironmentProject[];
  open: (id: string) => void;
  details: (detail: Detail | "members") => void;
  reply?: (() => void) | undefined;
}) {
  const gt = useGT();
  const colors = useChatColors();
  const [expanded, setExpanded] = useState(false);
  const clockTime = useChatClock();
  const navigation = useNavigation();
  const resolve = useMessages();
  const mine = line.author === "user";
  const person = index.profiles.get(line.author);
  const relay = index.relays.get(line.seq);
  const plan = index.plans.get(line.seq);
  const delivery = index.deliveries.get(line.seq);
  const origin = data.relays?.find((r) => r.room === room.id && r.target === line.seq);
  const original = origin && data.rooms.find((r) => r.id === origin.origin && !r.deleted);
  const linked = relay && data.rooms.find((r) => r.id === relay.room && !r.deleted);
  const project = linked && projects.find((p) => p.id === linked.projectId);
  const global = !!room.global;
  const reference = line.quote !== null && !relay ? index.messages.get(line.quote) : null;
  const thread = person && index.workThread(person.id, line.seq);
  const text = relay?.kind === "routed" ? routedChatMessage(line.body, resolve) : displayBody(line);
  const cases = delivery && !plan ? deliveryRows(text) : undefined;
  const diff =
    delivery && index.plans.get(delivery)?.approval && !index.plans.get(delivery)?.revoked
      ? () => details({ diff: delivery, report: line.seq })
      : undefined;
  const summary = diff ? resultSummary(cases) : undefined;
  const mention = (p: Profile) => {
    const id = index.workThread(p.id);
    details(id ? { work: id } : "members");
  };
  const body = (
    <>
      {reference ? (
        <Text
          numberOfLines={2}
          className="mb-1 border-l-2 border-input-border pl-2 text-sm text-foreground-muted"
        >
          {(reference.author === "user" ? gt`Me` : reference.name) + " · " + displayBody(reference)}
        </Text>
      ) : null}
      {cases ? (
        <View className="gap-3.5">
          {cases.before ? (
            <ChatText text={cases.before} global={global} people={people} mention={mention} />
          ) : null}
          {summary ? (
            <View
              className="rounded-[16px] border px-3 pt-3"
              style={{ borderColor: colors.border }}
            >
              <View className="flex-row items-center gap-2">
                <IconFileText size={17} color={colors.sub} />
                <Text className="flex-1 font-t3-semibold text-sm">{gt`Verification results`}</Text>
                <Text
                  className="rounded-full px-2 py-1 font-t3-medium text-xs"
                  style={{
                    backgroundColor: colors.soft,
                    color: summary.passed === summary.items.length ? colors.pass : colors.fail,
                  }}
                >
                  {summary.passed} / {summary.items.length}
                </Text>
              </View>
              <View className="my-3 flex-row">
                {summary.items.map(({ label, description, passed }, i) => (
                  <View
                    key={label}
                    className="flex-1 items-center gap-0.5 px-0.5"
                    style={{ borderLeftWidth: i ? 1 : 0, borderColor: colors.border }}
                  >
                    <Text
                      selectable
                      className="text-center font-t3-semibold text-[13px] tabular-nums"
                    >
                      {label}
                    </Text>
                    <Text
                      selectable
                      className="text-center text-xs"
                      style={{ color: passed ? colors.pass : colors.fail }}
                    >
                      {passed ? "✓ " : "✗ "}
                      {description}
                    </Text>
                  </View>
                ))}
              </View>
              {diff ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={diff}
                  className="min-h-[48px] flex-row items-center gap-2 border-t"
                  style={{ borderColor: colors.border }}
                >
                  <IconFileDiff size={16} color={colors.sub} />
                  <Text className="flex-1 text-xs" style={{ color: colors.sub }}>
                    {summary.columns}
                  </Text>
                  <Text
                    className="max-w-[52%] text-right font-t3-medium text-[13px]"
                    style={{ color: colors.blue }}
                  >{gt`View delivery diff`}</Text>
                  <IconChevronRight size={14} color={colors.sub} />
                </Pressable>
              ) : null}
            </View>
          ) : (
            <CaseRows rows={cases.rows} headers={cases.headers} />
          )}
          {cases.after ? (
            <ChatText text={cases.after} global={global} people={people} mention={mention} />
          ) : null}
        </View>
      ) : text ? (
        <ChatText text={text} global={global} people={people} mention={mention} />
      ) : null}
      {line.files.map((f) =>
        typeof f === "string" ? (
          <Text key={f} className="text-sm text-foreground-muted">
            {f}
          </Text>
        ) : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={f.name}
            key={f.id}
            onPress={() =>
              navigation.navigate("ThreadAttachment", {
                environmentId: String(environmentId),
                attachmentId: f.id,
                name: f.name,
                mimeType: f.mimeType,
                sizeBytes: String(f.sizeBytes),
              })
            }
            className="flex-row items-center gap-2 py-2"
          >
            <IconFileText size={17} color={colors.blue} />
            <Text className="shrink text-sm" style={{ color: colors.blue }}>
              {f.name}
            </Text>
          </Pressable>
        ),
      )}
      {mine && index.inbox.has(line.seq) ? (
        <Text className="text-xs text-foreground-muted">{gt`Queued`}</Text>
      ) : null}
    </>
  );
  if (mine)
    return (
      <View className="items-end" style={{ marginTop: global ? 19 : original ? 0 : 13 }}>
        <Bubble
          label={[
            gt`Me`,
            clockTime(line.at),
            text,
            ...line.files.map((f) => (typeof f === "string" ? f : f.name)),
          ].join(" · ")}
          reply={reply}
          caption={
            original ? (
              <Pressable
                accessibilityRole="button"
                className="-mt-4 min-h-[48px] justify-end"
                onPress={() => open(original.id)}
              >
                <Text className="pr-1.5 text-[11.5px] text-foreground-muted">{gt`From global chat`}</Text>
              </Pressable>
            ) : null
          }
        >
          {body}
        </Bubble>
      </View>
    );
  const pending = !!plan && !plan.approval && !plan.revoked && !plan.replacedBy;
  const examples = pending ? planExamples(plan.acceptance) : undefined;
  const handoff =
    linked && project && relay?.kind === "routed" ? (
      <LinkRow
        label={[
          gt`Open project chat`,
          project.title + " / " + linked.title,
          relay.assigned ? gt`Reported` + " " + (relay.reported ?? 0) + "/" + relay.assigned : null,
        ]
          .filter(Boolean)
          .join(" · ")}
        onPress={() => open(linked.id)}
      >
        <IconFolder size={15} color={colors.sub} strokeWidth={1.75} />
        <Text className="max-w-[31%] text-[12px]" numberOfLines={1} style={{ color: colors.sub }}>
          {project.title}
        </Text>
        <IconChevronRight color={colors.sub} size={12} strokeWidth={1.8} />
        <Text className="flex-1 font-t3-medium text-[12.5px]" numberOfLines={1}>
          {linked.title}
        </Text>
        {relay.assigned ? (
          <Text numberOfLines={1} className="text-[11px] text-foreground-muted">
            {gt`Reported`} {relay.reported ?? 0}/{relay.assigned}
          </Text>
        ) : null}
      </LinkRow>
    ) : null;
  if (line.author === "system" && !plan && !delivery)
    return (
      <View className="items-center px-3" style={{ marginTop: consecutiveSystem ? 2 : 17 }}>
        <Text className="text-center text-[12.5px] leading-[19px] text-foreground-muted">
          {chatSystemNotice(text, resolve).text}
        </Text>
        {handoff}
        {linked && !handoff ? (
          <Action label={gt`Open project chat`} onPress={() => open(linked.id)} />
        ) : null}
      </View>
    );
  const mirror =
    !global &&
    origin?.kind === "reply" &&
    original?.global &&
    plan &&
    line.author === room.manager &&
    !reference &&
    !line.files.length;
  const jump =
    origin?.kind === "reply"
      ? original?.id
      : linked && !handoff && !plan && !delivery
        ? linked.id
        : undefined;
  return (
    <Speaker
      person={person}
      name={line.name}
      at={line.at}
      preview={text.slice(0, 24)}
      global={global && line.author === room.manager}
      reply={reply}
      view={
        thread && (!global || person?.id !== room.manager)
          ? () => details({ work: thread })
          : undefined
      }
      members={!global && !thread ? () => details("members") : undefined}
    >
      {mirror ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          onPress={() => setExpanded(!expanded)}
          className="-mt-1.5 min-h-[48px] flex-row items-center gap-1 active:opacity-60"
        >
          <Text className="shrink text-[15.5px]">{gt`The plan was sent back to the assistant chat.`}</Text>
          <IconChevronDown
            size={16}
            color={colors.sub}
            style={{ transform: [{ rotate: expanded ? "180deg" : "0deg" }] }}
          />
        </Pressable>
      ) : null}
      {!mirror || expanded ? body : null}
      {text && (!mirror || expanded) ? (
        <ReadAloudButton
          id={`${environmentId}:chorus-${room.id}:${line.seq}`}
          text={text}
          windowsDrivePaths={windowsDrivePaths}
          buttonSize={34}
          iconSize={15}
        />
      ) : null}
      {handoff}
      {plan ? (
        <View
          className="mt-3 rounded-[16px] border px-3"
          style={{
            borderColor: colors.border,
            backgroundColor: mirror && !expanded ? colors.panel : colors.raised,
          }}
        >
          <View className="flex-row items-center">
            <Pressable
              className="min-h-[48px] min-w-0 flex-1 flex-row items-center gap-1.5 active:opacity-60"
              accessibilityRole="button"
              accessibilityLabel={gt`View plan`}
              accessibilityHint={plan.title}
              onPress={() => details({ plan: line.seq })}
            >
              <IconFileText size={17} color={colors.sub} strokeWidth={1.7} />
              <Text numberOfLines={1} className="shrink font-t3-semibold text-sm">
                {plan.title}
              </Text>
              <Text className="flex-1 text-xs text-foreground-muted">v{plan.version}</Text>
              {pending ? (
                <Text className="rounded-full bg-warning px-2 py-1 font-t3-medium text-[11px] text-warning-foreground">
                  {"• "}
                  {gt`Awaiting your approval`}
                </Text>
              ) : (
                <Text className="text-xs text-foreground-muted">
                  {plan.replacedBy ? gt`Replaced` : plan.revoked ? gt`Revoked` : gt`Approved`}
                </Text>
              )}
              {!mirror && <IconChevronRight size={14} color={colors.sub} strokeWidth={1.7} />}
            </Pressable>
            {mirror && jump ? (
              <ChatButton label={gt`Back to assistant chat`} onPress={() => open(jump)}>
                <IconArrowUpRight size={16} color={colors.blue} strokeWidth={1.8} />
              </ChatButton>
            ) : null}
          </View>
          {pending && (!mirror || expanded) ? (
            <View className="pb-2">
              {examples ? (
                <View className="mb-1.5 flex-row">
                  {examples.map(({ label, expected }, i) => (
                    <View
                      key={label}
                      className="flex-1 items-center gap-0.5 px-0.5"
                      style={{ borderLeftWidth: i ? 1 : 0, borderColor: colors.border }}
                    >
                      <Text className="text-center font-t3-semibold text-[13px] tabular-nums">
                        {label}
                      </Text>
                      <Text className="text-center text-xs text-foreground-muted">{expected}</Text>
                    </View>
                  ))}
                </View>
              ) : (
                <Text
                  className="mb-1 text-[13px] leading-5 text-foreground-muted"
                  numberOfLines={3}
                >
                  {plan.acceptance}
                </Text>
              )}
              {reply ? (
                <View className="flex-row gap-2">
                  <Action
                    compact
                    flex={1}
                    label={gt({ context: "Chorus mobile conversation" })`Request changes`}
                    icon={<IconPencil size={15} color={colors.ink} strokeWidth={1.7} />}
                    onPress={() => details({ revise: line.seq })}
                  />
                  <Action
                    compact
                    flex={1.3}
                    primary
                    label={gt`Approve & develop`}
                    icon={<IconCheck size={15} color="white" strokeWidth={1.9} />}
                    onPress={() => details({ plan: line.seq })}
                  />
                </View>
              ) : null}
            </View>
          ) : null}
        </View>
      ) : null}
      {diff && !summary ? (
        <LinkRow label={gt`View delivery diff`} onPress={diff}>
          <IconFileDiff size={17} color={colors.ink} strokeWidth={1.7} />
          <Text className="flex-1 font-t3-medium text-sm">{gt`View delivery diff`}</Text>
        </LinkRow>
      ) : null}
      {jump && !mirror ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => open(jump)}
          className="min-h-[48px] flex-row items-center gap-1 self-start"
        >
          <Text className="font-t3-medium text-sm" style={{ color: colors.blue }}>
            {origin ? gt`Back to assistant chat` : gt`Open project chat`}
          </Text>
          <IconArrowUpRight size={15} color={colors.blue} strokeWidth={1.8} />
        </Pressable>
      ) : null}
    </Speaker>
  );
}
