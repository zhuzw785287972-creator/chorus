# 参与 Chorus 开发

Chorus 是独立维护的多 Agent 协作工具。可以从复现一个问题、改进文档或讨论使用场景开始。

- **遇到故障**时，先搜[已有问题](https://github.com/zhuzw785287972-creator/chorus/issues)，再用[问题模板](https://github.com/zhuzw785287972-creator/chorus/issues/new?template=bug_report.yml)提供版本、复现步骤和实际结果。
- **有新想法**时，到[功能建议](https://github.com/zhuzw785287972-creator/chorus/discussions/categories/ideas)描述场景和希望改善的体验。使用问题可到[问答区](https://github.com/zhuzw785287972-creator/chorus/discussions/categories/q-a)交流。
- **发现安全问题**时，请按[安全说明](.github/SECURITY.md)私密反馈。公开发布前请遮住凭证、配对码、私人对话和本机路径。

## 本地开发

从本仓库的 `main` 建分支。外部贡献者可以先 Fork，再将 PR 提交到本仓库的 `main`。按[本地开发与验证](docs/operations/chorus-development.md)安装锁定版本的工具和依赖，使用隔离的数据目录。调试跨设备行为时，请用测试账号和测试项目。

## 一次解决一个问题

尽量复用已有组件、会话和权限校验。涉及桌面和手机的共享行为时，请说明两端的表现。改动只适用于一个平台时，说明原因即可。修改派工流程时，还要核对原对话中的确认、回报和权限撤销。

提交前查看 `git diff` 和 `git diff --cached`，只提交相关文件。按实际改动选择验证方式。已安装完整依赖后，可在仓库根目录运行以下命令，比较当前分支与本地 `main` 的差异。

```sh
vp run check:changed main --concurrency 1
```

PR 标题简要说明改动，例如 `fix(mobile): 修复折叠后输入框遮挡`。正文说明如何复现、改了什么、验证结果和未验证项。界面调整请附脱敏的前后截图，直接上传到 PR 即可。

Chorus 基于 T3 Code 开发，保留[原始许可](LICENSE)和[上游商标说明](TRADEMARK.md)。维护者可参阅[上游同步指南](docs/operations/chorus-upstream.md)。
