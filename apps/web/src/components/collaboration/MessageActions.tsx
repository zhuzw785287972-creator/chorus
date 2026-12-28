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
export function displayBody(m: Line) {
  const latest = m.edits?.at(-1);
  if (!latest) return m.body;
  const original = m.originalText;
  return (
    (original && m.body.endsWith(original) ? m.body.slice(0, -original.length) : "") + latest.text
  );
}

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
    try {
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
          setFailure(gt`原项目会话已解除关联或不可用，未重新发送。`);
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
    } finally {
      setBusy(false);
    }
  };
  const title =
    dialog === "edit"
      ? draft.queued
        ? gt`编辑排队消息`
        : gt`编辑消息`
      : dialog === "fork"
        ? gt`从这里新建会话`
        : dialog === "cancel"
          ? gt`取消排队`
          : dialog === "resend"
            ? gt`重新发送`
            : gt`编辑记录`;
  return (
    <>
      <Menu>
        <MenuTrigger render={<Button size="icon-xs" variant="ghost" aria-label={gt`消息操作`} />}>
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
              {queued ? gt`编辑排队消息` : gt`编辑消息`}
            </MenuItem>
          )}
          {!!revision && (
            <MenuItem onClick={() => setDialog("history")}>
              <History />
              {gt`编辑记录`}
            </MenuItem>
          )}
          {edit && !queued && (
            <MenuItem onClick={() => setDialog("resend")}>
              <Send />
              {gt`重新发送`}
            </MenuItem>
          )}
          {edit && queued && (
            <>
              <MenuItem
                onClick={() =>
                  void send({ kind: "queueMessage", room, seq, action: "next", revision })
                }
              >{gt`下一条处理`}</MenuItem>
              <MenuItem
                onClick={() => {
                  setDraft({ value: text, revision, queued });
                  setDialog("cancel");
                }}
              >{gt`取消排队`}</MenuItem>
            </>
          )}
          {writable && (
            <MenuItem onClick={() => setDialog("fork")}>
              <GitFork />
              {gt`从这里新建会话`}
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
                <Button variant="outline" disabled={busy} onClick={close}>{gt`取消`}</Button>
              )}
              <Button
                disabled={
                  busy ||
                  (dialog === "edit" && (!draft.value.trim() || draft.value.trim() === text))
                }
                onClick={() => void save()}
              >
                {dialog === "history"
                  ? gt`关闭`
                  : dialog === "edit"
                    ? gt`保存`
                    : dialog === "fork"
                      ? gt`新建会话`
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
                      {i ? gt`修订 ${{ i }}` : gt`原文`} · {new Date(entry.at).toLocaleString()}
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
                  ? gt`保留原接收人，开始处理前可以修改。`
                  : gt`更正仅在聊天记录中显示。需要 Agent 再处理时，请选择「重新发送」。`}
              </p>
            </>
          ) : (
            <>
              <p>
                {dialog === "fork"
                  ? gt`复制到这条消息为止的对话。新会话独立，保留附件名称，不继承工作记录或开发授权。`
                  : dialog === "cancel"
                    ? gt`保留这条消息，停止等待处理。`
                    : gt`将当前内容作为新消息发给原接收人。`}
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
