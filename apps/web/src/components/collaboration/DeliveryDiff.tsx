import { parseDiffFromFile } from "@pierre/diffs";
import { FileDiff } from "@pierre/diffs/react";
import type { DeliveryPreview } from "@t3tools/contracts/collaboration";
import { useGT } from "gt-react";
import { useRenderedAppearance } from "../../hooks/useTheme";
import { useDiffThemeName } from "../../lib/diffRendering";
import diffThemeCss from "../../lib/diffTheme.css?inline";
import { PREFERRED_HIGHLIGHTER } from "../../lib/syntaxHighlighting";
import { DiffWorkerPoolProvider } from "../DiffWorkerPoolProvider";

export default function DeliveryDiff({ file }: { file: DeliveryPreview["files"][number] }) {
  const gt = useGT();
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
  return (
    <div
      className="min-w-0 overflow-auto rounded-md border text-xs select-text"
      aria-label={gt`文件差异 · ${{ path }}`}
    >
      <DiffWorkerPoolProvider>
        <FileDiff
          fileDiff={diff}
          options={{
            diffStyle: "unified",
            theme,
            themeType: appearance,
            overflow: "wrap",
            preferredHighlighter: PREFERRED_HIGHLIGHTER,
            unsafeCSS: diffThemeCss,
          }}
        />
      </DiffWorkerPoolProvider>
    </div>
  );
}
