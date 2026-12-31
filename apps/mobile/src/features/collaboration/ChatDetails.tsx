import IconArrowLeft from "@tabler/icons-react-native/IconArrowLeft";
import IconChevronRight from "@tabler/icons-react-native/IconChevronRight";
import IconCircleCheck from "@tabler/icons-react-native/IconCircleCheck";
import IconCircleX from "@tabler/icons-react-native/IconCircleX";
import IconFolder from "@tabler/icons-react-native/IconFolder";
import IconGitBranch from "@tabler/icons-react-native/IconGitBranch";
import { StackActions, useNavigation } from "@react-navigation/native";
import {
  collaborationNotice,
  displayBody,
  workReports,
} from "@t3tools/client-runtime/collaboration-chat";
import {
  atomCommandFailureMessage,
  isAtomCommandInterrupted,
} from "@t3tools/client-runtime/state/runtime";
import { AuthFilesystemReadScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  CollaborationState,
  DeliveryPreview,
  Plan,
  Profile,
} from "@t3tools/contracts/collaboration";
import { structuredPatch } from "diff";
import { randomUUID } from "expo-crypto";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useEffectEvent, useState } from "react";
import { Pressable, ScrollView, Text as NativeText, View } from "react-native";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { useEnvironmentServerConfig } from "../../state/entities";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { useAppearanceCodeSurface } from "../settings/appearance/useAppearanceCodeSurface";
import { useChatPreferences } from "./useChatPreferences";
import {
  Action,
  ChatSheet,
  Face,
  useChatColors,
  useChatClock,
  useConversationScroll,
} from "./ChatUI";
import { deliveryRows } from "./deliveryRows";
import { Bubble, ChatText, CaseRows, Speaker, type ChatIndex, type ChatLine } from "./ChatMessages";
import type { Apply } from "./chatTypes";
import { WorkReply } from "./WorkReply";

