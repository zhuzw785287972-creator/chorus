import { rememberPrompt, deliveryText, clearPrompt } from "./managed.ts";
import { assert, it } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as Sqlite from "../persistence/Sqlite.ts";
import { makeJournal } from "./journal.ts";
import { makePeople } from "./people.ts";

const db = Layer.merge(Sqlite.layerMemory, NodeCrypto.layerSecureRandom);

it.effect("only reads the latest rules of current employees for the supervisor prompt", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const people = yield* makePeople();
    yield* sql`INSERT INTO collaboration_profiles(id,name,role,soul) VALUES
      ('a','A','test',''), ('b','B','test',''), ('c','C','test','')`;
    for (const id of ["a", "b", "c"]) yield* people.save(id, "v1", "user");
    yield* people.save("a", "v2", "user", 1);
    yield* sql`DELETE FROM collaboration_profiles WHERE id='b'`;
    const all = yield* people.history();
    assert.equal(all.length, 4);
    assert.deepEqual(
      yield* people.history(null, true),
      all.filter((v) => (v.person === "a" && v.version === 2) || v.person === "c"),
    );
    assert.deepEqual(
      (yield* people.history("a")).map((v) => v.version),
      [2, 1],
    );
  }).pipe(Effect.provide(db)),
);

it.effect(
  "looks up a result in its room and selects only completed reviews and tests with evidence",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const journal = yield* makeJournal("");
      yield* sql`INSERT INTO collaboration_rooms(id,project_id,title) VALUES ('a','p','A'),('b','p','B')`;
      yield* sql`INSERT INTO collaboration_messages(seq,room,author,name,body,at)
      VALUES (1,'a','user','me','test','now'),(2,'b','user','me','test','now')`;
      const capture = JSON.stringify({
        tree: { head: "", branch: "", staged: [], unstaged: [], untracked: [] },
        scope: [],
        origin: "",
        delivery: null,
        baseline: "",
        revision: "",
        location: "",
        previous: null,
        subject: "",
        diff: "",
        checks: [],
      });
      yield* sql`WITH samples(id,room,mode,state,result,evidence) AS (
      VALUES ('review','a','review','ended',1,1), ('test','a','test','ended',1,1),
        ('other','b','test','ended',2,1), ('read','a','read','ended',1,1),
        ('failed','a','review','error',1,1), ('pending','a','review','ended',NULL,1),
        ('missing','a','test','ended',1,0))
      INSERT INTO collaboration_executions(id,room,person,name,source,mode,requested,state,created,updated,result,files,workspace,profile,instruction,grant_version,capture)
      SELECT id,room,'worker','worker',coalesce(result,1),mode,'{"instanceId":"codex","model":"test"}',state,'now','now',result,'[]','','{}','',1,
      CASE WHEN evidence THEN ${capture} END FROM samples`;
      const all = yield* journal.executions("a");
      assert.equal(all.length, 6);
      assert.deepEqual(
        yield* journal.executions("a", { result: 1 }),
        all.filter((x) => x.result === 1),
      );
      assert.deepEqual(yield* journal.executions("a", { result: 2 }), []);
      assert.deepEqual(yield* journal.executions("a", { reviews: true }), all.slice(0, 2));
    }).pipe(Effect.provide(db)),
);

it("keeps full text on a changed session, intervening run, steer, retry or restart", () => {
  const input = { nativeId: "session", providerThread: "p", ordinal: 3, attemptId: "a3" };
  const measured = { attemptId: "a3", usage: { usedTokens: 100, maxTokens: 1000 } };
  const send = (message = "完整原文", provider = "p", session = "session", ordinal = 4) =>
    deliveryText("exec", message, provider, session, ordinal, measured);
  assert.equal(send(), "完整原文");
  rememberPrompt("exec", input, "完整原文", "摘要");
  try {
    assert.equal(send(), "摘要");
    assert.equal(send("完整原文", "other"), "完整原文");
    assert.equal(send("完整原文", "p", "new"), "完整原文");
    assert.equal(send("完整原文", "p", "session", 5), "完整原文");
    assert.equal(send("完整原文+补充"), "完整原文+补充");
    assert.equal(deliveryText("other", "完整原文", "p", "session", 4, measured), "完整原文");
    for (const stale of [
      undefined,
      { ...measured, attemptId: "a2" },
      { ...measured, usage: { usedTokens: 100 } },
      { ...measured, usage: { usedTokens: 0, maxTokens: 1000 } },
      { ...measured, usage: { usedTokens: 500, maxTokens: 1000 } },
      { ...measured, usage: { usedTokens: 990, maxTokens: 1000 } },
    ]) {
      assert.equal(deliveryText("exec", "完整原文", "p", "session", 4, stale), "完整原文");
    }
  } finally {
    clearPrompt("exec");
  }
  assert.equal(send(), "完整原文");
});
