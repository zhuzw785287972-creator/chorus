import { displayBody } from "@t3tools/client-runtime/collaboration-chat";
import { useGT } from "gt-react";
import type { CollaborationState } from "@t3tools/contracts/collaboration";
import { Ellipsis, GitFork, History, Pencil, Send } from "lucide-react";
import { useState } from "react";
import { randomUUID } from "../../lib/utils";
import { Menu, MenuTrigger, MenuPopup, MenuItem } from "../ui/menu";
import { Button } from "../ui/button";
import { Textarea } from "../ui/textarea";
import { Modal } from "./Directory";
import { useCompany } from "./Workspace";

type Line = CollaborationState["messages"][number];
export { displayBody };

export function MessageActions({ line: m, queued }: { line: Line; queued: boolean }) {
  const gt = useGT();
  const { operate, current, room, send, selectRoom, connected, data, setFailure } = useCompany();
  const [dialog, setDialog] = useState<"edit" | "history" | "fork" | "cancel" | "resend" | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState({ value: "", revision: 0, queued: false });
  const writable = operate && connected && !current?.archived && !current?.deleted;
  const revision = m.edits?.length ?? 0;
  const text = m.edits?.at(-1)?.text ?? m.originalText ?? m.body;
  const edit = !!m.recipient && writable && !m.canceled && !m.copied;
  const seq = m.seq;
  if (!writable && !revision) return null;
  const close = () => {
    if (!busy) setDialog(null);
  };
  const save = async () => {
    if (busy) return;
    setBusy(true);
    const applyAction = async () => {
      const value = draft.value.trim();
      if (dialog === "fork") {
        const id = randomUUID();
        if (await send({ kind: "forkRoom", room, seq, id })) selectRoom(id);
      } else if (dialog === "history") close();
      else if (dialog === "resend") {
        const target = m.targetRoom
          ? data?.rooms.find(
              (r) => r.id === m.targetRoom && r.origin === room && !r.archived && !r.deleted,
            )
          : undefined;
        if (m.targetRoom && !target) {
          setFailure(
            gt`The original project chat is no longer linked or available. The message wasn’t resent.`,
          );
          return;
        }
        if (
          m.recipient &&
          current &&
          (await send({
            kind: "send",
            ...(target && {
              targetRoom: target.id,
              targetWorkspaceVersion: target.workspaceVersion,
            }),
            room,
            requestId: randomUUID(),
            text,
            to: m.recipient,
            ...(m.recipients && { recipients: m.recipients }),
            files: m.files,
            ...(m.quote !== null && { quote: m.quote }),
            ...(!current.global && { workspaceVersion: current.workspaceVersion }),
          }))
        )
          close();
      } else if (dialog === "cancel") {
        if (
          await send({
            kind: "queueMessage",
            room,
            seq,
            action: "cancel",
            revision: draft.revision,
          })
        )
          close();
      } else if (
        await send(
          draft.queued
            ? {
                kind: "queueMessage",
                room,
                seq,
                action: "edit",
                text: value,
                revision: draft.revision,
              }
            : { kind: "editMessage", room, seq, text: value, revision: draft.revision },
        )
      )
        close();
    };
    return applyAction().finally(() => {
      setBusy(false);
    });
  };
  const title =
    dialog === "edit"
      ? draft.queued
        ? gt`Edit queued message`
        : gt`Edit message`
      : dialog === "fork"
        ? gt`Start a new chat from here`
        : dialog === "cancel"
          ? gt`Remove from queue`
          : dialog === "resend"
            ? gt`Resend`
            : gt`Edit history`;
  return (
    <>
      <Menu>
        <MenuTrigger
          render={<Button size="icon-xs" variant="ghost" aria-label={gt`Message actions`} />}
        >
          <Ellipsis />
        </MenuTrigger>
        <MenuPopup align="end">
          {edit && (
            <MenuItem
              onClick={() => {
                setDraft({ value: text, revision, queued });
                setDialog("edit");
              }}
            >
              <Pencil />
              {queued ? gt`Edit queued message` : gt`Edit message`}
            </MenuItem>
          )}
          {!!revision && (
            <MenuItem onClick={() => setDialog("history")}>
              <History />
              {gt`Edit history`}
            </MenuItem>
          )}
          {edit && !queued && (
            <MenuItem onClick={() => setDialog("resend")}>
              <Send />
              {gt`Resend`}
            </MenuItem>
          )}
          {edit && queued && (
            <>
              <MenuItem
                onClick={() =>
                  void send({ kind: "queueMessage", room, seq, action: "next", revision })
                }
              >{gt`Process next`}</MenuItem>
              <MenuItem
                onClick={() => {
                  setDraft({ value: text, revision, queued });
                  setDialog("cancel");
                }}
              >{gt`Remove from queue`}</MenuItem>
            </>
          )}
          {writable && (
            <MenuItem onClick={() => setDialog("fork")}>
              <GitFork />
              {gt`Start a new chat from here`}
            </MenuItem>
          )}
        </MenuPopup>
      </Menu>
      {dialog && (
        <Modal
          title={title}
          close={close}
          foot={
            <>
              {dialog !== "history" && (
                <Button variant="outline" disabled={busy} onClick={close}>{gt`Cancel`}</Button>
              )}
              <Button
                disabled={
                  busy ||
                  (dialog === "edit" && (!draft.value.trim() || draft.value.trim() === text))
                }
                onClick={() => void save()}
              >
                {dialog === "history"
                  ? gt`Close`
                  : dialog === "edit"
                    ? gt`Save`
                    : dialog === "fork"
                      ? gt`New thread`
                      : title}
              </Button>
            </>
          }
        >
          {dialog === "history" ? (
            <div className="grid gap-3">
              {[{ text: m.originalText ?? m.body, at: m.at }, ...(m.edits ?? [])].map(
                (entry, i) => (
                  <div key={entry.at + entry.text}>
                    <div className="text-xs text-muted-foreground">
                      {i ? gt`Revision ${{ i }}` : gt({ context: "Original message" })`Original`} ·{" "}
                      {new Date(entry.at).toLocaleString()}
                    </div>
                    <div className="mt-1 whitespace-pre-wrap break-words">{entry.text}</div>
                  </div>
                ),
              )}
            </div>
          ) : dialog === "edit" ? (
            <>
              <Textarea
                autoFocus
                aria-label={title}
                rows={5}
                maxLength={12000}
                value={draft.value}
                onChange={(e) => setDraft({ ...draft, value: e.target.value })}
              />
              <p className="text-sm text-muted-foreground">
                {draft.queued
                  ? gt`You can edit the message before processing starts. The recipients will stay the same.`
                  : gt`Edits only appear in chat history. Choose “Resend” to have the Agent process the message again.`}
              </p>
            </>
          ) : (
            <>
              <p>
                {dialog === "fork"
                  ? gt`Copy the conversation up to this message into a separate chat. Attachment names are kept. Work history and development permissions aren’t copied.`
                  : dialog === "cancel"
                    ? gt`Keep this message in the chat and remove it from the queue.`
                    : gt`Send the current text as a new message to the original recipients.`}
              </p>
              <div className="line-clamp-5 break-words rounded-lg bg-muted p-3 text-sm">
                {displayBody(m)}
              </div>
            </>
          )}
        </Modal>
      )}
    </>
  );
}
