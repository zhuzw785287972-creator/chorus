import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { serializeComposerFileLink } from "@t3tools/shared/composerTrigger";
import { expect, it } from "vite-plus/test";
import { render } from "../../../test/render";
import { expandCollapsedComposerCursor } from "../../composer-logic";
import type { ComposerCommandItem } from "../chat/ComposerCommandMenu";
import {
  roomFollowUp,
  roomRecipients,
  roomReplacement,
  roomTrigger,
  useRoomComposer,
} from "./roomComposer";

it("respects the follow-up preference and never restarts or steers a queue-only agent", () => {
  expect(roomFollowUp("queue", false)).toBe("queue");
  expect(roomFollowUp("queue", false, false)).toBe("steer");
  expect(roomFollowUp("steer", false, undefined, true)).toBe("queue");
  expect(roomFollowUp("queue", false, undefined, true)).toBe("steer");
  expect(roomFollowUp("steer", true)).toBe("queue");
  expect(roomFollowUp("queue", true, true, true)).toBe("queue");
});

const members = [
  { id: "b", name: "研发 2" },
  { id: "a", name: "研发" },
];
const root = "/feature";
const reviewer = { name: "review", path: "/skills/review/SKILL.md", enabled: true };
const provider: ServerProvider = {
  instanceId: ProviderInstanceId.make("codex"),
  driver: ProviderDriverKind.make("codex"),
  installed: true,
  enabled: true,
  status: "ready",
  checkedAt: "2026-12-26T00:00:00.000Z",
  auth: { status: "authenticated" },
  version: null,
  models: [],
  slashCommands: [],
  skills: [{ ...reviewer, name: "personal" }],
  workspaceSnapshots: [
    {
      cwd: root,
      checkedAt: "2026-12-26T00:00:00.000Z",
      slashCommands: [],
      skills: [
        reviewer,
        { ...reviewer, name: "hidden", userInvocable: false },
        { ...reviewer, name: "disabled", enabled: false },
      ],
    },
  ],
};

it("routes only consecutive, distinct member prefixes and preserves references inside the request", () => {
  const result = roomRecipients("  @研发 2、@研发 @研发：通知 @研发 2，保留 a@b.cn", members);
  expect(result.recipients.map((p) => p.id)).toEqual(["b", "a"]);
  expect(result.body).toBe("通知 @研发 2，保留 a@b.cn");
  expect(roomRecipients("通知 @研发", members).recipients).toHaveLength(0);
  expect(roomRecipients("@研发部 你好", members).recipients).toHaveLength(0);
  expect(roomRecipients("@研发 @未知 你好", members).body).toBe("@未知 你好");
  expect(roomTrigger("hi a@b.cn", 9, members)).toBeNull();
});

it("replaces a member with a shared prefix without duplicating the tail or swallowing following text", () => {
  const text = "@研发 2 继续";
  const replacement = roomReplacement(
    text,
    roomTrigger(text, 3, members)!,
    {
      type: "member",
      id: "a",
      label: "研发",
      avatar: null,
      description: "",
    },
    members,
  );
  expect(replacement.text).toBe("@研发 继续");
  expect(replacement.expandedCursor).toBe(4);
});

it.each(["file", "directory"] as const)(
  "serializes a %s as a native file link and keeps the cursor before the suffix",
  (pathKind) => {
    const path = "src/含 空格/(a).ts";
    const item: ComposerCommandItem = {
      id: "file",
      type: "path",
      label: "test",
      description: "",
      pathKind,
      path,
      searchTarget: { query: "src", cwd: root, environmentId: null },
    };
    const text = "检查 @src 后面的文字";
    const result = roomReplacement(text, roomTrigger(text, 7, members)!, item, members);
    expect(result.text).toBe("检查 " + serializeComposerFileLink(path) + " 后面的文字");
    expect(result.text.slice(expandCollapsedComposerCursor(result.text, result.cursor))).toBe(
      "后面的文字",
    );
  },
);

function Catalog({ query, cwd }: { query: string; cwd: string | null }) {
  const completion = useRoomComposer({
    trigger: roomTrigger(query, query.length, members),
    environmentId: null,
    provider,
    cwd,
    showSkills: true,
  });
  return <output>{completion.items.map((i) => i.label).join(" | ")}</output>;
}

it("offers only executable slash commands and user-visible skills for this worktree", async () => {
  await using screen = await render(<Catalog query="/" cwd={root} />);
  const list = screen.getByRole("status");
  await expect.element(list).toHaveTextContent("/model | /new | /search | /skills | /skill:review");
  expect(list.element().textContent).not.toMatch(/hidden|disabled|personal|fork|compact/);
  await screen.rerender(<Catalog query="$rev" cwd={root} />);
  await expect.element(list).toHaveTextContent("review");
  await screen.rerender(<Catalog query="/skills" cwd={null} />);
  await expect.element(list).toHaveTextContent("/skills");
  await screen.rerender(<Catalog query="$" cwd={null} />);
  await expect.element(list).toHaveTextContent("personal");
  await expect.element(list).not.toHaveTextContent("review");
});

it("expands /skills to the native skill picker and inserts a skill without sending", () => {
  const query = "/skills";
  const picked = roomReplacement(
    query,
    roomTrigger(query, query.length, members)!,
    {
      type: "slash-command",
      command: "skills",
      id: "skills",
      label: "/skills",
      description: "",
    },
    members,
  );
  const trigger = roomTrigger(picked.text, picked.expandedCursor, members)!;
  expect(trigger.kind).toBe("skill");
  const result = roomReplacement(
    picked.text,
    trigger,
    {
      type: "skill",
      id: "skill",
      skill: reviewer,
      provider: provider.driver,
      label: "review",
      description: "",
    },
    members,
  );
  expect(result.text).toBe("$review ");
});

it("keeps toolbar recipients together but inserts file references at the original caret", () => {
  const text = "@研发 先检查 完成后回复";
  const cursor = text.indexOf(" 完成");
  const trigger = { kind: "path" as const, query: "", rangeStart: cursor, rangeEnd: cursor };
  const member = roomReplacement(
    text,
    trigger,
    { id: "b", type: "member", label: "研发 2", avatar: null, description: "" },
    members,
  );
  expect(member.text).toBe("@研发 @研发 2 先检查 完成后回复");
  const file = roomReplacement(
    text,
    trigger,
    {
      id: "file",
      type: "path",
      pathKind: "file",
      path: "src/a.ts",
      label: "a.ts",
      description: "",
      searchTarget: { environmentId: null, cwd: root, query: "" },
    },
    members,
  );
  expect(file.text).toBe("@研发 先检查" + serializeComposerFileLink("src/a.ts") + " 完成后回复");
});
