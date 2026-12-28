import { useGT } from "gt-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { createLocalFileStore } from "../../lib/localFileStore";
import { toastManager } from "../ui/toast";
import type { Draft } from "./Workspace";

const store = createLocalFileStore("chorus:room-drafts", "drafts");
type Drafts = Record<string, Draft>;

export function useRoomDrafts(scope: string) {
  const gt = useGT();
  const state = useState<Drafts>({});
  const [drafts, setDrafts] = state;
  const previous = useRef<Drafts>({});
  const warned = useRef(false);
  const warn = useEffectEvent(() => {
    if (warned.current) return;
    warned.current = true;
    toastManager.add({ type: "error", title: gt`无法读写本机草稿，请在关闭前保留内容。` });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- 读取本机草稿时不覆盖当前窗口已经输入的内容。
  useEffect(() => {
    if (!scope || typeof indexedDB === "undefined") return;
    let closed = false;
    void store<{ room: string; draft: Draft }[]>("readonly", (s) =>
      s.getAll(IDBKeyRange.bound([scope], [scope, []])),
    )
      .then((rows) => {
        if (closed || !rows?.length) return;
        const loaded: Drafts = Object.fromEntries(rows.map((r) => [r.room, r.draft]));
        previous.current = { ...loaded, ...previous.current };
        setDrafts((old) => ({ ...loaded, ...old }));
      })
      .catch(() => {
        if (!closed) warn();
      });
    return () => {
      closed = true;
    };
  }, [scope, setDrafts]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- 每次只更新有变更的会话，不覆盖其他窗口的草稿。
  useEffect(() => {
    if (!scope || typeof indexedDB === "undefined") return;
    const changed = Object.entries(drafts).filter(
      ([room, draft]) => draft !== previous.current[room],
    );
    previous.current = drafts;
    if (!changed.length) return;
    void store("readwrite", (s) => {
      for (const [room, draft] of changed) {
        const key = [scope, room];
        if (
          !draft.text &&
          !draft.files.length &&
          !draft.quote &&
          !draft.model &&
          !draft.targetRoom &&
          !draft.prepareWorktree
        ) {
          s.delete(key);
        } else {
          s.put({ room, draft: { ...draft, submitting: false } }, key);
        }
      }
    }).catch(() => warn());
  }, [scope, drafts]);
  return state;
}
