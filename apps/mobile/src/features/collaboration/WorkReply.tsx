import { workReplyThread } from "@t3tools/client-runtime/collaboration-chat";
import { StackActions, useIsFocused, useNavigation } from "@react-navigation/native";
import {
  atomCommandFailureMessage,
  isAtomCommandInterrupted,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthAccessWriteScope,
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
} from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  collaborationQueueOnly,
  workThreadPrefix,
  type CollaborationState,
} from "@t3tools/contracts/collaboration";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import IconArrowUp from "@tabler/icons-react-native/IconArrowUp";
import { randomUUID } from "expo-crypto";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { useEnvironmentServerConfig } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { ChatButton, ChatGlass, useChatColors } from "./ChatUI";
import { ChatEditor, useChatDictation, useChatSend } from "./ChatEditor";
import { CompactModel, ChatModelSheet, chatModels, type ChatModelHistory } from "./ChatModel";

export function WorkReply({
  environmentId,
  thread,
  connected,
  follow,
  onSent,
  state,
}: {
  environmentId: EnvironmentId;
  thread: string;
  connected: boolean;
  state?: CollaborationState;
  follow?: (id: string) => void;
  onSent?: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const colors = useChatColors();
  const focused = useIsFocused();
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const canManage = useEnvironmentScope(environmentId, AuthAccessWriteScope);
  const canPost = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const allowed = canRead && canManage && canPost;
  // 线程名仅用于定位来源。成员、工作区和本轮状态仍以群聊返回的绑定为准。
  const id = thread.slice(workThreadPrefix.length, workThreadPrefix.length + 36);
  const query = useEnvironmentQuery(
    !state && allowed && focused
      ? serverEnvironment.collaborationLive({ environmentId, input: { room: id, window: {} } })
      : null,
  );
  const data = state ?? query.data;
  const room = data?.rooms.find((r) => r.id === data.room && !r.deleted);
  const run = data?.executions.findLast((r) => r.threadId === thread);
  const person = data?.profiles.find((p) => p.id === run?.person);
  const bound =
    person &&
    data?.workThreads.some((t) => t.threadId === thread && t.current && t.person === person.id) &&
    data.members.some((member) => member.person === person.id && member.room === room?.id);
  const action = useAtomCommand(serverEnvironment.collaborationCommand, { reportFailure: false });
  const config = useEnvironmentServerConfig(environmentId);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [custom, setCustom] = useState<ModelSelection | null>(null);
  const [open, setOpen] = useState(false);
  const [history] = useState<ChatModelHistory>(() => new Map());
  const pending = useRef(false);
  const retry = useRef<{ key: string; id: string } | null>(null);
  const navigation = useNavigation();
  const request = useRef<string | undefined>(undefined);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Follow only the reply sent here, without replacing a newer draft or stealing focus.
  useEffect(() => {
    if (!request.current || busy) return;
    if (!focused || text || open || custom || !allowed) {
      request.current = undefined;
      return;
    }
    const opened = workReplyThread(data, request.current);
    if (!opened) return;
    request.current = undefined;
    if (opened === thread) return;
    if (follow) follow(opened);
    else navigation.dispatch(StackActions.replace("Thread", { environmentId, threadId: opened }));
  }, [data, busy, focused, text, open, custom, allowed, thread, follow, navigation, environmentId]);
  const active = run?.state === "running";
  const append = active && run.mode !== "supervisor";
  const queueOnly = collaborationQueueOnly(
    config?.providers.find((x) => x.instanceId === run?.requested.instanceId),
  );
  const delivery = useChatSend(append, queueOnly);
  const stopping =
    active &&
    data?.updates.some(
      (u) =>
        u.execution === run.id &&
        u.kind === "stop" &&
        (u.state === "pending" || u.state === "sent"),
    );
  const writable =
    allowed &&
    data &&
    room &&
    run &&
    person &&
    bound &&
    !room.archived &&
    (person.lead || data.enabled);
  const disabled =
    !writable ||
    !connected ||
    busy ||
    !!stopping ||
    !focused ||
    !!query.error ||
    run.state === "queued" ||
    (append && !run.runId);
  const voice = useChatDictation({
    ownerKey: `work:${environmentId}:${thread}`,
    label: person?.name ?? "",
    text,
    disabled,
    hidden: open || !writable,
    onChangeDraftMessage: setText,
  });
  if (!writable)
    return (
      <Text className="p-3 text-center text-sm text-foreground-muted">{gt`Read only · Continue in the group chat.`}</Text>
    );
  const canSend =
    !disabled && !voice.blocksSubmission && !!text.trim() && text.trim().length <= 12000;
  const model = active ? run.requested : (custom ?? run.requested);
  const send = async (alternate = false) => {
    if (!canSend || pending.current) return;
    const mode = (alternate ? delivery.alternate : null) ?? delivery.action;
    const key = JSON.stringify([room.workspaceVersion, run.id, mode, text, model]);
    if (retry.current?.key !== key) retry.current = { key, id: randomUUID() };
    const requestId = retry.current.id;
    pending.current = true;
    setBusy(true);
    try {
      const result = await action({
        environmentId,
        input: append
          ? {
              kind: "adjust",
              room: room.id,
              execution: run.id,
              action: mode === "steer" ? "steer" : "queue",
              requestId,
              text: text.trim(),
            }
          : {
              kind: "send",
              room: room.id,
              workspaceVersion: room.workspaceVersion,
              to: person.id,
              requestId,
              text: text.trim(),
              workReply: { threadId: thread, model },
            },
      });
      if (result._tag === "Failure") {
        if (!isAtomCommandInterrupted(result))
          Dialog.alert(gt`Could not send message`, atomCommandFailureMessage(result, m));
        return;
      }
      if (!append) request.current = requestId;
      setText("");
      onSent?.();
      retry.current = null;
      setCustom(null);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  return (
    <View className="mx-1 gap-0.5 px-2 pt-1">
      {voice.error}
      <ChatGlass>
        {voice.isBusy ? voice.indicator : null}
        <View className={voice.isBusy ? "hidden" : "flex-1"}>
          <ChatEditor
            value={text}
            ref={voice.editor}
            readOnly={busy || voice.freezesEditor}
            dictationEdit={voice.dictationEdit}
            onSelectionChange={voice.onSelectionChange}
            multiline
            onChangeText={setText}
            placeholder={gt`Message ${{ name: person.name }}`}
            submitTitle={delivery.label}
            onSubmit={(alternate) => void send(alternate)}
          />
        </View>
        {voice.button}
        {!voice.isBusy && (
          <ChatButton
            label={delivery.label}
            onPress={() => void send()}
            onLongPress={delivery.alternate ? () => void send(true) : undefined}
            disabled={!canSend}
          >
            <IconArrowUp size={21} color={canSend ? colors.blue : colors.sub} strokeWidth={2.2} />
          </ChatButton>
        )}
      </ChatGlass>
      <View className="flex-row items-center justify-between gap-2">
        <Text
          className="text-xs text-foreground-muted"
          style={active ? undefined : { maxWidth: "40%" }}
        >
          {text.trim().length > 12000
            ? gt`Message too long`
            : !connected
              ? gt`Reconnecting to the computer…`
              : append
                ? delivery.action === "queue"
                  ? gt`Queue · Also sent to chat`
                  : gt`Follow up · Also sent to chat`
                : gt`Also sent to chat`}
        </Text>
        {!active && (
          <View className="shrink">
            <CompactModel
              owner={person?.name}
              selection={model}
              model={chatModels(gt, config, model, null).active}
              open={() => setOpen(true)}
              disabled={disabled}
            />
          </View>
        )}
      </View>
      {open && !active && (
        <ChatModelSheet
          environmentId={environmentId}
          roomId={thread}
          history={history}
          config={config}
          catalog={chatModels(gt, config, model, null)}
          value={custom}
          inherit={run.requested}
          close={() => setOpen(false)}
          busy={disabled}
          title={gt`Work session model`}
          message={gt`Use for this follow-up only.`}
          followLabel={gt`Use session model`}
          commit={async (value) => {
            setCustom(value);
            return true;
          }}
        />
      )}
    </View>
  );
}
