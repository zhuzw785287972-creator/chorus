import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useRoomSpeech } from "./RoomSpeech";
import { collaborationQueueOnly, collaborationTextOnly } from "@t3tools/contracts/collaboration";
import s from "./workspace.module.css";
import type { Execution, Profile } from "@t3tools/contracts/collaboration";
import { useGT, useMessages } from "gt-react";
import { ArrowUp, Paperclip, X } from "lucide-react";
import { useRef } from "react";
import { composerSubmissionIntentForKey } from "../../composer-logic";
import {
  useHasSoftwareKeyboard,
  useSoftwareKeyboardOpen,
} from "../../hooks/useSoftwareKeyboardOpen";
import { randomUUID } from "../../lib/utils";
import {
  ComposerPromptEditorTiptap,
  type ComposerPromptEditorHandle,
} from "../ComposerPromptEditorTiptap";
import { EMPTY_COMPOSER_CONTEXT_RECORDS } from "../composerContextPresentation";
import { ComposerSurface, composerMainSurfaceClassName } from "../chat/ComposerSurface";
import { Button } from "../ui/button";
import { AgentModel, ResetModel, useCompanyProviders } from "./AgentModel";
import {
  roomFilePicker,
  validateBriefAttachments,
  withMessageAttachments,
} from "./messageAttachments";
import { roomFollowUp } from "./roomComposer";
import { Branch, type Draft, useCompany, useGroupKeybindings, useGroupMemory } from "./Workspace";

