import { expect, it } from "vite-plus/test";
import { conversationSettings } from "./settings-navigation";

it("only pairs settings pages with the collaboration route that opened them", () => {
  const room = { name: "Collaboration", params: { room: "freight", environmentId: "laptop" } };
  const root = { name: "Collaboration", params: { ...room.params, panel: "settings" } };
  expect(conversationSettings([room])).toBeUndefined();
  expect(
    conversationSettings([room, root, { name: "SettingsGeneral" }, { name: "SettingsVoice" }]),
  ).toEqual({ index: 1, room: "freight", environmentId: "laptop", page: "SettingsGeneral" });
  expect(conversationSettings([room, root, { name: "Thread" }])).toBeUndefined();
  expect(conversationSettings([room, root, room])).toBeUndefined();
});
