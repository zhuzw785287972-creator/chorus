export function userBody(text: string, recipients: readonly { name: string }[]) {
  return [...recipients.map((p) => "@" + p.name), text].join(" ");
}
export function userPrompt(
  text: string,
  quoted?: { name: string; body: string },
  names: readonly string[] = [],
) {
  return [
    quoted ? `引用 ${quoted.name}：${quoted.body}` : "",
    text,
    names.length ? `附件（仅文件名）：${names.join("、")}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}
