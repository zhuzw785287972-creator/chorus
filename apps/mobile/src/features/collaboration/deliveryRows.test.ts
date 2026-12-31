import { describe, expect, it } from "vite-plus/test";
import { deliveryRows } from "./deliveryRows";

describe("collaboration delivery", () => {
  const table = "| 条件 | 结果 |\n|---|---|\n| 99 | 已通过 ✓ |\n| 100 | 失败 ✗ |";
  it("keeps the assistant's exact results and unmodified surrounding notes", () => {
    expect(deliveryRows("完成\n\n" + table + "\n\n**尚未应用**")).toEqual({
      headers: ["条件", "结果"],
      rows: [
        ["99", "已通过 ✓"],
        ["100", "失败 ✗"],
      ],
      before: "完成",
      after: "**尚未应用**",
    });
  });
  it("does not infer success or hide unrelated markdown", () => {
    for (const input of [
      table.replace("失败 ✗", "未运行"),
      table.replace("99", "[案例](url)"),
      "~~~\n" + table + "\n~~~",
      table + "\n\n" + table,
    ]) {
      expect(deliveryRows(input)).toBeUndefined();
    }
  });
});
