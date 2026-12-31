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
          ? gt`没有可显示的文本差异。`
          : before === null
            ? gt`新增空文件`
            : gt`删除空文件`}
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
      aria-label={gt`文件差异 · ${{ path }}`}
    >
      {whitespace && (
        <div className="flex items-center justify-between gap-2 px-3 py-1 text-xs text-muted-foreground">
          {showAll ? gt`已显示完整改动。` : gt`空白差异已隐藏，应用时仍会写入完整改动。`}
          <Button variant="ghost" size="xs" onClick={() => setShowAll(!showAll)}>
            {showAll ? gt`隐藏空白差异` : gt`查看全部改动`}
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
