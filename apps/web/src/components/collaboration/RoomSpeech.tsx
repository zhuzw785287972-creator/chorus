import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { RefObject } from "react";
import { useDictationShortcut } from "../../speech/useDictationShortcut";
import { useEnvironmentSpeechInput } from "../../speech/useEnvironmentSpeechInput";
import { TextFieldSpeechControls } from "../../speech/useTextFieldSpeech";
import type { ComposerPromptEditorHandle } from "../ComposerPromptEditorTiptap";
import { useGroupKeybindings } from "./Workspace";

export function useRoomSpeech(input: {
  environmentId: EnvironmentId;
  projectId?: ProjectId | undefined;
  projectName?: string | undefined;
  owner: string;
  editor: RefObject<ComposerPromptEditorHandle | null>;
  targetRef?: RefObject<HTMLElement | null>;
  disabled: boolean;
  menuOpen?: boolean;
  modelPickerOpen?: boolean;
  text: string;
  commit: (text: string, cursor: number) => void;
}) {
  const ownerKey = `collaboration:${input.environmentId}:${input.owner}`;
  const speech = useEnvironmentSpeechInput({
    environmentId: input.environmentId,
    projectId: input.projectId,
    projectName: input.projectName,
    disabled: input.disabled,
    ownerKey,
    offerSetup: false,
    readsActivity: false,
    allowDraftEdits: true,
    waitForDraft: (signal) => input.editor.current?.waitForComposition(signal),
    readDraft: () => {
      const editor = input.editor.current;
      const text = editor?.readSnapshot().value ?? input.text;
      return {
        text,
        selection: editor?.readSelectionRange() ?? { start: text.length, end: text.length },
      };
    },
    commitDraft: (text, selection) => {
      input.commit(text, selection.end);
      input.editor.current?.requestSelectionRange(text, selection);
    },
  });
  const shortcutLabel = useDictationShortcut({
    speech,
    keybindings: useGroupKeybindings(),
    disabled: input.disabled,
    terminalOpen: false,
    menuOpen: !!input.menuOpen,
    modelPickerOpen: !!input.modelPickerOpen,
    ...(input.targetRef && { targetRef: input.targetRef }),
  });
  return {
    active: speech.blocksSubmission,
    controls: (
      <TextFieldSpeechControls
        speech={{ ...speech, ownerKey, shortcutLabel }}
        disabled={input.disabled}
      />
    ),
  };
}
