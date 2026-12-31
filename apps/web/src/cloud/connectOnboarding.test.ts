import type { EnvironmentCloudLinkStateResult } from "@t3tools/contracts/environmentHttp";
import { expect, it } from "vite-plus/test";
import { canAutoLinkComputer } from "./connectOnboarding";

const fresh = {
  linked: false,
  cloudUserId: null,
  relayUrl: null,
  relayIssuer: null,
  publishAgentActivity: false,
  linkableHere: true,
} satisfies EnvironmentCloudLinkStateResult;

it("only sets up an unlinked local computer after its connection state is known", () => {
  expect(canAutoLinkComputer(fresh)).toBe(true);
  expect(canAutoLinkComputer(null)).toBe(false);
  expect(canAutoLinkComputer({ ...fresh, linkableHere: false })).toBe(false);
  expect(canAutoLinkComputer({ ...fresh, linkRevoked: true })).toBe(false);
  expect(canAutoLinkComputer({ ...fresh, cloudUserId: "someone-else" })).toBe(false);
  expect(canAutoLinkComputer({ ...fresh, linked: true, managedTunnelActive: false })).toBe(false);
});
