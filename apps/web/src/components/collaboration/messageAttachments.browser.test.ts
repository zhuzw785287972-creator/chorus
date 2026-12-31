import { expect, it } from "vite-plus/test";
import { briefFileError, validateBriefAttachments } from "./messageAttachments";

it("supports multiple explicitly attached UTF-8 text files without a caption", async () => {
  const files = [
    new File(["规则"], "需求.TXT"),
    new File(["# 内容"], "说明.md"),
    new File(["{}"], "数据.json"),
  ];
  expect(await validateBriefAttachments(files, "")).toBeNull();
});

it("flags unsupported files before upload and preserves original File objects", async () => {
  const txt = new File(["数据"], "文本.txt");
  const png = new File(["image"], "图片.png", { type: "image/png" });
  const draft = [txt, png];
  expect(briefFileError(png)).toContain("images");
  expect(await validateBriefAttachments(draft, "核对")).toContain("images");
  expect(draft).toEqual([txt, png]);
  expect(briefFileError(new File(["PDF"], "文档.pdf"))).toContain("small UTF-8 text files");
  expect(briefFileError(new File(["a".repeat(2 * 1024 * 1024 + 1)], "过大.txt"))).toContain(
    "2 MiB",
  );
});

it("rejects invalid UTF-8, NUL and excessive serialized text", async () => {
  const check = (body: BlobPart) =>
    validateBriefAttachments([new File([body], "信息.txt")], "读一下");
  expect(await check(new Uint8Array([0xff, 0xfd]))).toContain("UTF-8");
  expect(await check("a\0b")).toContain("UTF-8");
  expect(await check("\n".repeat(61000))).toContain("input limit");
});
