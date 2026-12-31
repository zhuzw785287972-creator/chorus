<p align="center">
  <img src="./assets/chorus/icon.png" width="72" height="72" alt="Chorus" />
</p>

<h1 align="center">Chorus</h1>

<p align="center"><strong>你和助理对话，多个 Agent 分工协作。</strong></p>

<p align="center">
  <a href="https://github.com/zhuzw785287972-creator/chorus/releases/download/v0.1.43/Chorus-0.1.43-arm64.zip"><img src="https://img.shields.io/badge/macOS-Apple%20Silicon-315EEB?style=flat&amp;logo=apple&amp;logoColor=white" alt="下载 macOS 版（Apple 芯片，ZIP）" /></a>
  <a href="https://github.com/zhuzw785287972-creator/chorus/releases/download/v0.1.43/Chorus-0.1.43-arm64.apk"><img src="https://img.shields.io/badge/Android-ARM64-087F5B?style=flat&amp;logo=android&amp;logoColor=white" alt="下载 Android 版（ARM64，APK）" /></a>
</p>

<p align="center">
  <a href="https://github.com/zhuzw785287972-creator/chorus/releases/tag/v0.1.43">v0.1.43 预发布与安装说明</a> ·
  <a href="https://github.com/zhuzw785287972-creator/chorus/releases/download/v0.1.43/SHA256SUMS" title="下载校验值">SHA-256</a>
  <br />
  <sub>Mac 版使用本地签名，未经 Apple 公证，首次打开可能受阻。Android 版需连接运行 Chorus 的 Mac。</sub>
</p>

<p align="center">
  <a href="./docs/user/chorus.md">使用指南</a> ·
  <a href="./docs/operations/chorus-macos.md">macOS</a> ·
  <a href="./docs/operations/chorus-android.md">Android</a> ·
  <a href="./docs/operations/chorus-development.md">本地开发</a>
</p>

> distribution 的订单满 100 元免运费，没满收 6 元。先出方案，等我确认再改。

Chorus 把你在 Mac 上使用的编程 Agent 带进同一个项目群聊。收到这条消息后，助理请方案设计师核对金额边界，请 Java 后端检查结算预览和下单能否共用一套规则。两位 Agent 分别汇报后，助理把方案发回原对话。

[![Mac 上的项目群聊与工作会话。助理在群里分工，右侧显示 Java 后端收到的要求和回复。](./.github/readme/chorus-desktop.webp)](./.github/readme/chorus-desktop.webp)

## 设计理念

用多个编程工具时，你常常要在几个窗口之间反复交代背景、转述结论。我们做 Chorus，是想把这些协调工作交给助理，让你专注于判断方案是否合适、结果是否符合预期。

**从对话开始。** 一个想法可以只聊几句，也可以慢慢变成一次代码改动。你不必先建任务、选团队或定流程。全局对话本身不能读取项目文件。需要查代码时，助理经授权新建或复用项目会话，你也可以自己指定项目、分支和工作树。

**让分工跟着问题走。** 每个项目会话就是一个群聊。助理根据你的要求和 SOUL（岗位规则）决定邀请谁，默认优先复用已有 Agent。你可以在原对话里等结论，也可以进群按时间查看分工和回报，点「查看会话」直接追问某位 Agent。

**把改代码的决定留给你。** 调度和开发分别授权。即使助理已经可以邀请成员，开发前仍要等你确认方案、文件范围和验收条件。Agent 在独立工作区里修改和验证。你看过差异后，再选择哪些文件应用到当前工作树。应用改动不会自动提交或推送。

## 换个设备，接着聊

**实付刚好 100 元，也免运费吗？** 在手机上打开原对话，就能对照开发前的方案和开发后的验收结果。左图列出三组金额的预期运费，右图显示三组测试都通过了。99.99 元收 6 元，100 元和 100.01 元都免运费。

<p align="center">
  <a href="./.github/readme/chorus-android.webp"><img src="./.github/readme/chorus-android.webp" width="31%" alt="Android 外屏，助理汇总两位 Agent 的回报，等待确认运费方案" /></a>
  <a href="./.github/readme/chorus-fold.webp"><img src="./.github/readme/chorus-fold.webp" width="64.7%" alt="折叠屏展开后，左侧是会话列表，右侧显示三组验收结果和交付差异入口" /></a>
</p>

<p align="center"><sub>Android 外屏与折叠屏内屏。本文截图来自 Mac 桌面端和 Android 模拟器，使用示例项目和预设的 Agent 回复。点击图片可查看原图。</sub></p>

Agent 和项目文件都在 Mac 上，使用手机时请让 Mac 保持唤醒和联网。连接同一台 Mac 的授权设备可以接着写未发送的文字草稿，附件留在原设备。手机可以确认方案、查看差异，应用或撤销代码改动请回到 Mac 操作。

## 第一次使用

1. **打开桌面端。** 当前桌面版面向搭载 Apple 芯片的 Mac。将 `Chorus.app` 放到 `~/Applications` 后打开。已有安装请看[保留数据升级](./docs/operations/chorus-macos.md#保留数据升级)。如果只有源码，先[准备开发环境](./docs/operations/chorus-development.md)，再[构建桌面版](./docs/operations/chorus-macos.md)。
2. **设置助理。** 给助理起名，从本机检测到的工具中选择 Agent 和模型。Chorus 复用已有配置和登录状态。Codex、Grok Build、OMP 等工具支持的协作能力以模型选择器为准。
3. **试一次只读协作。** 将仓库根目录添加到「项目」，打开「调度授权」。假设项目名为 `chorus`，在全局对话里试试下面这句话。

   > 请在 chorus 项目里只读根目录的 package.json，告诉我 packageManager 的原值和出处，不改代码。

4. **连接手机（可选）。** 在 Mac 和 Android 两端用同一账号登录 T3 Connect。若有多台电脑，选择目标 Mac。若已开启设备审批，在受信任的设备上批准连接。详见 [Android 构建与连接](./docs/operations/chorus-android.md)。

## 反馈与参与

[报告问题](https://github.com/zhuzw785287972-creator/chorus/issues/new?template=bug_report.yml) · [功能建议](https://github.com/zhuzw785287972-creator/chorus/discussions/categories/ideas) · [使用问答](https://github.com/zhuzw785287972-creator/chorus/discussions/categories/q-a) · [参与开发](./CONTRIBUTING.md)

如涉及密钥泄露、设备访问或权限绕过，请[私密报告安全问题](https://github.com/zhuzw785287972-creator/chorus/security/advisories/new)，避免在公开讨论中贴出敏感信息。

## 项目文档与许可

[文档目录](./docs/README.md) · [开发约定](./AGENTS.md) · [同步 T3 Code 官方源码](./docs/operations/chorus-upstream.md)

Chorus 是 [T3 Code](https://github.com/pingdotgg/t3code) 的非官方分支，沿用原生 Agent 会话、模型选择器、Git 工作树和差异查看功能。项目独立维护，与 T3 Tools, Inc. 无隶属关系，也未获其官方背书。仓库保留上游源码、版权声明和技术文档。源代码许可见 [LICENSE](./LICENSE)，上游名称、标志和图标的使用规则见 [TRADEMARK.md](./TRADEMARK.md)。
