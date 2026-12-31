import { useGT } from "gt-react";
import { ArrowRightIcon } from "lucide-react";
import { Kbd } from "../ui/kbd";

export function PromptSuggestionHint({ onAccept }: { onAccept: () => void }) {
  const gt = useGT();
  return (
    // The editor ignores pointer events on the placeholder. Only this hint opts back in.
    <button
      type="button"
      tabIndex={-1}
      aria-label={gt`Use suggested prompt`}
      className="pointer-events-auto relative ms-2 -top-px inline-flex cursor-pointer rounded pointer-coarse:after:absolute pointer-coarse:after:left-1/2 pointer-coarse:after:top-1/2 pointer-coarse:after:size-full pointer-coarse:after:min-h-11 pointer-coarse:after:min-w-11 pointer-coarse:after:-translate-x-1/2 pointer-coarse:after:-translate-y-1/2 [&:hover_kbd]:text-foreground"
      onPointerDown={(event) => event.preventDefault()}
      onClick={onAccept}
    >
      <span className="pointer-coarse:hidden">
        <Kbd dir="ltr" variant="outline">
          ⇥ Tab
        </Kbd>
      </span>
      <span
        aria-hidden="true"
        className="hidden h-5 items-center justify-center rounded-full border border-foreground/15 px-1.5 text-muted-foreground pointer-coarse:inline-flex"
      >
        <ArrowRightIcon className="size-3.5" />
      </span>
    </button>
  );
}