export function WorkComposer({
  environmentId,
  threadId,
  agent,
  run,
  onSent,
}: {
  onSent: (request?: string) => void;
  environmentId: EnvironmentId;
  threadId: string;
  agent: Profile;
  run: Execution | undefined;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { room, current, data, send, setFailure, connected, project, operate } = useCompany();
  const {
    drafts: [drafts, setDrafts],
  } = useGroupMemory();
  const { instance, settings } = useCompanyProviders(project?.id);
  const keybindings = useGroupKeybindings();
  const isSoftwareKeyboardOpen = useSoftwareKeyboardOpen();
  const hasSoftwareKeyboard = useHasSoftwareKeyboard();
  const editorRef = useRef<ComposerPromptEditorHandle>(null);
  const picker = useRef<HTMLInputElement>(null);
  const sending = useRef(false);
  const key = "work:" + threadId;
  const draft = drafts[key] ?? { text: "", files: [] };
  const update = (patch: Partial<Draft>) =>
    setDrafts((old) => ({ ...old, [key]: { ...(old[key] ?? { text: "", files: [] }), ...patch } }));
  const active = run?.state === "running";
  const append = active && run.mode !== "supervisor";
  const follow =
    run?.requested ??
    agent.model ??
    current?.model ??
    data?.profiles.find((p) => p.id === current?.manager)?.model;
  const currentMember = data?.members.some((m) => m.room === room && m.person === agent.id);
  const bound = data?.workThreads.some(
    (t) => t.current && t.threadId === threadId && t.person === agent.id,
  );
  const stopping =
    active &&
    data?.updates.some(
      (u) =>
        u.execution === run.id &&
        u.kind === "stop" &&
        (u.state === "pending" || u.state === "sent"),
    );
  const reason = !currentMember
    ? gt`This Agent has left the group chat`
    : !bound
      ? gt`Previous workspace · Read-only`
      : current?.archived
        ? gt`Archived. Restore the chat first`
        : !operate
          ? gt({ context: "Work session access" })`View only`
          : !agent.lead && !data?.enabled
            ? gt`Authorize the assistant to delegate first`
            : null;
  const disabled = !!draft.submitting || !connected || stopping || (append && !run.runId);
  const targetRef = useRef<HTMLDivElement>(null);
  const speech = useRoomSpeech({
    environmentId,
    projectId: project?.id,
    projectName: project?.title,
    owner: key,
    editor: editorRef,
    targetRef,
    disabled: !!reason || !!disabled || !follow,
    text: draft.text,
    commit: (text, cursor) => update({ text, cursor, requestId: undefined }),
  });
  if (!current || !data || !follow) return null;
  const model = active ? follow : (draft.model ?? follow);
  const snapshot = instance(model)?.snapshot;
  const brief = collaborationTextOnly(snapshot);
  const queueOnly = collaborationQueueOnly(snapshot);
  const queue = roomFollowUp(settings.followUpBehavior, queueOnly, draft.queued) === "queue";
  const addFiles = roomFilePicker(
    messages,
    draft.files,
    brief,
    (files) => update({ files, requestId: undefined }),
    setFailure,
  );
  if (reason)
    return <p className="border-t px-4 py-3 text-center text-xs text-muted-foreground">{reason}</p>;
  const status = !connected
    ? gt`Disconnected. Your draft was saved.`
    : stopping
      ? gt`Stopping`
      : append
        ? queue
          ? gt`Queue in original session · Sync to group chat`
          : gt`Add instructions for the current Agent · Sync to group chat`
        : active
          ? gt`Queue in group chat`
          : gt`Sync to group chat`;
  const text = draft.text.trim();
  const canSend = !disabled && !speech.active && (text || draft.files.length);
  const submit = async (alternate = false) => {
    if (sending.current || !canSend) return;
    if (text.length > 12000) return setFailure(gt`Messages can’t exceed 12,000 characters`);
    if (append && draft.files.length)
      return setFailure(
        gt`Only text can be added during a run. You can send attachments after this turn ends.`,
      );
    const requestId = draft.requestId ?? randomUUID();
    sending.current = true;
    update({ requestId, submitting: true });
    const sendDraft = async () => {
      if (brief && draft.files.length) {
        const error = await validateBriefAttachments(draft.files, text);
        if (error) return setFailure(error);
      }
      await withMessageAttachments(environmentId, draft.files, setFailure, async (files) => {
        const sent = await send(
          append
            ? {
                kind: "adjust",
                room,
                execution: run.id,
                action: roomFollowUp(settings.followUpBehavior, queueOnly, draft.queued, alternate),
                requestId,
                text,
              }
            : {
                kind: "send",
                room,
                workspaceVersion: current.workspaceVersion,
                requestId,
                to: agent.id,
                text,
                files,
                workReply: { threadId, model },
              },
        );
        if (sent) {
          setDrafts((old) => ({ ...old, [key]: { text: "", files: [] } }));
          onSent(append ? undefined : requestId);
        }
      });
    };
    return sendDraft()
      .catch(() => {
        setFailure(gt`Send failed. Your draft was saved.`);
      })
      .finally(() => {
        sending.current = false;
        update({ submitting: false });
      });
  };
  return (
    <div className="w-full shrink-0 px-3.25 pt-2" ref={targetRef} data-work-composer={threadId}>
      <ComposerSurface.Shell contextRow>
        <ComposerSurface.Host>
          <div className={composerMainSurfaceClassName()}>
            <div className={s.box}>
              {draft.files.map((file, i) => (
                <Button
                  key={file.name + ":" + file.lastModified + ":" + file.size}
                  size="xs"
                  variant="secondary"
                  className="mb-1 max-w-full"
                  disabled={draft.submitting}
                  onClick={() =>
                    update({ files: draft.files.filter((_, n) => n !== i), requestId: undefined })
                  }
                >
                  <span className="truncate">{file.name}</span>
                  <X />
                </Button>
              ))}
              <ComposerPromptEditorTiptap
                draftKey={key}
                richTextEnabled={settings.composerRichTextEnabled}
                editorRef={editorRef}
                ariaLabel={gt`Work session message · ${{ name: agent.name }}`}
                value={draft.text}
                cursor={draft.cursor ?? draft.text.length}
                skills={[]}
                contextRecords={EMPTY_COMPOSER_CONTEXT_RECORDS}
                disabled={!!draft.submitting}
                className="min-h-11.75 max-h-36"
                placeholder={
                  append
                    ? gt`Add instructions for ${{ name: agent.name }}…`
                    : gt`Message ${{ name: agent.name }}…`
                }
                onChange={(value, cursor, _expanded, _near, _refs, changed) =>
                  update({ text: value, cursor, ...(changed ? { requestId: undefined } : {}) })
                }
                onCommandKeyDown={(key, event) => {
                  if (key !== "Enter" || event.shiftKey) return false;
                  if (event.repeat) return true;
                  const intent = composerSubmissionIntentForKey({
                    event,
                    keybindings,
                    context: {},
                    isSoftwareKeyboardOpen,
                    hasSoftwareKeyboard,
                    isDraftThread: false,
                    isRunning: active,
                    sendShortcut: settings.sendShortcut,
                    prompt: draft.text,
                  });
                  if (intent !== "foreground" && !(intent === "alternate" && append)) return false;
                  void submit(intent === "alternate");
                  return true;
                }}
                onPaste={(event, readClipboard) => {
                  if (!event.clipboardData.files.length) {
                    readClipboard(false);
                    return;
                  }
                  event.preventDefault();
                  if (append) setFailure(gt`Only text can be added during a run.`);
                  else addFiles(event.clipboardData.files);
                }}
              />
              <div className="flex flex-wrap items-center gap-1">
                <input
                  hidden
                  type="file"
                  multiple
                  ref={picker}
                  onChange={(event) => {
                    if (event.target.files) addFiles(event.target.files);
                    event.target.value = "";
                  }}
                />
                <Button
                  size="icon-sm"
                  variant="ghost-muted"
                  aria-label={gt`Attach a file to the work session`}
                  disabled={append || !!draft.submitting}
                  onClick={() => picker.current?.click()}
                >
                  <Paperclip />
                </Button>
                <AgentModel
                  value={active ? model : (draft.model ?? null)}
                  inherit={follow}
                  followLabel={gt`Follow Agent default`}
                  projectId={project?.id ?? null}
                  global={!!current.global}
                  disabled={disabled || active}
                  onChange={(next) => update({ model: next, requestId: undefined })}
                />
                {draft.model && !active && (
                  <ResetModel
                    disabled={disabled}
                    reset={() => update({ model: null, requestId: undefined })}
                  />
                )}
                {append && !queueOnly && (
                  <Button
                    size="xs"
                    variant="ghost-muted"
                    disabled={disabled}
                    aria-pressed={queue}
                    onClick={() => update({ queued: !queue, requestId: undefined })}
                  >
                    {queue ? gt`Queue in original session` : gt`Send immediately`}
                  </Button>
                )}
                {speech.controls}
                <Button
                  data-send=""
                  className="ml-auto shrink-0"
                  size="icon"
                  aria-label={gt`Send to ${{ name: agent.name }}`}
                  aria-description={status}
                  disabled={!canSend}
                  onClick={() => void submit()}
                >
                  <ArrowUp />
                </Button>
              </div>
            </div>
          </div>
        </ComposerSurface.Host>
        <ComposerSurface.ContextStrip>
          <span className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
            {project && <Branch project={project} room={current} />}
          </span>
          <span
            role="status"
            className="ml-auto truncate text-xs text-muted-foreground"
            aria-description={status}
          >
            {status}
          </span>
        </ComposerSurface.ContextStrip>
      </ComposerSurface.Shell>
    </div>
  );
}
