import { describe, expect, it } from "vite-plus/test";
import { collaborationHost } from "./collaborationHost";

const mac = { environmentId: "one", entry: { enabled: true }, relayManaged: true };
const other = { ...mac, environmentId: "two" };
const direct = { ...mac, environmentId: "local", relayManaged: false };
const disabled = { ...mac, entry: { enabled: false } };

describe("Chorus account home", () => {
  it("opens the only enabled account computer and leaves local routes alone", () => {
    expect(collaborationHost([direct, mac], undefined, true)).toBe(mac);
    expect(collaborationHost([direct, disabled], undefined, true)).toBeUndefined();
    expect(collaborationHost([direct], "local", false)).toBe(direct);
    expect(collaborationHost([direct], undefined, false)).toBe(direct);
    expect(collaborationHost([mac], undefined, false)).toBeUndefined();
    expect(collaborationHost([direct], undefined, undefined)).toBeUndefined();
  });

  it("waits for a choice with multiple computers, including ones still connecting", () => {
    expect(collaborationHost([mac, other], undefined, true)).toBeUndefined();
    expect(collaborationHost([mac, other], "two", false)).toBe(other);
    expect(
      collaborationHost([direct, { ...direct, environmentId: "second" }], undefined, false),
    ).toBeUndefined();
  });

  it("never redirects a removed computer's room or a disabled route to a different host", () => {
    expect(collaborationHost([other], "one", false)).toBeUndefined();
    expect(collaborationHost([disabled, other], "one", false)).toBeUndefined();
  });
});
