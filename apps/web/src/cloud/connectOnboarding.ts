import type { EnvironmentCloudLinkStateResult } from "@t3tools/contracts/environmentHttp";
import * as Schema from "effect/Schema";

// Sign-out clears environments, so the wizard opt-out must persist separately.
export const CONNECT_ONBOARDING_OPT_OUT_STORAGE_KEY = "t3code:connect-onboarding-opt-out:v1";

export const ConnectOnboardingOptOutSchema = Schema.Struct({
  optOutAccounts: Schema.Array(Schema.String),
});

export type ConnectOnboardingOptOutState = typeof ConnectOnboardingOptOutSchema.Type;

export const EMPTY_CONNECT_ONBOARDING_OPT_OUT_STATE: ConnectOnboardingOptOutState = {
  optOutAccounts: [],
};

// Do not override a revoked link, another account, or a deliberate activity-only setup.
export function canAutoLinkComputer(state: EnvironmentCloudLinkStateResult | null): boolean {
  return (
    state?.linkableHere === true &&
    !state.linked &&
    !state.linkRevoked &&
    state.cloudUserId === null &&
    !state.managedTunnelActive
  );
}
