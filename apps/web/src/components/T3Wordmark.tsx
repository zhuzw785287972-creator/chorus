import type { SVGProps } from "react";

import chorusIcon from "../../../../assets/chorus/icon.png";
import { isChorus, T3_WORDMARK_PATH } from "./t3WordmarkPath";

export function T3Wordmark(props: SVGProps<SVGSVGElement>) {
  if (isChorus) {
    return <img alt="" src={chorusIcon} className={props.className} aria-hidden />;
  }
  return (
    <svg {...props} viewBox="15.5309 37 94.3941 56.96" xmlns="http://www.w3.org/2000/svg">
      <path d={T3_WORDMARK_PATH} fill="currentColor" />
    </svg>
  );
}
