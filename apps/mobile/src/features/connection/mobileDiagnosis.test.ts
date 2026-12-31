import { expect, it } from "vite-plus/test";
import {
  AVAILABLE_CONNECTION_STATE,
  ConnectionTransientError,
  presentConnectionDiagnosis,
  type ConnectionDiagnosisInput,
} from "@t3tools/client-runtime/connection";
import { mobileDiagnosis } from "./mobileDiagnosis";

const input: ConnectionDiagnosisInput = {
  hostLabel: "T3 Code · $&",
  via: "direct",
  state: {
    ...AVAILABLE_CONNECTION_STATE,
    lastFailure: new ConnectionTransientError({
      reason: "network",
      detail: "T3 Code: raw error",
      hop: "server",
      failureCause: "origin_unreachable",
    }),
  },
};
it("brands only the connection guidance, preserving hostname, route, and raw diagnostics", () => {
  const source = presentConnectionDiagnosis(input)!;
  expect(mobileDiagnosis(input, "T3 Code")).toEqual(source);
  const result = mobileDiagnosis(input, "Chorus")!;
  expect(result.headline).toBe("Tunnel works, but Chorus on T3 Code · $& did not answer");
  expect(result.hops.at(-1)?.label).toBe("Chorus on T3 Code · $&");
  expect(result.steps.join(" ")).toContain("Chorus");
  expect(result.facts).toEqual(source.facts);
  expect(result.facts.some(([, v]) => v === "T3 Code: raw error")).toBe(true);
  expect(result.moreInfoUrl).toBe(source.moreInfoUrl);
});
it("leaves a healthy connection alone", () => {
  expect(mobileDiagnosis({ ...input, state: AVAILABLE_CONNECTION_STATE }, "Chorus")).toBeNull();
});
