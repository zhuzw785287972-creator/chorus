import { parseDeliveryRows } from "@t3tools/client-runtime/collaboration-chat";
import { parseMarkdownDocument } from "../../lib/markdownDocument";

export function deliveryRows(body: string) {
  return parseDeliveryRows(body, parseMarkdownDocument);
}
