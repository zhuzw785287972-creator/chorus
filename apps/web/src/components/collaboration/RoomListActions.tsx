import { settlePromise } from "@t3tools/client-runtime/state/runtime";
import { recentGlobalChat } from "@t3tools/client-runtime/collaboration-chat";
import { contextMenuSourceOf } from "../../contextMenuSource";
import type { CollaborationCommand } from "@t3tools/contracts/collaboration";
import type { ContextMenuItem } from "@t3tools/contracts/ipc";
import { useGT, useMessages } from "gt-react";
import { useState, type MouseEvent } from "react";
import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { usePrimarySettings } from "../../hooks/useSettings";
import { readLocalApi } from "../../localApi";
import { pickSnoozePreset, resolveSnoozePresets } from "../Sidebar.snooze";
import { requestCustomSnooze } from "../customSnoozeDialogStore";
import {
  Autocomplete,
  AutocompleteInput,
  AutocompleteItem,
  AutocompleteList,
  AutocompletePopup,
} from "../ui/autocomplete";
import { Ellipsis } from "lucide-react";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { toastManager } from "../ui/toast";
import { Modal } from "./Directory";
import type { RoomListState } from "./RoomList";
import { roomView, unusedRoom, type Room } from "./roomSections";

type Organize = Extract<CollaborationCommand, { kind: "organize" }>;
type Action = Organize["action"];
type MenuId = Action | "copy" | "select" | "ungroup" | "wake" | `snooze:${string}`;
type Edit = { action: "rename" | "group" | "delete" | "purge"; rooms: Room[]; emptyOnly?: boolean };

