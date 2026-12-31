import s from "./workspace.module.css";
import * as Schema from "effect/Schema";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useClientSettings } from "../../hooks/useSettings";
import { useGT } from "gt-react";
import { Maximize2, Minimize2, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import { PreviewPanelShell } from "../preview/PreviewPanelShell";
import { Button } from "../ui/button";
import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";

export type ReviewLayout = { compact: boolean; close: () => void };

export function RoomPanel({
  room,
  title,
  work = false,
  children,
}: {
  room: string;
  title: string;
  work?: boolean;
  children: ReactNode;
}) {
  const shared = useClientSettings((s) => s.sharedPanelWidth);
  // 未拖动过的会话沿用升级前的宽度。开启共享后使用原生预览面板的全局设置。
  const [fallback] = useLocalStorage(
    work ? "t3code:collaboration-work-width" : "chorus:review-width",
    work ? 500 : 448,
    Schema.Finite,
  );
  return (
    <PreviewPanelShell
      mode="inline"
      workspaceArea
      workspaceLabel={title}
      {...(!shared && {
        widthStorageKey: `chorus:room-panel-width:${room}`,
        defaultWidth: fallback,
      })}
    >
      {children}
    </PreviewPanelShell>
  );
}

export function ReviewPanel({
  room,
  compact,
  title,
  close,
  foot,
  children,
}: ReviewLayout & { room: string; title: string; foot?: ReactNode; children: ReactNode }) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const content = (
    <div className={s.reviewPane + " flex min-h-0 min-w-0 flex-1 flex-col bg-background"}>
      <header className="flex h-[54px] shrink-0 items-center gap-1 border-b pr-3 pl-5">
        <h2 className="flex-1 truncate text-sm font-semibold">{title}</h2>
        <Button
          variant="ghost-muted"
          size="icon-sm"
          aria-label={expanded ? gt`Restore panel` : gt`Maximize panel`}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? <Minimize2 /> : <Maximize2 />}
        </Button>
        <Button variant="ghost-muted" size="icon-sm" aria-label={gt`Close panel`} onClick={close}>
          <X />
        </Button>
      </header>
      <div className="min-h-0 flex-1 overflow-auto text-sm [overflow-wrap:anywhere]">
        {children}
      </div>
      {foot && (
        <footer className="flex shrink-0 flex-wrap items-center gap-2 px-5.5 pt-3 pb-5.5 [&_[data-left]]:mr-auto">
          {foot}
        </footer>
      )}
    </div>
  );
  if (compact || expanded)
    return (
      <Dialog
        open
        onOpenChange={(next) => {
          if (!next) close();
        }}
      >
        <DialogPopup
          showCloseButton={false}
          bottomStickOnMobile={false}
          className={
            expanded
              ? "h-[calc(100dvh-2rem)] max-w-full overflow-hidden"
              : "h-[86dvh] max-w-3xl overflow-hidden"
          }
        >
          <DialogTitle className="sr-only">{title}</DialogTitle>
          {content}
        </DialogPopup>
      </Dialog>
    );
  return (
    <RoomPanel room={room} title={title}>
      {content}
    </RoomPanel>
  );
}
