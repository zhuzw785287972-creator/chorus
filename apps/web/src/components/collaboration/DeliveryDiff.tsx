import { parseDiffFromFile } from "@pierre/diffs";
import { FileDiff } from "@pierre/diffs/react";
import type { DeliveryPreview } from "@t3tools/contracts/collaboration";
import { useGT } from "gt-react";
import { useClientSettings } from "../../hooks/useSettings";
import { useRenderedAppearance } from "../../hooks/useTheme";
import { useState } from "react";
import { Button } from "../ui/button";
import { hideWhitespaceChanges, useDiffThemeName } from "../../lib/diffRendering";
import diffThemeCss from "../../lib/diffTheme.css?inline";
import { PREFERRED_HIGHLIGHTER } from "../../lib/syntaxHighlighting";
import { DiffWorkerPoolProvider } from "../DiffWorkerPoolProvider";

export default function DeliveryDiff({ file }: { file: DeliveryPreview["files"][number] }) {
  const gt = useGT();
  const { diffLayout, wordWrap, diffIgnoreWhitespace } = useClientSettings(
    ({ diffLayout, wordWrap, diffIgnoreWhitespace }) => ({
      diffLayout,
      wordWrap,
      diffIgnoreWhitespace,
    }),
  );
  const [showAll, setShowAll] = useState(false);
  const appearance = useRenderedAppearance();
  const theme = useDiffThemeName(appearance);
  const { path, before, after } = file;
  if (!before && !after)
    return (
      <span className="text-xs text-muted-foreground">
        {before === after
          ? gt`No text diff to display.`
          : before === null
            ? gt`Empty file added`
            : gt`Empty file deleted`}
      </span>
    );
  const diff = parseDiffFromFile(
    { name: path, contents: before ?? "" },
    { name: path, contents: after ?? "" },
  );
  const filtered = diffIgnoreWhitespace ? hideWhitespaceChanges(diff) : diff;
  const whitespace = filtered.unifiedLineCount < diff.unifiedLineCount;
  return (
    <div
      className="min-w-0 overflow-auto rounded-md border text-xs select-text"
      aria-label={gt`File diff · ${{ path }}`}
    >
      {whitespace && (
        <div className="flex items-center justify-between gap-2 px-3 py-1 text-xs text-muted-foreground">
          {showAll
            ? gt`Showing all changes.`
            : gt`Whitespace changes are hidden. They’ll still be applied.`}
          <Button variant="ghost" size="xs" onClick={() => setShowAll(!showAll)}>
            {showAll
              ? gt({ context: "Delivery diff display option" })`Hide whitespace changes`
              : gt`Show all changes`}
          </Button>
        </div>
      )}
      <DiffWorkerPoolProvider>
        <FileDiff
          fileDiff={showAll ? diff : filtered}
          options={{
            diffStyle: diffLayout === "split" ? "split" : "unified",
            theme,
            themeType: appearance,
            overflow: wordWrap ? "wrap" : "scroll",
            preferredHighlighter: PREFERRED_HIGHLIGHTER,
            unsafeCSS: diffThemeCss,
          }}
        />
      </DiffWorkerPoolProvider>
    </div>
  );
}
