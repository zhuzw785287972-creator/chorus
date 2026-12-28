import { settlePromise } from "@t3tools/client-runtime/state/runtime";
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
type Edit = { action: "rename" | "group" | "delete"; rooms: Room[]; emptyOnly?: boolean };

export function useRoomActions(state: RoomListState, setSelection: (ids: string[] | null) => void) {
  const gt = useGT();
  const messages = useMessages();
  const { timestampFormat } = usePrimarySettings();
  const { send, data, room, selectRoom, environmentId, operate, draftRef } = state;
  const [edit, setEdit] = useState<Edit | null>(null);
  const { copyToClipboard } = useCopyToClipboard({
    onCopy: () => toastManager.add({ type: "success", title: gt`已复制会话链接` }),
    onError: () => toastManager.add({ type: "error", title: gt`复制会话链接失败` }),
  });

  const apply = async (rooms: Room[], action: Action, value?: string, emptyOnly = false) => {
    const [first, ...rest] = rooms;
    if (!first) return;
    const ids: [string, ...string[]] = [first.id, ...rest.map((r) => r.id)];
    if (emptyOnly && rooms.some((r) => !unusedRoom(r, data.active, draftRef.current[r.id]))) {
      toastManager.add({ type: "warning", title: gt`会话已有内容，请重新选择。` });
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
    setSelection(null);
    if ((action === "archive" || action === "delete") && ids.includes(room)) selectRoom("");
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
          ? { id: "unpin", label: gt`取消置顶`, icon: "pin-off" }
          : { id: "pin", label: gt`置顶`, icon: "pin" },
      );
      if (single) menu.push({ id: "rename", label: gt`重命名…`, icon: "pencil" });
      if (rooms.some((r) => r.unread)) menu.push({ id: "read", label: gt`标为已读` });
      if (rooms.some((r) => !r.unread && r.lastSeq))
        menu.push({ id: "unread", label: gt`标为未读` });
      menu.push({ id: "group", label: gt`移至分组…`, separatorBefore: true });
      if (rooms.some((r) => r.group)) menu.push({ id: "ungroup", label: gt`移出分组` });
      if (rooms.some((r) => r.snoozedUntil && Date.parse(r.snoozedUntil) > Date.now())) {
        menu.push({ id: "wake", label: gt`取消稍后处理` });
      }
      menu.push({
        id: "snooze",
        label: gt`稍后处理`,
        icon: "clock",
        children: [
          ...presets.map((p) => ({
            id: `snooze:${p.id}` as const,
            label: p.label,
            detail: p.whenLabel,
          })),
          { id: "snooze:custom", label: gt`自定义时间…`, separatorBefore: presets.length > 0 },
        ],
      });
      menu.push(
        rooms.every((r) => r.done)
          ? { id: "undone", label: gt`取消完成` }
          : { id: "done", label: gt`标为完成`, icon: "check" },
      );
    }
    if (single && !deleted)
      menu.push({
        id: "copy",
        label: gt`复制会话链接`,
        icon: "copy",
        separatorBefore: menu.length > 0,
      });
    if (operate) {
      if (single) menu.push({ id: "select", label: gt`多选` });
      menu.push(
        live
          ? { id: "archive", label: gt`归档`, icon: "archive", separatorBefore: true }
          : { id: "restore", label: gt`恢复会话`, icon: "archive-restore" },
      );
      if (!deleted)
        menu.push({ id: "delete", label: gt`移至回收站…`, destructive: true, icon: "trash" });
    }
    if (!menu.length) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const position =
      event.type === "contextmenu"
        ? { x: event.clientX, y: event.clientY }
        : { x: rect.left, y: rect.bottom };
    const source = contextMenuSourceOf(event);
    const result = await settlePromise(() => api.contextMenu.show(menu, position, source));
    if (result._tag === "Failure") {
      toastManager.add({ type: "error", title: gt`打开会话操作失败` });
      return;
    }
    const chosen = result.value;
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
        setSelection(rooms.map((r) => r.id));
        break;
      case "group":
      case "rename":
      case "delete":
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
    else toastManager.add({ type: "info", title: gt`没有可清理的空白会话` });
  };
  const dialog = edit ? (
    <RoomEdit
      edit={edit}
      groups={[...new Set(data.rooms.flatMap((r) => (r.group && !r.deleted ? [r.group] : [])))]}
      close={() => setEdit(null)}
      save={(value) => apply(edit.rooms, edit.action, value, edit.emptyOnly)}
    />
  ) : null;
  return { showMenu, clean, dialog, apply };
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
  const remove = action === "delete";
  const title = remove
    ? emptyOnly
      ? gt`清理空白会话`
      : gt`移至回收站`
    : action === "rename"
      ? gt`重命名会话`
      : gt`移至分组`;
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
          <Button variant="outline" size="sm" onClick={close} disabled={busy}>{gt`取消`}</Button>
          <Button
            variant={remove ? "destructive" : "default"}
            size="sm"
            type="submit"
            form="room-action"
            disabled={busy || (!remove && !value.trim())}
          >
            {remove ? gt`移至回收站` : gt`保存`}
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
        {remove ? (
          <div className="space-y-2 text-sm">
            <p className="wrap-anywhere">
              {count === 1
                ? gt`确定将「${{ name: rooms[0]!.title }}」移至回收站？`
                : gt`确定将选中的 ${{ count }} 个会话移至回收站？`}
            </p>
            <p className="text-muted-foreground">{gt`可在回收站恢复。不会删除代码、工作树或 Agent 原生会话。`}</p>
          </div>
        ) : (
          <div className="space-y-2">
            <Label htmlFor="room-value">{action === "rename" ? gt`会话名称` : gt`分组名称`}</Label>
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
                  placeholder={gt`选择或输入分组名称`}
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
