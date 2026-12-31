import { useGT } from "gt-react";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { createChatDraftSync } from "@t3tools/client-runtime/collaboration-chat";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { createLocalFileStore } from "../../lib/localFileStore";
import { toastManager } from "../ui/toast";
import type { Draft, useCompany } from "./Workspace";

const store = createLocalFileStore("chorus:room-drafts", "drafts");
type Drafts = Record<string, Draft>;

const content = (room: string, draft?: Draft) => draft?.text || (!room && draft?.open ? "" : null);

export function useRoomDrafts(scope: string, company: ReturnType<typeof useCompany>) {
  const {
    draftRef,
    draftActionRef,
    setGlobalDraft,
    refreshDrafts,
    environmentId,
    connected,
    data,
    operate,
  } = company;
  const gt = useGT();
  const state = useState<Drafts>({});
  const [drafts, setDrafts] = state;
  const previous = useRef<Drafts>({});
  const [sync] = useState(createChatDraftSync);
  const [ready, setReady] = useState(!scope || typeof indexedDB === "undefined");
  const enabled = !!(scope && operate && data?.draftSync);
  const remote = useEnvironmentQuery(
    enabled && environmentId
      ? serverEnvironment.collaborationDrafts({ environmentId, input: {} })
      : null,
  );
  const save = useAtomCommand(serverEnvironment.collaborationSaveDraft, { reportFailure: false });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- 侧栏只在草稿标记切换时重绘，输入内容始终从当前会话读取。
  useLayoutEffect(() => {
    const before = draftRef.current;
    draftRef.current = drafts;
    setGlobalDraft(!!drafts[""]?.open);
    if (
      Object.keys(drafts).some(
        (key) =>
          !key.startsWith("work:") &&
          !!(before[key]?.text || before[key]?.files.length) !==
            !!(drafts[key]?.text || drafts[key]?.files.length),
      )
    )
      refreshDrafts((n) => n + 1);
    draftActionRef.current = (open) =>
      setDrafts((old) => ({
        ...old,
        "": open
          ? { ...(old[""] ?? { text: "", files: [] }), open: true }
          : { text: "", files: [] },
      }));
    return () => {
      draftActionRef.current = null;
    };
  }, [draftRef, draftActionRef, drafts, setDrafts, setGlobalDraft, refreshDrafts]);
  const warned = useRef(false);
  const warn = useEffectEvent(() => {
    if (warned.current) return;
    warned.current = true;
    toastManager.add({
      type: "error",
      title: gt`Can’t access local drafts. Save a copy before closing.`,
    });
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
      })
      .finally(() => {
        if (!closed) setReady(true);
      });
    return () => {
      closed = true;
    };
  }, [scope, setDrafts]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- 每次只更新有变更的会话，不覆盖其他窗口的草稿。
  useEffect(() => {
    if (!scope) return;
    const changed = Object.entries(drafts).filter(
      ([room, draft]) => draft !== previous.current[room],
    );
    for (const [room, draft] of changed) {
      if (room.startsWith("work:") || draft.execution) continue;
      const text = content(room, draft);
      if (text !== content(room, previous.current[room])) sync.edit(room, text);
    }
    previous.current = drafts;
    if (!changed.length || typeof indexedDB === "undefined") return;
    void store("readwrite", (s) => {
      for (const [room, draft] of changed) {
        const key = [scope, room];
        if (
          !draft.text &&
          (room || !draft.open) &&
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
  }, [scope, drafts, sync]);
  const initialized = useRef(false);
  const purgeLocal = useEffectEvent((removed: readonly string[]) => {
    setDrafts((old) => {
      const next = { ...old };
      for (const room of removed) delete next[room];
      return next;
    });
    if (typeof indexedDB !== "undefined")
      void store("readwrite", (s) => {
        for (const room of removed) s.delete([scope, room]);
      }).catch(() => warn());
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- 永久删除后其他窗口也要清理本机草稿，断线时保留。
  useEffect(() => {
    if (ready && enabled && connected && data?.rooms && !company.error)
      sync.reconcile(data.rooms, Object.keys(draftRef.current), purgeLocal);
  }, [ready, enabled, connected, data?.rooms, company.error, draftRef, sync]);
  const attach = useEffectEvent((rows: NonNullable<typeof remote.data>) => {
    if (!environmentId) return;
    sync.connect(rows, {
      save: async (input) => {
        const result = await save({ environmentId, input });
        return result._tag === "Success" ? result.value : undefined;
      },
      apply: ({ room, text }) =>
        setDrafts((old) => {
          const draft = old[room];
          if (draft?.execution || draft?.submitting || content(room, draft) === text) return old;
          return {
            ...old,
            [room]: {
              files: [],
              ...draft,
              text: text ?? "",
              cursor: text?.length ?? 0,
              requestId: undefined,
              open: !room && text !== null,
            },
          };
        }),
      warn: (why) =>
        toastManager.add({
          type: "warning",
          title:
            why === "conflict"
              ? gt`This draft was also edited on another device. Review your local copy before continuing.`
              : gt`Draft not synced. Keep a local copy and check your connection.`,
        }),
    });
    // 仅接管老版本尚未共享的草稿，已清空的版本也以电脑端记录为准。
    if (!initialized.current) {
      initialized.current = true;
      const live = new Set(data?.rooms.filter((r) => !r.deleted).map((r) => r.id));
      for (const [room, draft] of Object.entries(drafts)) {
        const text = content(room, draft);
        if (!draft.execution && text !== null && (!room || live.has(room)) && !rows.has(room))
          sync.edit(room, text);
      }
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- 订阅独立于会话历史，不因本机键入而重新订阅。
  useEffect(() => {
    if (ready && enabled && connected && remote.data && !remote.error) attach(remote.data);
    else sync.disconnect();
  }, [ready, enabled, connected, remote.data, remote.error, sync]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- 切出窗口前立即尝试同步最后几个字符。
  useEffect(() => {
    window.addEventListener("blur", sync.flushAll);
    return () => {
      window.removeEventListener("blur", sync.flushAll);
      sync.flushAll();
      sync.disconnect();
    };
  }, [sync]);
  return state;
}
