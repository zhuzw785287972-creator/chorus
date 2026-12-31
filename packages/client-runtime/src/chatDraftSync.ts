import type { CollaborationDraft } from "@t3tools/contracts/collaboration";

type Client = {
  save: (input: CollaborationDraft) => Promise<CollaborationDraft | undefined>;
  apply: (row: CollaborationDraft) => void;
  warn: (reason: "conflict" | "failed") => void;
};
type Pending = {
  text: string | null;
  revision: number;
  timer?: ReturnType<typeof setTimeout> | undefined;
  saving?: boolean;
};

// 每个会话只保留最后一次编辑。未收到上一笔回执前，不用旧版本号提交下一笔。
export function createChatDraftSync() {
  const known = new Map<string, CollaborationDraft>();
  const pending = new Map<string, Pending>();
  let client: Client | undefined;

  const flush = async (room: string) => {
    const item = pending.get(room);
    if (!client || !item || item.saving) return;
    clearTimeout(item.timer);
    item.timer = undefined;
    item.saving = true;
    const { text, revision } = item;
    const saved = await client.save({ room, text, revision }).catch(() => undefined);
    item.saving = false;
    if (pending.get(room) !== item) return;
    if (!saved) {
      client?.warn("failed");
      return;
    }
    const seen = known.get(room);
    const latest = seen && seen.revision > saved.revision ? seen : saved;
    known.set(room, latest);
    if (latest.text !== text && latest.text !== item.text) {
      pending.delete(room);
      // 同时编辑时保留本机输入。发送或丢弃时，另一台设备的新稿仍应可见。
      if (item.text === null) client?.apply(latest);
      client?.warn("conflict");
      return;
    }
    if (item.text === latest.text) {
      pending.delete(room);
      return;
    }
    item.revision = latest.revision;
    if (!item.timer) void flush(room);
  };
  const edit = (room: string, text: string | null) => {
    const row = known.get(room);
    const previous = pending.get(room);
    if (!previous && row?.text === text) return;
    const item = previous ?? { revision: row?.revision ?? 0, text };
    item.text = text;
    pending.set(room, item);
    clearTimeout(item.timer);
    item.timer = undefined;
    if (text === null) void flush(room);
    else {
      // oxlint-disable-next-line effecttsgo/global-timers -- 同步由桌面和 RN 输入框共同管理，不在 Effect 运行时内。
      item.timer = setTimeout(() => {
        item.timer = undefined;
        void flush(room);
      }, 400);
    }
  };
  const connect = (rows: ReadonlyMap<string, CollaborationDraft>, next: Client) => {
    const reconnect = !client;
    client = next;
    for (const [room, row] of rows) {
      if ((known.get(room)?.revision ?? 0) >= row.revision) continue;
      known.set(room, row);
      if (!pending.has(room)) client.apply(row);
    }
    if (reconnect) for (const room of pending.keys()) void flush(room);
  };
  let listed: Set<string> | undefined;
  // 完整列表包含回收站。首次连接核对本机缓存，之后只清理从列表消失的会话，
  // 避免误删刚创建、还没收到服务端通知的会话。
  const reconcile = (
    rooms: readonly { readonly id: string }[],
    cached: Iterable<string>,
    purge: (removed: readonly string[]) => void,
  ) => {
    const current = new Set(rooms.map((room) => room.id));
    const removed: string[] = [];
    for (const room of listed ?? cached) {
      if (!room || room.startsWith("work:") || current.has(room)) continue;
      clearTimeout(pending.get(room)?.timer);
      pending.delete(room);
      known.delete(room);
      removed.push(room);
    }
    listed = current;
    if (removed.length) purge(removed);
  };
  const disconnect = () => {
    client = undefined;
  };
  const flushAll = () => {
    for (const room of pending.keys()) void flush(room);
  };
  return { edit, connect, reconcile, disconnect, flushAll };
}
