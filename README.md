<p align="center">
  <img src="./assets/chorus/icon.png" width="80" height="80" alt="Chorus" />
</p>

<h1 align="center">Chorus</h1>

<p align="center">和一位助理对话，让多个 Agent 在各自的工作会话里协作。</p>

Chorus 是 [T3 Code](https://github.com/pingdotgg/t3code) 的非官方分支，由本项目独立维护。当前桌面版面向 **macOS Apple Silicon**，复用上游的原生会话、模型选择器、Git 工作树和差异查看功能。如果手里只有源码，从[本地开发](./docs/operations/chorus-development.md)开始，再按[打包指南](./docs/operations/chorus-macos.md)生成 `Chorus.app`。

## 第一次使用

1. 将构建包中的 `Chorus.app` 放到 `~/Applications` 并打开。初次启动时给助理起名，选择本机可用的 Agent 和模型。已有安装先看[保留数据升级](./docs/operations/chorus-macos.md#保留数据升级)。
2. 用「新建对话」直接聊天。需要处理代码时，将仓库根目录添加到「项目」。每个项目可以开多个会话，每个项目会话就是一个群聊。
3. 需要助理代为转交项目或邀请其他 Agent 时，打开「调度授权」。例如，添加名为 `chorus` 的项目后，在全局对话里发送下面的消息。

> 请在 chorus 项目中核对根目录 package.json 的 packageManager 字段。只读这一个文件，给出原值和依据，不改代码。

助理会把需要项目处理的请求转到项目会话，待确认事项和结果会回到原对话。可以从消息里查看具体会话。只想讨论时，直接告诉助理就好。

**调度和开发分别授权。** 协作开发先确认方案和文件范围，交付后可以查看差异，选择要应用到工作树的文件。应用变更后仍由你决定是否提交和推送。

## 常用文档

| 想做什么                                       | 从这里开始                                                    |
| ---------------------------------------------- | ------------------------------------------------------------- |
| 设置助理、配置 Agent、选工作树、看进度和交付   | [使用 Chorus](./docs/user/chorus.md)                          |
| 用手机连接电脑、构建 APK                       | [Android 与 T3 Connect](./docs/operations/chorus-android.md)  |
| 用当前源码启动开发环境、跑针对性测试           | [本地开发与验证](./docs/operations/chorus-development.md)     |
| 构建应用和 ZIP、隔离试用、更新与回退           | [macOS 打包与升级](./docs/operations/chorus-macos.md)         |
| 从 `upstream/main` 同步，单独验收后合回 `main` | [同步 T3 Code 官方源码](./docs/operations/chorus-upstream.md) |
| 查原生功能、架构和工程规范                     | [文档目录](./docs/README.md) · [开发约定](./AGENTS.md)        |

## 来源与许可

Chorus 独立维护，与 T3 Tools, Inc. 无隶属关系，也未获其官方背书。仓库保留上游源码、版权声明和技术文档。源代码许可见 [LICENSE](./LICENSE)，上游名称、标志和图标的使用规则见 [TRADEMARK.md](./TRADEMARK.md)。