export function WorkSheet({
  dockWidth,
  connected,
  follow,
  thread,
  data,
  index,
  manager,
  project,
  environmentId,
  close,
}: {
  connected: boolean;
  dockWidth?: number | undefined;
  follow: (id: string) => void;
  thread: string;
  data: CollaborationState;
  index: ChatIndex;
  manager: Profile | undefined;
  project: string;
  environmentId: EnvironmentId;
  close: () => void;
}) {
  const colors = useChatColors();
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const providers = useEnvironmentServerConfig(environmentId)?.providers;
  const person = index.profiles.get(index.threads.get(thread) ?? "");
  const jobs = data.executions.filter((x) => x.threadId === thread);
  const reports = workReports(jobs, index);
  const current = jobs.at(-1);
  const preferences = useChatPreferences();
  const [landing] = useState(() =>
    preferences?.openThreadsAtLastUserMessage ? current?.id : undefined,
  );
  const { scroll, latest, anchor } = useConversationScroll(landing !== undefined);
  const instance = current?.sent?.instanceId ?? current?.requested.instanceId;
  const provider = providers?.find((p) => p.instanceId === instance);
  const access =
    current?.mode === "edit"
      ? gt`Isolated workspace`
      : current?.mode === "test"
        ? gt`Verification`
        : current?.access === "selected"
          ? gt`Selected files · read only`
          : current?.access === "brief"
            ? gt`Brief only`
            : gt`Read-only analysis`;
  return (
    <ChatSheet
      work
      dockWidth={dockWidth}
      title={gt`Work session`}
      scroll={scroll}
      header={
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Full session` + " · " + (person?.name ?? current?.name ?? "")}
          onPress={() => {
            close();
            navigation.dispatch(StackActions.push("Thread", { environmentId, threadId: thread }));
          }}
          className="mb-1 flex-row items-center gap-3 px-4 py-2.5 active:opacity-60"
        >
          <Face person={person} size={31} />
          <View className="flex-1 gap-1">
            <Text className="font-t3-bold text-[15px]">{person?.name ?? current?.name}</Text>
            <Text style={{ color: colors.sub, fontSize: 13.5, lineHeight: 21 }}>
              {[provider?.displayName ?? instance, project, current ? access : null]
                .filter(Boolean)
                .join(" · ")}
            </Text>
          </View>
          <IconChevronRight size={15} color={colors.sub} strokeWidth={1.8} />
        </Pressable>
      }
      close={close}
      footer={
        <WorkReply
          key={thread}
          connected={connected}
          environmentId={environmentId}
          thread={thread}
          state={data}
          follow={follow}
          onSent={latest}
        />
      }
    >
      {jobs.map((job) => {
        const result = job.result !== null ? index.messages.get(job.result) : null;
        const delivered = result?.author === job.person ? result : undefined;
        const replies = reports.get(job.id);
        const author = job.parent ? manager : undefined;
        const sentBy = job.parent ? (manager?.name ?? gt`Assistant`) : gt`Me`;
        const followups = data.updates.filter(
          (u) =>
            u.execution === job.id && u.messageId && u.state !== "failed" && u.state !== "late",
        );
        const status =
          job.state === "running"
            ? gt`Working`
            : job.state === "queued"
              ? gt`Queued`
              : job.state === "stopped"
                ? gt`Stopped`
                : job.reason && collaborationNotice(job.reason, m);
        const prefix = "@" + sentBy + " ";
        return (
          <View key={job.id} onLayout={job.id === landing ? anchor : undefined}>
            {replies ? (
              replies.map((reply) => (
                <Speaker
                  key={reply.person}
                  person={index.profiles.get(reply.person)}
                  name={reply.name}
                  at={job.created}
                >
                  <ChatText text={reply.body} />
                </Speaker>
              ))
            ) : job.instruction ? (
              <View className="mt-[19px] flex-row items-start justify-end gap-2.5">
                <Bubble
                  dispatch
                  caption={<Text className="font-t3-bold text-[14.5px] leading-5">{sentBy}</Text>}
                >
                  <Text selectable className="text-[15.5px] leading-6">
                    {job.instruction}
                  </Text>
                </Bubble>
                {author ? <Face person={author} size={33} /> : null}
              </View>
            ) : null}
            {followups.map((u) => {
              const message = index.messages.get(u.seq);
              return message?.author === "user" ? (
                <View key={u.seq} className="mt-3 items-end">
                  <Bubble
                    caption={<Text className="text-[13px] text-foreground-muted">{gt`Me`}</Text>}
                  >
                    <ChatText text={index.messageText(message, m)} />
                  </Bubble>
                </View>
              ) : null;
            })}
            {delivered ? (
              <Speaker person={person} name={delivered.name} at={delivered.at}>
                <ChatText
                  text={
                    delivered.body.startsWith(prefix)
                      ? delivered.body.slice(prefix.length)
                      : delivered.body
                  }
                />
              </Speaker>
            ) : status ? (
              <Text className="mt-3 text-sm text-foreground-muted">{status}</Text>
            ) : null}
          </View>
        );
      })}
      <View className="mt-4 items-center">
        <Pressable
          accessibilityRole="button"
          hitSlop={6}
          onPress={close}
          className="min-h-[48px] flex-row items-center gap-1"
        >
          <IconArrowLeft size={15} color={colors.blue} />
          <Text
            className="font-t3-medium text-sm"
            style={{ color: colors.blue }}
          >{gt`Back to group chat`}</Text>
        </Pressable>
      </View>
    </ChatSheet>
  );
}

function Scope({ project, branch }: { project: string; branch: string | null | undefined }) {
  const colors = useChatColors();
  return (
    <View className="flex-row flex-wrap items-center gap-1.5">
      <IconFolder color={colors.sub} size={16} strokeWidth={1.8} />
      <Text className="mr-2 shrink text-[13px]" style={{ color: colors.sub }}>
        {project}
      </Text>
      {branch ? (
        <>
          <IconGitBranch color={colors.sub} size={16} strokeWidth={1.8} />
          <Text className="shrink text-[13px]" style={{ color: colors.sub }}>
            {branch}
          </Text>
        </>
      ) : null}
    </View>
  );
}

function CodeText({ children, className }: { children: React.ReactNode; className?: string }) {
  const { codeSurface, codeWordBreak, monoFontFamily } = useAppearanceCodeSurface();
  const text = (
    <Text
      selectable
      className={className}
      style={{
        fontFamily: monoFontFamily,
        fontSize: codeSurface.fontSize,
        lineHeight: codeSurface.rowHeight,
      }}
    >
      {children}
    </Text>
  );
  return codeWordBreak ? (
    text
  ) : (
    <ScrollView horizontal bounces={false}>
      {text}
    </ScrollView>
  );
}

export function ProposalSheet({
  plan,
  disabled,
  approve,
  send,
  room,
  project,
  revise,
  close,
}: {
  plan: Plan;
  disabled: boolean;
  approve: boolean;
  send: Apply;
  room: string;
  project: string;
  revise: () => void;
  close: () => void;
}) {
  const gt = useGT();
  const colors = useChatColors();
  const [more, setMore] = useState(false);
  const pending = !plan.approval && !plan.revoked && !plan.replacedBy;
  const baseline = plan.tree
    ? [
        plan.tree.branch + " · " + plan.head.slice(0, 12),
        ...(
          [
            [gt`Staged`, plan.tree.staged],
            [gt`Unstaged`, plan.tree.unstaged],
            [gt`Untracked`, plan.tree.untracked],
          ] as const
        ).flatMap(([label, files]) => (files.length ? [label + " · " + files.join("、")] : [])),
      ].join("\n")
    : "";
  const decision = (kind: "approve" | "revokePlan") => {
    const confirmText =
      kind === "approve"
        ? gt({ context: "Chorus mobile conversation" })`Approve and start development`
        : plan.approval
          ? gt`Revoke development access`
          : gt`Cancel plan`;
    void Dialog.confirm({
      title: confirmText,
      message: [plan.title + " · v" + plan.version, plan.root, plan.files.join("\n")].join("\n"),
      confirmText,
      destructive: kind === "revokePlan",
      onConfirm: () =>
        void send({ kind, room, seq: plan.seq, digest: plan.digest, requestId: randomUUID() }).then(
          (ok) => {
            if (ok) close();
          },
        ),
    });
  };
  return (
    <ChatSheet
      title={plan.title}
      close={close}
      footer={
        pending ? (
          <View className="flex-row gap-2.5 px-5 pb-4">
            <Action
              label={gt({ context: "Chorus mobile conversation" })`Request changes`}
              disabled={disabled}
              onPress={revise}
              flex={1}
            />
            <Action
              label={gt({ context: "Chorus mobile conversation" })`Approve and start development`}
              disabled={!approve || disabled}
              primary
              onPress={() => decision("approve")}
              flex={1.57}
            />
          </View>
        ) : null
      }
    >
      <Scope project={project} branch={plan.tree?.branch} />
      <View className="mt-[13px]">
        <ChatText text={plan.body} />
      </View>
      {plan.files.length ? (
        <>
          <Text className="mt-[18px] mb-1.5 font-t3-bold text-[15px]">{gt`Files to change`}</Text>
          <CodeText>{plan.files.join("\n")}</CodeText>
        </>
      ) : null}
      <Text className="mt-[18px] mb-2 font-t3-bold text-[15px]">{gt({
        context: "Chorus mobile conversation",
      })`Acceptance criteria`}</Text>
      <CaseRows
        rows={plan.acceptance.split("\n").map((line) => {
          const pair = line.split(/\s+\|\s+/u);
          return pair.length === 2 ? pair : [line];
        })}
      />
      {plan.checks?.length ? (
        <CodeText className="mt-2.5 text-foreground-muted">
          {plan.checks.map((c) => c.join(" ")).join("\n")}
        </CodeText>
      ) : null}
      {pending ? (
        <Text
          className="mt-3 text-[13px] leading-[21px]"
          style={{ color: colors.sub }}
        >{gt`After approval the assistant works in an isolated workspace. Applying changes to the project worktree requires another confirmation.`}</Text>
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: more }}
        onPress={() => setMore(!more)}
        className="mt-1 min-h-[48px] flex-row items-center justify-between"
      >
        <Text className="text-[13px] text-foreground-muted">
          {gt`Code baseline` + " · v" + plan.version}
        </Text>
        <Text className="text-[13px]" style={{ color: colors.blue }}>
          {more ? gt`Hide details` : gt`Show details`}
        </Text>
      </Pressable>
      {more ? (
        <View className="mb-2 gap-2">
          <Text selectable className="text-sm">
            {[plan.root, baseline].filter(Boolean).join("\n")}
          </Text>
          {plan.inputs?.length ? (
            <Text selectable className="text-sm">
              {gt`Read-only dependencies` + "\n" + plan.inputs.join("\n")}
            </Text>
          ) : null}
          {plan.checks?.length ? (
            <Text className="text-xs text-foreground-muted">{gt`While approved, you can ask to rerun these checks on the same delivery without approving again.`}</Text>
          ) : null}
          {pending ? (
            <Action
              label={gt`Cancel plan`}
              disabled={disabled}
              onPress={() => decision("revokePlan")}
            />
          ) : null}
        </View>
      ) : null}
      {plan.approval && !plan.revoked && !plan.replacedBy ? (
        <Action
          label={gt`Revoke development access`}
          disabled={disabled}
          onPress={() => decision("revokePlan")}
        />
      ) : null}
      {plan.revoked || plan.replacedBy ? (
        <Text className="text-sm text-foreground-muted">
          {plan.revoked ? gt`Revoked` : gt`Replaced`}
        </Text>
      ) : null}
    </ChatSheet>
  );
}

export function ReviseSheet({
  send,
  close,
  disabled,
}: {
  send: (text: string) => void;
  close: () => void;
  disabled: boolean;
}) {
  const [text, setText] = useState("");
  const gt = useGT();
  return (
    <ChatSheet title={gt({ context: "Chorus mobile conversation" })`Request changes`} close={close}>
      <AppTextInput
        autoFocus
        multiline
        textAlignVertical="top"
        value={text}
        maxLength={12000}
        onChangeText={setText}
        className="mb-4 min-h-[105px] rounded-[16px] border-0 bg-subtle-strong p-[13px] text-base"
        accessibilityLabel={gt`Feedback`}
        placeholder={gt`What would you like to change?`}
      />
      <Action
        primary
        label={gt`Send to assistant`}
        disabled={disabled || !text.trim()}
        onPress={() => send(text)}
      />
    </ChatSheet>
  );
}

function FileDiff({
  file,
  warning,
}: {
  file: DeliveryPreview["files"][number];
  warning: DeliveryPreview["warning"];
}) {
  const gt = useGT();
  const m = useMessages();
  const colors = useChatColors();
  const patch = structuredPatch(file.path, file.path, file.before ?? "", file.after ?? "", "", "", {
    context: 3,
    maxEditLength: 2000,
    timeout: 200,
  });
  return (
    <View className="mt-4">
      <Text selectable className="font-t3-bold text-[15px]">
        {file.path}
      </Text>
      <Text className="mt-1 text-[13px] text-foreground-muted">
        {file.state === "applied"
          ? gt`Applied`
          : file.state === "conflict"
            ? gt`Conflict`
            : gt`Not applied`}
      </Text>
      {file.reason && file.reason !== warning ? (
        <Text className="text-sm text-danger-foreground">
          {collaborationNotice(file.reason, m)}
        </Text>
      ) : null}
      <View className="mt-2 gap-1 rounded-[13px] p-3" style={{ backgroundColor: colors.soft }}>
        {patch?.hunks.length ? (
          <CodeText>
            {patch.hunks.map((hunk) => (
              <NativeText key={hunk.newStart}>
                {Array.from(hunk.lines.entries(), ([i, line]) => (
                  <NativeText
                    key={i}
                    style={{
                      color: line.startsWith("+")
                        ? colors.pass
                        : line.startsWith("-")
                          ? colors.fail
                          : colors.ink,
                    }}
                  >
                    {line + "\n"}
                  </NativeText>
                ))}
              </NativeText>
            ))}
          </CodeText>
        ) : (
          <Text className="text-sm">
            {patch
              ? gt`No differences`
              : gt`This diff is too large to preview. Open it on the computer.`}
          </Text>
        )}
      </View>
    </View>
  );
}

export function DeliverySheet({
  plan,
  report,
  environmentId,
  project,
  close,
  connected,
}: {
  plan: Plan;
  report: ChatLine | undefined;
  environmentId: EnvironmentId;
  project: string;
  close: () => void;
  connected: boolean;
}) {
  const clockTime = useChatClock();
  const gt = useGT();
  const m = useMessages();
  const read = useEnvironmentScope(environmentId, AuthFilesystemReadScope);
  const command = useAtomCommand(serverEnvironment.collaborationDelivery, { reportFailure: false });
  const [result, setResult] = useState<DeliveryPreview | string>();
  // 用例来自当前交付消息，和下面的实际命令输出分开展示。
  const cases = report && !report.canceled ? deliveryRows(displayBody(report)) : undefined;
  const { seq, room, digest } = plan;
  const colors = useChatColors();
  const preview = useEffectEvent(async () => {
    const response = await command({
      environmentId,
      input: { room, seq, digest, action: "preview" },
    });
    return response._tag === "Failure"
      ? isAtomCommandInterrupted(response)
        ? gt`Interrupted`
        : atomCommandFailureMessage(response, m)
      : response.value;
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- load a read-only preview only while this delivery is visible.
  useEffect(() => {
    if (!read || !connected) return;
    let disposed = false;
    void preview().then((response) => {
      if (!disposed) setResult(response);
    });
    return () => {
      disposed = true;
    };
  }, [read, connected]);
  const message = !read
    ? gt`File read access required`
    : !connected
      ? gt`Reconnecting to the computer…`
      : typeof result === "string"
        ? result
        : null;
  return (
    <ChatSheet title={gt`Delivery diff`} close={close}>
      {message ? (
        <Text className="text-sm text-danger-foreground">{message}</Text>
      ) : !result || typeof result === "string" ? (
        <Text className="text-sm">{gt`Loading…`}</Text>
      ) : (
        <>
          <Scope project={project} branch={result.branch} />
          {result.warning ? (
            <Text className="mt-3 text-sm text-danger-foreground">
              {collaborationNotice(result.warning, m)}
            </Text>
          ) : null}
          {result.files.map((f) => (
            <FileDiff key={f.path} file={f} warning={result.warning} />
          ))}
          {report && cases ? (
            <View className="mt-4 gap-2">
              <Text className="font-t3-medium text-[15px]">
                {report.name + " · " + clockTime(report.at)}
              </Text>
              <CaseRows rows={cases.rows} headers={cases.headers} />
            </View>
          ) : null}
          {result.checks &&
            Array.from(result.checks.entries(), ([i, check]) => {
              const Status = check.exit === 0 ? IconCircleCheck : IconCircleX;
              return (
                <View key={i} className="mt-4 gap-1">
                  <View className="flex-row items-center gap-2">
                    <Status size={18} color={check.exit === 0 ? colors.pass : colors.fail} />
                    <CodeText className="shrink">
                      {check.argv.join(" ") +
                        " · " +
                        (check.exit === null
                          ? gt`No exit code`
                          : gt`Exit code ${{ code: check.exit }}`)}
                    </CodeText>
                  </View>
                  <CodeText>{check.output}</CodeText>
                </View>
              );
            })}
        </>
      )}
    </ChatSheet>
  );
}
