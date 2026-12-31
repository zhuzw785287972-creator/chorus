import { isChorus } from "../../lib/mobileBranding";

// Only the text column should wrap. Keep the switches aligned with settings rows.
export const connectionRowStyles = isChorus
  ? {
      row: "flex-row items-center gap-2.5 bg-grouped-card px-4 py-2",
      identity: "min-h-[48px] min-w-0 flex-1 justify-center gap-0.5 active:opacity-70",
      actions: "shrink-0 flex-row items-center gap-1",
      pin: "min-h-[48px] min-w-[48px] items-center justify-center rounded-xl active:opacity-65",
    }
  : {
      row: "flex-row items-center gap-3 bg-grouped-card px-4 py-3.5",
      identity: "min-w-0 flex-1 gap-0.5 active:opacity-70",
      actions: "flex-row items-center gap-3",
      pin: "min-h-10 min-w-10 items-center justify-center rounded-xl active:opacity-65",
    };