export function useRoomActions(
  state: RoomListState,
  setSelection?: (ids: string[] | null) => void,
) {
  const gt = useGT();
  const messages = useMessages();
  const { timestampFormat, confirmThreadArchive, confirmThreadUnpin, confirmThreadDelete } =
    usePrimarySettings();
  const { send, data, room, selectRoom, environmentId, operate, draftRef } = state;
  const [edit, setEdit] = useState<Edit | null>(null);
  const { copyToClipboard } = useCopyToClipboard({
    onCopy: () => toastManager.add({ type: "success", title: gt`Chat link copied` }),
    onError: () => toastManager.add({ type: "error", title: gt`Couldn’t copy chat link` }),
  });

  const apply = async (rooms: Room[], action: Action, value?: string, emptyOnly = false) => {
    const [first, ...rest] = rooms;
    if (!first) return;
    const ids: [string, ...string[]] = [first.id, ...rest.map((r) => r.id)];
    if (emptyOnly && rooms.some((r) => !unusedRoom(r, data.active, draftRef.current[r.id]))) {
      toastManager.add({
        type: "warning",
        title: gt`This chat is no longer empty. Select it again.`,
      });
      return;
    }
    if (
      !(await send({
        kind: "organize",
        rooms: ids,
        action,
        ...(value !== undefined && { value }),
        ...(emptyOnly && { emptyOnly }),
        ...(action === "read" && {
          through: rooms.reduce((last, r) => Math.max(last, r.lastSeq ?? 0), 0),
        }),
      }))
    )
      return;
    setEdit(null);
    setSelection?.(null);
    if ((action === "archive" || action === "delete" || action === "purge") && ids.includes(room))
      selectRoom("");
  };

  const pick = async <T extends string>(event: MouseEvent, menu: ContextMenuItem<T>[]) => {
    const api = readLocalApi();
    if (!menu.length || !api) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const position =
      event.type === "contextmenu"
        ? { x: event.clientX, y: event.clientY }
        : { x: rect.left, y: rect.bottom };
    const source = contextMenuSourceOf(event);
    const result = await settlePromise(() => api.contextMenu.show(menu, position, source));
    if (result._tag === "Failure") {
      toastManager.add({ type: "error", title: gt`Couldn’t open chat actions` });
      return;
    }
    return result.value;
  };
  const showDraftMenu = async (event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const api = readLocalApi();
    const draft = draftRef.current[""];
    if (!api || !operate || draft?.submitting) return;
    const choice = await pick(event, [
      { id: "edit", label: gt`Keep editing` },
      { id: "discard", label: gt`Discard draft…`, destructive: true, icon: "trash" },
    ]);
    if (choice === "edit") selectRoom("");
    if (choice !== "discard") return;
    const result = await settlePromise(() =>
      api.dialogs.confirm(
        gt`Discard this draft? Synced text and local draft attachments will be permanently removed.`,
      ),
    );
    if (result._tag !== "Success" || !result.value) return;
    if (draftRef.current[""] !== draft) {
      toastManager.add({
        type: "warning",
        title: gt`The draft has changed. Please confirm again.`,
      });
      return;
    }
    state.draftActionRef.current?.(false);
    const recent = recentGlobalChat(data.rooms);
    if (!room && recent) selectRoom(recent.id);
  };
  const showMenu = async (event: MouseEvent, rooms: Room[]) => {
    event.preventDefault();
    event.stopPropagation();
    const [first] = rooms;
    const api = readLocalApi();
    if (!first || !api || !environmentId) return;
    const single = rooms.length === 1;
    const live = roomView(first) === "live";
    const deleted = roomView(first) === "trash";
    const presets = resolveSnoozePresets(new Date(), timestampFormat, environmentId, messages);
    const menu: ContextMenuItem<MenuId>[] = [];
    if (operate && live) {
      menu.push(
        rooms.every((r) => r.pinned)
          ? { id: "unpin", label: gt({ context: "Unpin a chat" })`Unpin`, icon: "pin-off" }
          : { id: "pin", label: gt`Pin`, icon: "pin" },
      );
      if (single) menu.push({ id: "rename", label: gt`Rename…`, icon: "pencil" });
      if (rooms.some((r) => r.unread)) menu.push({ id: "read", label: gt`Mark as read` });
      if (rooms.some((r) => !r.unread && r.lastSeq))
        menu.push({ id: "unread", label: gt`Mark as unread` });
      menu.push({ id: "group", label: gt`Move to group…`, separatorBefore: true });
      if (rooms.some((r) => r.group))
        menu.push({
          id: "ungroup",
          label: gt({ context: "Remove a chat from its group" })`Remove from group`,
        });
      if (rooms.some((r) => r.snoozedUntil && Date.parse(r.snoozedUntil) > Date.now())) {
        menu.push({ id: "wake", label: gt`Unsnooze` });
      }
      menu.push({
        id: "snooze",
        label: gt`Snooze`,
        icon: "clock",
        children: [
          ...presets.map((p) => ({
            id: `snooze:${p.id}` as const,
            label: p.label,
            detail: p.whenLabel,
          })),
          { id: "snooze:custom", label: gt`Custom time…`, separatorBefore: presets.length > 0 },
        ],
      });
      menu.push(
        rooms.every((r) => r.done)
          ? { id: "undone", label: gt`Mark as incomplete` }
          : { id: "done", label: gt`Mark as complete`, icon: "check" },
      );
    }
    if (single && !deleted)
      menu.push({
        id: "copy",
        label: gt`Copy chat link`,
        icon: "copy",
        separatorBefore: menu.length > 0,
      });
    if (operate) {
      if (single && setSelection) menu.push({ id: "select", label: gt`Select multiple` });
      menu.push(
        live
          ? { id: "archive", label: gt`Archive`, icon: "archive", separatorBefore: true }
          : { id: "restore", label: gt`Restore chat`, icon: "archive-restore" },
      );
      menu.push(
        deleted
          ? { id: "purge", label: gt`Delete permanently…`, destructive: true, icon: "trash" }
          : { id: "delete", label: gt`Move to Trash…`, destructive: true, icon: "trash" },
      );
    }
    const chosen = await pick(event, menu);
    if (!chosen) return;
    if (chosen.startsWith("snooze:")) {
      const choice =
        chosen === "snooze:custom"
          ? await requestCustomSnooze()
          : pickSnoozePreset(
              presets,
              chosen.slice("snooze:".length),
              timestampFormat,
              environmentId,
              messages,
            );
      if (choice) await apply(rooms, "snooze", choice.snoozedUntil);
      return;
    }
    switch (chosen) {
      case "copy": {
        const link = new URL("/collaboration", window.location.href);
        link.searchParams.set("room", first.id);
        copyToClipboard(link.href);
        break;
      }
      case "select":
        setSelection?.(rooms.map((r) => r.id));
        break;
      case "archive":
      case "unpin": {
        if (chosen === "archive" ? confirmThreadArchive : confirmThreadUnpin) {
          const count = rooms.length;
          const title = first.title;
          const question =
            chosen === "archive"
              ? single
                ? gt`Archive “${{ title }}”?`
                : gt`Archive selected chats (${{ count }})?`
              : single
                ? gt`Unpin “${{ title }}”?`
                : gt`Unpin selected chats (${{ count }})?`;
          const answer = await settlePromise(() => api.dialogs.confirm(question));
          if (answer._tag === "Failure" || !answer.value) return;
        }
        await apply(rooms, chosen);
        break;
      }
      case "group":
      case "rename":
      case "purge":
      case "delete":
        if (chosen === "delete" && !confirmThreadDelete) {
          await apply(rooms, chosen);
          break;
        }
        setEdit({ action: chosen, rooms });
        break;
      case "ungroup":
        await apply(rooms, "group", "");
        break;
      case "wake":
        await apply(rooms, "snooze", "");
        break;
      default:
        await apply(rooms, chosen as Action);
    }
  };
  const clean = () => {
    const rooms = data.rooms.filter((r) => unusedRoom(r, data.active, draftRef.current[r.id]));
    if (rooms.length) setEdit({ action: "delete", rooms, emptyOnly: true });
    else toastManager.add({ type: "info", title: gt`No empty chats to clean up` });
  };
  const dialog = edit ? (
    <RoomEdit
      edit={edit}
      groups={[...new Set(data.rooms.flatMap((r) => (r.group && !r.deleted ? [r.group] : [])))]}
      close={() => setEdit(null)}
      save={(value) => apply(edit.rooms, edit.action, value, edit.emptyOnly)}
    />
  ) : null;
  const confirmPurge = (room: Room) => setEdit({ action: "purge", rooms: [room] });
  return { showMenu, showDraftMenu, clean, dialog, apply, confirmPurge };
}

