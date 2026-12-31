const assert = require("node:assert/strict");
const { readFileSync, readdirSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");

const workflows = join(__dirname, "../workflows");

for (const name of readdirSync(workflows).filter((file) => /\.ya?ml$/.test(file))) {
  test(`${name} checks changes without publishing or passing credentials to project code`, () => {
    const yaml = readFileSync(join(workflows, name), "utf8");
    assert.match(yaml, /^permissions:\n  contents: read$/m);
    assert.doesNotMatch(yaml, /:\s*write\b|\bsecrets\b|\bpull_request_target:|\bworkflow_run:/i);
    const steps = yaml.split(/^ +(?:- )?uses: /m).slice(1);
    assert.ok(steps.length > 0);
    for (const step of steps) {
      assert.match(step, /^actions\/[\w-]+@[a-f0-9]{40}\b/);
      if (step.startsWith("actions/checkout@")) {
        assert.match(step, /^ +persist-credentials: false$/m);
      }
    }
  });
}
