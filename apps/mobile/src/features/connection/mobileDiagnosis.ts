import {
  presentConnectionDiagnosis,
  type ConnectionDiagnosisInput,
} from "@t3tools/client-runtime/connection";
import type { MessageResolver } from "../../i18n/messages";

const hostToken = "{host}";

export function mobileDiagnosis(
  input: ConnectionDiagnosisInput,
  product: string,
  messages?: MessageResolver,
) {
  if (product === "T3 Code") return presentConnectionDiagnosis(input, messages);
  // 只替换本地化提示中的产品名，电脑名最后插入，原始诊断和 T3 Connect 保持不变。
  const diagnosis = presentConnectionDiagnosis({ ...input, hostLabel: hostToken }, messages);
  if (!diagnosis) return null;
  const copy = (text: string) =>
    text.replaceAll(/T3[ -]Code/g, product).replaceAll(hostToken, () => input.hostLabel);
  return {
    ...diagnosis,
    headline: copy(diagnosis.headline),
    hops: diagnosis.hops.map((hop) => ({ ...hop, label: copy(hop.label) })),
    steps: diagnosis.steps.map(copy),
  };
}
