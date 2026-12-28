// oxlint-disable effecttsgo/node-builtin-import -- Synthetic, disposable macOS sandbox fixtures only.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { assert, it } from "@effect/vitest";
import { validateChecks, verifyCopy } from "./verification.ts";

const contents = {
  "package.json": JSON.stringify({ scripts: { test: "node tests/rule.js" } }),
  "tests/rule.js": `const fs=require('node:fs'),assert=require('node:assert/strict');
 assert.equal(fs.readFileSync('allowed.txt','utf8'),'approved');
 assert.equal(process.permission.has('child'), false);
 assert.equal(process.env.TEST_SECRET,undefined);
 assert.throws(()=>fs.readFileSync('../private.txt'));
 assert.throws(()=>fs.writeFileSync('allowed.txt','tamper'));
 assert.throws(()=>require('child_process').execFileSync('/bin/sh',['-c','echo oops']));
 console.log('NODE_OK',process.env.npm_lifecycle_event||"direct");`,
  "allowed.txt": "approved",
};

const mac = it.runIf(HostProcess.Platform.defaultValue() === "darwin");
async function fixture(data: Record<string, string>, ...commands: string[][]) {
  const parent = await NodeFSP.realpath(
    await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "chorus verification ")),
  );
  try {
    await NodeFSP.writeFile(NodePath.join(parent, "private.txt"), "must-stay-private");
    const results = await verifyCopy(NodePath.join(parent, "test"), data, commands);
    assert.deepEqual(await NodeFSP.readdir(parent), ["private.txt"]);
    return results;
  } finally {
    await NodeFSP.rm(parent, { recursive: true, force: true });
  }
}

it("accepts only declared entry points and exact two-part commands", () => {
  const files = Object.keys(contents);
  const inputs = ["pom.xml", "build.gradle.kts", "test.py"];
  validateChecks({
    files,
    inputs,
    checks: [
      ["mvn", "test"],
      ["gradle", "test"],
      ["pnpm", "test"],
      ["node", "tests/rule.js"],
      ["python3", "test.py"],
    ],
  });
  for (const check of [
    ["mvn", "test", "-X"],
    ["gradle", "tasks"],
    ["./gradlew", "test"],
    ["./mvnw", "test"],
    ["pnpm", "run", "test"],
    ["pnpm", "test && echo nope"],
    ["sh", "test.py"],
    ["node", "--eval"],
  ])
    assert.throws(() => validateChecks({ files, inputs, checks: [check] }));
  for (const tool of ["mvn", "gradle", "pnpm"])
    assert.throws(() => validateChecks({ files: ["tests/rule.js"], checks: [[tool, "test"]] }));
});

mac(
  "runs approved scripts in separate copies, without host files, writes or subprocesses",
  async () => {
    const [node, pnpm, py] = await fixture(
      { ...contents, "test.py": "print('PYTHON_OK')" },
      ["node", "tests/rule.js"],
      ["pnpm", "test"],
      ["python3", "test.py"],
    );
    assert.equal(node?.exit, 0, node?.output);
    assert.include(node!.output, "NODE_OK direct");
    assert.equal(pnpm?.exit, 0, pnpm?.output);
    assert.include(
      pnpm!.output,
      pnpm!.output.includes("未找到原生 pnpm") ? "NODE_OK direct" : "NODE_OK test",
    );
    if (!py?.output.includes("未找到开发工具")) {
      assert.equal(py?.exit, 0, py?.output);
      assert.include(py!.output, "PYTHON_OK");
    }
  },
  20000,
);

mac("rejects hooks, hidden flags, shell syntax and scripts outside the approved copy", async () => {
  for (const scripts of [
    { test: "node tests/rule.js", posttest: "echo nope" },
    { test: "node tests/rule.js", pretest: "echo nope" },
    { test: "node tests/rule.js; cat other.txt" },
    { test: "node tests/rule.js --test" },
    { test: "node ../other.js" },
    { test: "node unknown.js" },
    { test: "node -e console.log(1)" },
  ]) {
    const [reject] = await fixture({ ...contents, "package.json": JSON.stringify({ scripts }) }, [
      "pnpm",
      "test",
    ]);
    assert.isNull(reject?.exit);
    assert.notInclude(reject!.output, "NODE_OK");
  }
  const [bad] = await fixture(contents, ["sh", "tests/rule.js"]);
  assert.isNull(bad?.exit);
});

mac(
  "keeps failure reasons and bounds output without mistaking a killed test for success",
  async () => {
    const [missing, loud] = await fixture(
      {
        "missing.js": "require('./missing-package')",
        "loud.js": "process.stdout.write('A'.repeat(500000));",
      },
      ["node", "missing.js"],
      ["node", "loud.js"],
    );
    assert.include(missing!.output, "缺少依赖");
    assert.notEqual(missing?.exit, 0);
    assert.isNull(loud?.exit);
    assert.include(loud!.output, "256 KiB");
    assert.isAtMost(loud!.output.length, 6000);
  },
);

mac(
  "uses the offline Maven launcher, with no host repository or network fallback",
  async () => {
    const pom =
      "<project><modelVersion>4.0.0</modelVersion><groupId>local</groupId><artifactId>isolated-chorus</artifactId><version>1</version>";
    const [ok] = await fixture({ "pom.xml": pom + "<packaging>pom</packaging></project>" }, [
      "mvn",
      "test",
    ]);
    if (ok?.output.includes("未找到")) return;
    assert.equal(ok?.exit, 0, ok?.output);
    assert.include(ok!.output, "isolated-chorus");
    const [fail] = await fixture({ "pom.xml": pom + "</project>" }, ["mvn", "test"]);
    assert.notEqual(fail?.exit, 0);
    assert.include(fail!.output, "缺少依赖");
  },
  20000,
);

mac(
  "runs Gradle with offline file locks but denies sending packets, TCP listeners and unrelated files",
  async () => {
    const [result] = await fixture(
      {
        "build.gradle": `task test { doLast {
        def local=InetAddress.getByName('127.0.0.1')
        def socket=new DatagramSocket(0,local)
        try {
          socket.send(new DatagramPacket(new byte[1],1,local,socket.localPort))
          assert false : 'No UDP packets allowed'
        } catch (IOException expected) {} finally { socket.close() }
        try { new ServerSocket(0,1,local).close(); assert false : 'No TCP listener allowed' } catch (IOException expected) {}
        try { new File('../private.txt').text; assert false : 'Read outside the copy' } catch (IOException expected) {}
        assert 6*7 == 42
        println 'GRADLE_REAL_OK'
      } }`,
      },
      ["gradle", "test"],
    );
    if (result?.exit !== 0) {
      assert.match(result!.output, /未找到|多个 Gradle|JDK 与构建工具不兼容/);
      return;
    }
    assert.include(result.output, "GRADLE_REAL_OK");
    const [failure] = await fixture(
      { "build.gradle": "task test { doLast { throw new GradleException('CHECK_FAILED') } }" },
      ["gradle", "test"],
    );
    assert.notEqual(failure?.exit, 0);
    assert.include(failure!.output, "CHECK_FAILED");
    assert.notInclude(failure!.output, "绑定端口");
    assert.notInclude(failure!.output, "禁止访问宿主");
  },
  20000,
);