function RoomEdit({
  edit,
  groups,
  close,
  save,
}: {
  edit: Edit;
  groups: string[];
  close: () => void;
  save: (value?: string) => Promise<void>;
}) {
  const gt = useGT();
  const { action, rooms, emptyOnly } = edit;
  const purge = action === "purge";
  const remove = action === "delete" || purge;
  const title = purge
    ? gt`Permanently delete chat`
    : remove
      ? emptyOnly
        ? gt`Clean up empty chats`
        : gt`Move to Trash`
      : action === "rename"
        ? gt`Rename chat`
        : gt`Move to group`;
  const [value, setValue] = useState(action === "rename" ? (rooms[0]?.title ?? "") : "");
  const [query, setQuery] = useState<string | null>(null);
  const options = groups.filter(
    (name) => name !== value && name.toLowerCase().includes(query ?? ""),
  );
  const [busy, setBusy] = useState(false);
  const count = rooms.length;
  return (
    <Modal
      title={title}
      close={() => {
        if (!busy) close();
      }}
      foot={
        <>
          <Button variant="outline" size="sm" onClick={close} disabled={busy}>{gt`Cancel`}</Button>
          <Button
            variant={remove ? "destructive" : "default"}
            size="sm"
            type="submit"
            form="room-action"
            disabled={busy || (!remove && !value.trim())}
          >
            {purge ? gt`Delete permanently` : remove ? gt`Move to Trash` : gt`Save`}
          </Button>
        </>
      }
    >
      <form
        id="room-action"
        onSubmit={(event) => {
          event.preventDefault();
          if (busy || (!remove && !value.trim())) return;
          setBusy(true);
          void save(remove ? undefined : value.trim()).finally(() => setBusy(false));
        }}
      >
        {purge ? (
          <div className="space-y-2 text-sm">
            <p className="wrap-anywhere">
              {count === 1
                ? gt`Permanently delete “${{ name: rooms[0]!.title }}”?`
                : gt`Permanently delete selected chats (${{ count }})?`}
            </p>
            <p className="text-muted-foreground">{gt`Chat history and drafts will be permanently deleted. Other chats, code, worktrees, and native Agent sessions will be kept.`}</p>
          </div>
        ) : remove ? (
          <div className="space-y-2 text-sm">
            <p className="wrap-anywhere">
              {count === 1
                ? gt`Move “${{ name: rooms[0]!.title }}” to Trash?`
                : gt`Move selected chats (${{ count }}) to Trash?`}
            </p>
            <p className="text-muted-foreground">{gt`You can restore chats from Trash. Code, worktrees, and native Agent sessions will be kept.`}</p>
          </div>
        ) : (
          <div className="space-y-2">
            <Label htmlFor="room-value">
              {action === "rename" ? gt`Chat name` : gt`Group name`}
            </Label>
            {action === "rename" ? (
              <Input
                id="room-value"
                value={value}
                maxLength={120}
                onChange={(e) => setValue(e.target.value)}
                onFocus={(e) => e.target.select()}
                autoFocus
              />
            ) : (
              <Autocomplete
                items={options}
                value={value}
                mode="none"
                openOnInputClick
                open={query !== null && !!options.length}
                onOpenChange={(open, { reason }) => {
                  if (reason !== "input-change") setQuery(open ? "" : null);
                }}
                onValueChange={(name, { reason }) => {
                  setValue(name);
                  setQuery(reason === "input-change" ? name.trim().toLowerCase() : null);
                }}
              >
                <AutocompleteInput
                  id="room-value"
                  autoFocus
                  maxLength={60}
                  placeholder={gt`Select or enter a group name`}
                  showTrigger={groups.length > 0}
                />
                <AutocompletePopup className="w-(--anchor-width)">
                  <AutocompleteList scrollAreaClassName="max-h-60">
                    {options.map((name) => (
                      <AutocompleteItem key={name} value={name}>
                        <span dir="auto" className="min-w-0 wrap-anywhere">
                          {name}
                        </span>
                      </AutocompleteItem>
                    ))}
                  </AutocompleteList>
                </AutocompletePopup>
              </Autocomplete>
            )}
          </div>
        )}
      </form>
    </Modal>
  );
}

export function RoomOptions({ state, room }: { state: RoomListState; room: Room }) {
  const gt = useGT();
  const { showMenu, dialog } = useRoomActions(state);
  return (
    <>
      <Button
        size="icon-sm"
        variant="ghost-muted"
        aria-label={gt`Chat options`}
        title={gt`Chat options`}
        aria-haspopup="menu"
        onClick={(event) => void showMenu(event, [room])}
      >
        <Ellipsis />
      </Button>
      {dialog}
    </>
  );
}
