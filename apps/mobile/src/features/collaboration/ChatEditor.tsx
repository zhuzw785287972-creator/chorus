import { useChatPreferences } from "./useChatPreferences";
import { AppText as Text } from "../../components/ui/AppText";
import IconX from "@tabler/icons-react-native/IconX";
import { ChatButton, useChatColors } from "./ChatUI";
import {
  ComposerDictationButton,
  ComposerDictationError,
  VoiceWaveform,
} from "../voice-input/ComposerDictationControl";
import { useVoiceInputController } from "../voice-input/useVoiceInputController";
import { resolveVoiceComposerPresentation } from "../voice-input/voiceInputPresentation";
import { useGT, useMessages } from "gt-react-native";
import { useState, useEffect, useRef } from "react";
import { DEFAULT_FOLLOW_UP_BEHAVIOR } from "../../lib/followUpBehavior";
import { ComposerEditor } from "../../native/T3ComposerEditor";
import type {
  ComposerEditorProps,
  ComposerEditorHandle,
} from "../../native/T3ComposerEditor.types";
import { useComposerTextRole } from "../settings/appearance/useScaledTextRole";
import { resolveComposerSendPresentation } from "../threads/composerSendPresentation";

export function useChatSend(running: boolean, queueOnly: boolean) {
  const preferences = useChatPreferences();
  return resolveComposerSendPresentation(
    {
      editingQueuedMessage: false,
      running,
      canSteer: !queueOnly,
      followUpBehavior: preferences?.followUpBehavior ?? DEFAULT_FOLLOW_UP_BEHAVIOR,
      deliveryDeferred: false,
    },
    useMessages(),
  );
}

export function useChatDictation(input: {
  ownerKey: string;
  label: string;
  text: string;
  hidden: boolean;
  disabled: boolean;
  readDraftMessage?: () => string;
  onChangeDraftMessage: (value: string) => void;
}) {
  const gt = useGT();
  const colors = useChatColors();
  const editor = useRef<ComposerEditorHandle>(null);
  const end = input.text.length;
  const cursor = useRef({ start: end, end });
  const voice = useVoiceInputController({
    ownerKey: input.ownerKey,
    label: input.label,
    selection: { start: end, end },
    readSelection: () => cursor.current,
    readDraftMessage: input.readDraftMessage ?? (() => input.text),
    onChangeDraftMessage: input.onChangeDraftMessage,
    onChangeSelection: (next) => {
      cursor.current = next;
      requestAnimationFrame(() => editor.current?.setSelection(next));
    },
    disabled: input.disabled,
    hidden: input.hidden,
  });
  const { statusLabel } = resolveVoiceComposerPresentation(voice.state, useMessages());
  const discard = voice.discard;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Release only this editor's pending dictation on unmount.
  useEffect(() => discard, [discard]);
  return {
    ...voice,
    editor,
    onSelectionChange: (next: { start: number; end: number }) => {
      cursor.current = next;
    },
    indicator: voice.isBusy ? (
      <>
        <ChatButton label={gt`Cancel dictation`} onPress={voice.cancel}>
          <IconX size={19} color={colors.sub} />
        </ChatButton>
        {voice.state.phase === "recording" ? (
          <VoiceWaveform audioLevels={voice.audioLevels} height={24} />
        ) : (
          <Text className="flex-1 text-sm text-foreground-muted">{statusLabel}</Text>
        )}
      </>
    ) : null,
    error: (
      <ComposerDictationError
        error={voice.state.phase === "error" ? voice.state.error : null}
        code={voice.state.errorCode}
        onDismiss={voice.cancel}
      />
    ),
    button: (
      <ComposerDictationButton
        state={voice.state}
        statusLabel={statusLabel}
        isAvailable={voice.isAvailable}
        disabled={input.disabled}
        onStart={voice.start}
        onStop={voice.stop}
        onCancel={voice.cancel}
      />
    ),
  };
}

export function ChatEditor({ value, ...props }: ComposerEditorProps) {
  const preferences = useChatPreferences();
  const text = useComposerTextRole();
  const [height, setHeight] = useState(0);
  return (
    <ComposerEditor
      {...props}
      value={value}
      enterBehavior={preferences?.composerEnterBehavior}
      textStyle={text}
      contentInsetVertical={10}
      style={{
        height: Math.max(
          48,
          text.lineHeight + 22,
          Math.min(value ? height + 22 : 0, text.lineHeight * 5 + 22),
        ),
        marginHorizontal: 13,
      }}
      onContentSizeChange={(size) => setHeight(Math.ceil(size.height))}
    />
  );
}
