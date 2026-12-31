# Triage an issue

> **Chorus 用户**请从[本仓库的问题模板](https://github.com/zhuzw785287972-creator/chorus/issues/new?template=bug_report.yml)反馈，安全问题请[私密报告](../../.github/SECURITY.md)。下面介绍的上游 `t3 triage` 会引导你向 T3 Code 提交报告，使用前请核对目标仓库。

Let your own coding agent investigate a T3 Code problem—reading local logs/state, inspecting the source for your installed version, checking known issues, and helping draft a GitHub issue. The agent always asks before applying fixes or posting anything.

## In the app

Open the command palette (`Cmd/Ctrl+K`) and run **Triage an issue**. A no-project thread opens on the active machine with the triage playbook attached—pick any provider, describe the problem, and send.

## In a terminal

If the app won't start or in-app triage fails, run:

```sh
npx t3 triage
# Or choose a specific CLI agent and model:
npx t3 triage --agent codex --model <model-id>
npx t3 triage --agent antigravity
```

Supports Claude Code, Codex, and standalone Antigravity (`agy` on `PATH` with its own sign-in; T3's managed ACP runtime does not include the standalone terminal CLI).
