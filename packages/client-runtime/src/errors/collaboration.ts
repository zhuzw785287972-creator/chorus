import { msg, type M } from "gt-i18n";

export const snapshotErrors = {
  unsupported: msg(
    "This recipient only accepts small UTF-8 text files such as TXT, MD, or JSON. Remove images and other formats or switch Agents.",
  ),
  tooLarge: msg("This file exceeds the 2 MiB snapshot limit. Reduce its size and try again."),
};

export const snapshotLimitError = msg(
  "The message and file snapshots exceed the model’s input limit. Reduce the file size and try again.",
);

// 旧版 RPC 和历史记录只存中文诊断。按完整原文匹配，保留原始错误和日志。
const diagnostics = new Map([
  ["只能读取本会话的附件。", msg("You can only read attachments from this chat.")],
  ["附件已不可用，请重新上传。", msg("This attachment is no longer available. Upload it again.")],
  [
    "无法保存或读取会话，请刷新后重试。",
    msg("Couldn’t save or load the chat. Refresh and try again."),
  ],
  ["缺少助理档案。", msg("The assistant profile is missing.")],
  [
    "自主调度未授权或授权已变更，本次未继续邀请或指派 Agent。",
    msg(
      "Delegation permission is missing or has changed. No further Agents were invited or assigned.",
    ),
  ],
  ["请使用有效的名称。", msg("Enter a valid name.")],
  ["名称已存在。", msg("This name is already in use.")],
  ["标签已变更，请刷新后重新选择。", msg("Tags have changed. Refresh and select them again.")],
  ["请选择助理的默认 Agent 和模型。", msg("Choose the assistant’s default Agent and model.")],
  [
    "旧 Agent 身份不可复用，请新建 Agent。",
    msg("This Agent identity can’t be reused. Create a new Agent."),
  ],
  ["新会话只能由当前助理负责。", msg("Only the current assistant can manage new chats.")],
  [
    "复核须引用本群原评审或验收人的有效回报，并由原人只读核对。",
    msg(
      "Reference a valid report from the original reviewer or tester in this chat. That same person must recheck it in read-only mode.",
    ),
  ],
  [
    "引用的方案与当前助理、会话或原评审不符。",
    msg("The proposal doesn’t match this assistant, chat, or original review."),
  ],
  ["请先确认对应的开发方案。", msg("Approve the development proposal first.")],
  [
    "派工超出本次授权的文件范围。",
    msg("The assignment includes files outside the approved scope."),
  ],
  [
    "请明确评审或验收的文件范围，以便核对同一份代码。",
    msg("Specify which files to review or test so everyone checks the same code."),
  ],
  [
    "资料权限或 Agent 规则已变更，原派工没有继续。",
    msg("Access permissions or Agent rules changed. The original assignment stopped."),
  ],
  ["引用的消息不属于本群。", msg("The quoted message isn’t from this group chat.")],
  [
    "群成员未开放对应的文件或图片资料。",
    msg("Group members haven’t granted access to the required files or images."),
  ],
  [
    "资料权限已变化，本轮结果不再投递。",
    msg("Access permissions changed. This result won’t be delivered."),
  ],
  [
    "调整人员时请引用原交付并说明原因。",
    msg("Reference the original delivery and explain why you’re changing the assignee."),
  ],
  ["Agent 没有返回内容，请重新提问。", msg("The Agent returned no content. Ask again.")],
  [
    "用户已追加要求，原会话继续处理。",
    msg("The user added instructions. Work continues in the original chat."),
  ],
  ["未执行自动验收。", msg("No automated acceptance tests ran.")],
  [
    "请在全局对话里单独转交项目需求，不要同时指派或授权。",
    msg(
      "Forward project requests separately in the global chat. Don’t assign work or grant access in the same step.",
    ),
  ],
  [
    "涉及多个项目时，请将引用或附件分别发送至对应会话。",
    msg("For multiple projects, send quotes and attachments to each project chat separately."),
  ],
  ["项目或会话已变化，请核对后再试。", msg("The project or chat changed. Check it and try again.")],
  [
    "项目或会话已变化，未转交，请核对后再试。",
    msg("The project or chat changed. Nothing was forwarded. Check it and try again."),
  ],
  [
    "原请求已处理或取消，未重复转交。",
    msg("The original request was handled or canceled. It wasn’t forwarded again."),
  ],
  ["项目已不可用，未转交。", msg("The project is no longer available. Nothing was forwarded.")],
  [
    "原 Agent 不可用，未改派给同名 Agent。",
    msg(
      "The original Agent is unavailable. The work wasn’t reassigned to another Agent with the same name.",
    ),
  ],
  [
    "派工映射缺失，未重复执行。",
    msg("The assignment reference is missing. The work wasn’t run again."),
  ],
  [
    "上一次派工已结束但缺少可核实的交付，未重新运行。",
    msg("The last assignment ended without a verifiable delivery. It wasn’t run again."),
  ],
  [
    "未找到助理指派消息，未继续派工。",
    msg("The assistant’s assignment message wasn’t found. Dispatch stopped."),
  ],
  [
    "全局对话只能讨论方案，请在项目会话中提交开发方案。",
    msg(
      "Global chats are for discussing proposals. Submit the development proposal in a project chat.",
    ),
  ],
  [
    "请先收齐本轮交付再提交方案。",
    msg("Collect all deliveries for this round before submitting a proposal."),
  ],
  [
    "只能调整可用的协作 Agent的岗位规则。",
    msg("You can only change the role rules of available collaboration Agents."),
  ],
  [
    "同一批次不能评审或验收尚未集成的改动，请收齐开发结果后再派工。",
    msg(
      "Wait for all development results before assigning reviews or tests. Changes must be integrated first.",
    ),
  ],
  [
    "助理未返回完整的 Agent 档案，请重试。",
    msg("The assistant returned an incomplete Agent profile. Try again."),
  ],
  [
    "不能将助理作为协作 Agent指派。",
    msg("The assistant can’t be assigned as a collaborating Agent."),
  ],
  [
    "助理重复指派了相同工作，已暂停，请检查助理会话。",
    msg(
      "The assistant assigned the same work twice. Dispatch is paused. Check the assistant’s session.",
    ),
  ],
  ["助理没有返回内容，请重新提问。", msg("The assistant returned no content. Ask again.")],
  [
    "原派工已不可用，未重复派工。",
    msg("The original assignment is unavailable. It wasn’t dispatched again."),
  ],
  [
    "原执行人或消息不可用，未继续投递。",
    msg("The original assignee or message is unavailable. Delivery stopped."),
  ],
  ["授权依据已经变化，未继续派工。", msg("The basis for authorization changed. Dispatch stopped.")],
  [
    "排队期间成员权限已变化，引用或附件未投递。",
    msg("Member permissions changed while queued. The quote or attachment wasn’t delivered."),
  ],
  [
    "多人消息处理被中断。已保留各人回执，请仅重试未完成的部分。",
    msg(
      "Delivery to multiple recipients was interrupted. Receipts were saved. Retry only unfinished work.",
    ),
  ],
  ["收件人已变化，未继续投递。", msg("The recipient changed. Delivery stopped.")],
  [
    "排队期间工作区或工作会话已变化，未继续投递。",
    msg("The workspace or work session changed while queued. Delivery stopped."),
  ],
  [
    "工作树已变更，请核对当前分支和目录后重试。",
    msg("The worktree changed. Check the current branch and directory, then try again."),
  ],
  ["请先恢复会话再切换工作树。", msg("Restore the chat before switching worktrees.")],
  ["未连接工作树服务。", msg("The worktree service isn’t connected.")],
  [
    "有会话正在使用这个工作目录，请等工作结束再切换分支。",
    msg("A session is using this directory. Wait for it to finish before switching branches."),
  ],
  [
    "当前群聊正在工作，请等工作结束再更换工作树。",
    msg("This group chat is busy. Wait for it to finish before switching worktrees."),
  ],
  [
    "项目会话有待确认的方案，请先处理或取消方案。",
    msg("This project chat has a pending proposal. Review or cancel it first."),
  ],
  ["未找到助理。", msg("Assistant not found.")],
  ["请选择要导入的 Agent。", msg("Select the Agents to import.")],
  ["请更改保留的标签名称。", msg("Choose a different name for this reserved tag.")],
  [
    "该 Agent 已导入，请刷新预览。",
    msg("This Agent has already been imported. Refresh the preview."),
  ],
  ["标签名称已存在。", msg("This tag name is already in use.")],
  ["该标签已变更。", msg("This tag has changed.")],
  ["不能删除助理。", msg("You can’t delete the assistant.")],
  [
    "助理仍负责现有会话，不能删除。",
    msg("The assistant still manages existing chats and can’t be deleted."),
  ],
  [
    "该 Agent 所在的会话正在回复，请稍后删除。",
    msg("A chat with this Agent is generating a reply. Delete the Agent later."),
  ],
  ["请为助理指定默认模型。", msg("Set a default model for the assistant.")],
  ["Agent 标识无效。", msg("Invalid Agent ID.")],
  [
    "只支持一位助理，不能新增或更换助理。",
    msg("Only one assistant is supported. You can’t add or replace the assistant."),
  ],
  ["项目不存在或已归档。", msg("The project doesn’t exist or is archived.")],
  [
    "只能从可用的全局对话创建同一助理的项目会话。",
    msg("Start from an available global chat and use the same assistant for the project chat."),
  ],
  [
    "无法创建全局对话的独立目录。",
    msg("Couldn’t create a separate directory for the global chat."),
  ],
  ["全局对话目录不可用，请重试。", msg("The global chat directory is unavailable. Try again.")],
  ["会话不存在。", msg("Chat not found.")],
  ["请先恢复会话再操作。", msg("Restore the chat first.")],
  ["请选择可用的协作 Agent。", msg("Choose an available collaboration Agent.")],
  [
    "请先停止该 Agent 当前的运行，再更改资料范围或移出群聊。",
    msg(
      "Stop the Agent’s current run before changing its access or removing it from the group chat.",
    ),
  ],
  [
    "全局对话只能分享消息和附件，不能授予项目访问权限。",
    msg("Global chats can share messages and attachments but can’t grant project access."),
  ],
  ["该 Agent 不在本会话中。", msg("This Agent isn’t in this chat.")],
  [
    "指定运行已结束或尚未启动，未另开会话。",
    msg("The selected run ended or hasn’t started. No new session was opened."),
  ],
  [
    "原关联已变更，请进入项目会话处理。",
    msg("The original link changed. Continue in the project chat."),
  ],
  ["原调度授权已变更，请重新指派。", msg("Delegation permission changed. Assign the work again.")],
  [
    "运行已在停止中，未重复发送。",
    msg("The run is already stopping. No duplicate request was sent."),
  ],
  [
    "当前 Agent 不支持运行中插入消息。请明确选择原会话排队。",
    msg(
      "This Agent can’t take new messages during a run. Choose to queue the message in the original session.",
    ),
  ],
  ["请明确需要补充的 Agent 和要求。", msg("Specify the Agent and the additional instructions.")],
  ["派工依据不存在。", msg("The assignment record is missing.")],
  ["助理正在处理消息，请稍后再确认。", msg("The assistant is handling a message. Confirm later.")],
  [
    "指定项目会话时只能发给助理。",
    msg("When targeting a project chat, send only to the assistant."),
  ],
  [
    "请单独联系助理，或同时点名多位 Agent。",
    msg("Message the assistant separately or mention multiple Agents together."),
  ],
  [
    "工作会话与当前成员或工作区不匹配，请返回对话重新选择。",
    msg(
      "The work session doesn’t match this member or workspace. Return to the chat and choose again.",
    ),
  ],
  ["只能引用本会话中的消息。", msg("You can only quote messages from this chat.")],
  ["请输入消息或添加附件。", msg("Enter a message or add an attachment.")],
  [
    "有成员没有接收引用消息、文件或图片的权限。",
    msg("Some members lack permission to receive quoted messages, files, or images."),
  ],
  ["只能使用本会话的附件。", msg("Use only attachments from this chat.")],
  [
    "全局对话不能操作工作树或批准开发，请在项目会话中继续。",
    msg(
      "Manage worktrees and approve development in the project chat. These actions aren’t available in global chats.",
    ),
  ],
  [
    "请从方案对应的项目会话查看交付。",
    msg("View the delivery in the project chat for this proposal."),
  ],
  ["当前实例不能停止运行。", msg("This instance can’t stop a run.")],
  [
    "无法核实原生会话的回复，请查看原会话，未自动重发。",
    msg(
      "Couldn’t verify the native session’s reply. Check the original session. Nothing was resent automatically.",
    ),
  ],
  ["指定运行已结束。", msg("The selected run has ended.")],
  ["指定运行已结束，未另开运行。", msg("The selected run ended. No new run was started.")],
  [
    "模型还不能接收即时追加，未发送。可选择排到原会话下一轮。",
    msg(
      "The model can’t take live updates yet. Nothing was sent. You can queue this for the next turn in the same session.",
    ),
  ],
  ["没有收到原运行的追加回执。", msg("No follow-up receipt was received from the original run.")],
  [
    "该运行已结束或无法即时引导，未另开运行。",
    msg("The run ended or can’t accept live instructions. No new run was started."),
  ],
  [
    "送达待核实，请查看原工作会话。",
    msg("Delivery is unconfirmed. Check the original work session."),
  ],
  [
    "用户已请求停止本轮，未写入改动。",
    msg("The user asked to stop this run. No changes were written."),
  ],
  [
    "追加回执尚未核实，保留原工作会话。",
    msg("The follow-up receipt is unconfirmed. The original work session was kept."),
  ],
  [
    "未核实本次补充是否送达，已暂停写入，请助理核对。",
    msg("Follow-up delivery is unconfirmed. Writes are paused. Ask the assistant to check."),
  ],
  [
    "原运行已停止或出错，排队补充未发送。",
    msg("The previous run stopped or failed. The queued follow-up wasn’t sent."),
  ],
  [
    "交付、授权或工作树已变化，请重新预览。",
    msg("The delivery, authorization, or worktree changed. Preview again."),
  ],
  [
    "无法核实授权时的原文或暂存区已有变化。",
    msg("Couldn’t verify the original content at approval time, or the staging area has changed."),
  ],
  ["方案的只读输入已变化。", msg("Read-only inputs to the proposal changed.")],
  [
    "授权前已有本地改动，保留原文件。",
    msg("Local changes predate approval. The original file was kept."),
  ],
  ["只能由原操作人撤销。", msg("Only the person who applied the change can undo it.")],
  [
    "应用后文件或交付版本已被修改，保留当前文件。",
    msg("The file or delivery changed after it was applied. The current file was kept."),
  ],
  ["原文件已有其他改动。", msg("The original file has other changes.")],
  ["请先确认对应的项目方案。", msg("Approve the corresponding project proposal first.")],
  ["尚无已发布的交付差异。", msg("No delivery diff has been published yet.")],
  [
    "原开发授权已失效，只能撤销本人已应用且未被修改的文件。",
    msg(
      "Development permission expired. You can only undo changes you applied to files that haven’t changed since.",
    ),
  ],
  [
    "该版本有验收命令未通过，请核对后再决定是否应用。",
    msg("Some acceptance commands failed for this version. Check the results before applying it."),
  ],
  [
    "本版没有可核实的自动验收记录。",
    msg("This version has no verifiable automated acceptance results."),
  ],
  [
    "所选文件有冲突、未授权或状态已变化，未执行操作。",
    msg("Selected files conflict, lack approval, or have changed. No action was taken."),
  ],
  [
    "文件在操作期间已变化，未覆盖外部修改。",
    msg("The file changed during the operation. External changes weren’t overwritten."),
  ],
  [
    "拒绝通过链接或特殊文件应用交付。",
    msg("Can’t apply a delivery through links or special files."),
  ],
  ["不能修改带特殊权限的文件。", msg("Files with special permissions can’t be modified.")],
  [
    "无法读取或创建独立工作区，请检查项目、仓库和文件权限。",
    msg(
      "Couldn’t read or create an isolated workspace. Check the project, repository, and file permissions.",
    ),
  ],
  ["需要列出本版方案允许改动的文件。", msg("List the files this proposal version may change.")],
  [
    "方案中有重复、受保护或不安全的文件路径。",
    msg("The proposal contains duplicate, protected, or unsafe file paths."),
  ],
  ["拒绝通过链接访问目录。", msg("Directory access through links is blocked.")],
  [
    "文件过大、非普通文件或存在链接，请缩小改动范围。",
    msg("A file is too large, isn’t a regular file, or has links. Narrow the scope of the change."),
  ],
  ["仅支持 UTF-8 文本文件。", msg("Only UTF-8 text files are supported.")],
  [
    "项目路径已变动，请重新核对工作树。",
    msg("The project path changed. Check the worktree again."),
  ],
  ["当前会话的项目不存在。", msg("The project for this chat no longer exists.")],
  [
    "全局对话目录已变化，未切换到其他项目。",
    msg("The global chat directory changed. No other project was selected."),
  ],
  [
    "只有本群助理可以提交方案和清单。",
    msg("Only this group’s assistant can submit proposals and checklists."),
  ],
  [
    "助理清单已有新版本，请重新读取后再更新。",
    msg("The assistant’s checklist has a newer version. Read it before updating."),
  ],
  [
    "局部更新没有对应唯一的清单原文，保留已有内容。",
    msg(
      "The partial update didn’t match a unique part of the checklist. Existing content was kept.",
    ),
  ],
  [
    "清单过长，请助理先整理现有内容。",
    msg("The checklist is too long. Ask the assistant to organize it first."),
  ],
  ["请引用本群已发布的真实依据。", msg("Cite actual evidence posted in this group chat.")],
  [
    "方案需要真实的依据、内容和验收条件。",
    msg("The proposal needs supporting evidence, details, and acceptance criteria."),
  ],
  ["只能修订当前会话的最新方案。", msg("Only the latest proposal in this chat can be revised.")],
  ["方案须指定允许写入的文件。", msg("Specify which files the proposal allows writing to.")],
  ["验收命令无效。", msg("Invalid acceptance command.")],
  [
    "方案不存在、已撤销或有新版本，请重新核对。",
    msg("The proposal is missing, revoked, or superseded. Check again."),
  ],
  [
    "方案与当前项目或工作树不匹配。",
    msg("The proposal doesn’t match the current project or worktree."),
  ],
  ["批准记录已变化。", msg("The approval record changed.")],
  ["该版方案尚未获准开发。", msg("Development hasn’t been approved for this proposal version.")],
  [
    "找不到当前授权下同版交付的实测记录，请重新确认验收范围。",
    msg(
      "No test record matches this delivery version and authorization. Confirm the test scope again.",
    ),
  ],
  [
    "交付、复测范围或命令已有变化，不能沿用原测试授权。",
    msg(
      "The delivery, retest scope, or command changed. Previous test permission no longer applies.",
    ),
  ],
  [
    "附件信息无效，请重新选择。",
    msg("Invalid attachment information. Select the attachment again."),
  ],
  [
    "只能修改本人在当前会话发送的普通消息。",
    msg("You can only edit regular messages you sent in this chat."),
  ],
  ["消息已被修改，请重新打开后再操作。", msg("The message has changed. Reopen it and try again.")],
  [
    "这条消息已开始处理或已取消，请刷新后再试。",
    msg("This message is being processed or was canceled. Refresh and try again."),
  ],
  ["这条消息正在排队，请在队列中修改。", msg("This message is queued. Edit it in the queue.")],
  ["用户已取消", msg("Canceled by the user.")],
  ["消息不能为空。", msg("The message can’t be empty.")],
  [
    "收件人已变化，请取消排队后重新发送。",
    msg("Recipients changed. Cancel the queued message and send it again."),
  ],
  [
    "原消息或项目已不可用，未创建会话分支。",
    msg("The original message or project is unavailable. No chat branch was created."),
  ],
  ["全局对话目录不可用。", msg("The global chat directory is unavailable.")],
  ["无法为分支创建独立目录。", msg("Couldn’t create a separate directory for the chat branch.")],
  [
    "助理返回的派工或方案字段不完整，未执行本次决定。请打开助理工作会话核对。",
    msg(
      "The assistant’s assignment or proposal was incomplete. No action was taken. Check the assistant’s work session.",
    ),
  ],
  [
    "指定 Agent 不可用或不支持只读协作。",
    msg("This Agent is unavailable or doesn’t support read-only collaboration."),
  ],
  ["Agent 启动检测超时，请稍后重试。", msg("The Agent startup check timed out. Try again later.")],
  [
    "该 Agent 不能浏览整个项目。请明确指定所需文件，或仅提供文字说明。",
    msg(
      "This Agent can’t browse the whole project. Specify the files it needs or provide text only.",
    ),
  ],
  [
    "群聊工作树已变更，本次派工未发送。",
    msg("The group chat’s worktree changed. The assignment wasn’t sent."),
  ],
  [
    "工作会话未返回运行编号，请查看原会话。",
    msg("The work session returned no run ID. Check the original session."),
  ],
  [
    "指定运行已停止，其他运行不受影响。",
    msg("The selected run stopped. Other runs weren’t affected."),
  ],
  [
    "SOUL 版本已变化。已保留最新内容，请核对后再编辑。",
    msg("The SOUL version changed. The latest content was kept. Review it before editing."),
  ],
  [
    "请填写完整的 SOUL，最多 12000 个字符。",
    msg("Enter the complete SOUL, up to 12,000 characters."),
  ],
  ["请选择可恢复的历史版本。", msg("Choose a previous version that can be restored.")],
  ["每次只允许维护一个 SOUL 段落。", msg("Edit only one SOUL section at a time.")],
  [
    "该 SOUL 段落由用户保护或已移除，助理不能修改。",
    msg("This SOUL section is protected by the user or was removed. The assistant can’t edit it."),
  ],
  ["成员或权限已变化，请重新选择。", msg("Members or permissions changed. Select again.")],
  ["该 Agent 不在当前群中。", msg("This Agent isn’t a member of this group chat.")],
  ["该 Agent 无权接收引用消息或图片。", msg("This Agent can’t receive quoted messages or images.")],
  [
    "指派超出群成员的资料范围，未提供代码或旧上下文。",
    msg("The assignment exceeded the member’s access. No code or previous context was provided."),
  ],
  [
    "项目代码基线已变化，本版无法继续写入。请助理重新核对并提交新版。",
    msg(
      "The project baseline changed. This version can’t write more changes. Ask the assistant to review and submit a new version.",
    ),
  ],
  [
    "独立工作区包含未核对的改动，保留原内容。",
    msg("The isolated workspace contains unverified changes. The original content was kept."),
  ],
  ["没有收到可写入的差异。", msg("No writable diff was received.")],
  ["拒绝写入未授权文件。", msg("Writing to an unauthorized file is blocked.")],
  [
    "该文件已被其他人修改，保留原内容，请重新核对。",
    msg("Someone else modified this file. The existing content was kept. Check again."),
  ],
  ["只能在新路径创建文件。", msg("Files can only be created at new paths.")],
  [
    "未找到唯一的原文，已取消本次写入。",
    msg("The original text didn’t match exactly once. The write was canceled."),
  ],
  ["拒绝二进制或过大改动。", msg("Binary or oversized changes aren’t allowed.")],
  ["未产生有效差异。", msg("No valid diff was produced.")],
  ["个人工作树已发生改动，停止集成。", msg("Your worktree changed. Integration stopped.")],
  ["交付目录路径异常。", msg("Invalid delivery directory path.")],
  [
    "交付目录已存在，请核对后重试。",
    msg("The delivery directory already exists. Check it and try again."),
  ],
  ["交付目录在写入前已变化。", msg("The delivery directory changed before the write.")],
  [
    "请核对项目会话的关联、助理和归档状态。",
    msg("Check the project chat’s link, assistant, and archive status."),
  ],
  [
    "这条消息涉及多个项目，请引用具体的项目回报。",
    msg("This message covers multiple projects. Quote a specific project report."),
  ],
  [
    "引用的项目会话已解除关联或已不可用。",
    msg("The quoted project chat is unlinked or no longer available."),
  ],
  ["请引用指定项目的回报。", msg("Quote a report from the selected project.")],
  [
    "未找到原始用户请求，未转交。",
    msg("The original user request wasn’t found. Nothing was forwarded."),
  ],
  ["引用的项目会话已不可用。", msg("The quoted project chat is no longer available.")],
  ["找不到这个项目，请重新选择。", msg("Project not found. Choose again.")],
  [
    "引用属于另一个项目会话，请核对后再发。",
    msg("The quote is from another project chat. Check before sending."),
  ],
  [
    "分项目转交只能使用原文中的独立片段，请分别发送附件或引用。",
    msg(
      "Forward only separate excerpts of the original message to each project. Send attachments or quotes separately.",
    ),
  ],
  [
    "项目执行中断，请查看项目会话，未重新派工。",
    msg(
      "Project execution was interrupted. Check the project chat. The work wasn’t assigned again.",
    ),
  ],
  [
    "这份方案不属于当前全局对话，未变更授权。",
    msg("The proposal doesn’t belong to this global chat. Permissions weren’t changed."),
  ],
  [
    "请明确要处理的项目，或引用对应的项目消息继续。",
    msg("Specify the project or quote its message to continue."),
  ],
  [
    "请引用要继续的项目会话消息，或说明要新建的会话主题。",
    msg(
      "Quote a message from the project chat you want to continue, or describe a topic for a new chat.",
    ),
  ],
  [
    "请明确列出每个项目及其要求，或分别引用对应的项目会话。",
    msg(
      "List each project and its requirements, or quote the corresponding project chats separately.",
    ),
  ],
  ["未明确可读取的文件范围。", msg("The readable files haven’t been specified.")],
  [
    "原项目和交付工作树都有新差异，请确认要复核哪一份。",
    msg(
      "Both the original project and the delivery worktree have new changes. Choose which one to recheck.",
    ),
  ],
  ["没有可复核的交付工作树。", msg("No delivery worktree is available to recheck.")],
  [
    "未发现新的代码差异，没有启动复核。",
    msg("No new code changes were found. No recheck was started."),
  ],
  ["复核文件与原评审不一致。", msg("The files don’t match those in the original review.")],
  [
    "项目代码基线已变化，本版停止写入与自动验收。",
    msg(
      "The project baseline changed. Writes and automated acceptance tests stopped for this version.",
    ),
  ],
  [
    "交付工作树已被外部修改，请先核对差异。",
    msg("The delivery worktree was modified externally. Check the diff first."),
  ],
  [
    "原评审快照缺少可校验的依据或已变动，请核对原交付。",
    msg(
      "The original review snapshot changed or lacks verifiable evidence. Check the original delivery.",
    ),
  ],
  [
    "原评审涉及的文件没有新差异，本轮没有启动复核。",
    msg("The files in the original review have no new changes. No recheck was started."),
  ],
  ["工作树目录异常。", msg("Invalid worktree directory.")],
  [
    "本轮核查期间代码已变化，旧结论不能用于当前版本，请重新核对。",
    msg(
      "The code changed during review. The old findings don’t apply to this version. Review again.",
    ),
  ],
  [
    "没有找到可核实的原始派工记录，未重新执行。",
    msg("No verifiable original assignment was found. The work wasn’t run again."),
  ],
  [
    "派工已记录，未查到匹配的原生运行回执。请核实原会话，未自动重发。",
    msg(
      "The assignment was recorded, but no matching native run receipt was found. Check the original session. Nothing was resent automatically.",
    ),
  ],
  [
    "未找到与本人、项目、工作树、模型和派工编号一致的回执，未重新发送。",
    msg(
      "No receipt matched the user, project, worktree, model, and assignment ID. Nothing was resent.",
    ),
  ],
  [
    "原生运行已中断，未自动重发。",
    msg("The native run was interrupted. Nothing was resent automatically."),
  ],
  [
    "原生工作会话未正常完成，未自动重发。",
    msg("The native work session didn’t finish normally. Nothing was resent automatically."),
  ],
  [
    "原生运行缺少最终回执。请打开原会话核实，未自动重发。",
    msg(
      "The native run has no final receipt. Check the original session. Nothing was resent automatically.",
    ),
  ],
  [
    "人员规则或资料权限已变更，未采用旧会话结果。",
    msg("Agent rules or access permissions changed. The previous session’s result wasn’t used."),
  ],
  [
    "服务在写入回执确认前退出。请在独立工作区核对差异，未重复写入。",
    msg(
      "The service exited before confirming the write receipt. Check the diff in the isolated workspace. The write wasn’t repeated.",
    ),
  ],
  ["会话已移除，不能同步草稿。", msg("This chat was removed. Its draft can’t sync.")],
  ["回收站已变化，请重新选择会话。", msg("Trash has changed. Select the chats again.")],
  [
    "当前或关联会话正在运行、排队或等待确认，请先处理。",
    msg(
      "Resolve active runs, queued work, or pending approvals in this chat or its linked chats first.",
    ),
  ],
  ["请选择会话。", msg("Select a chat.")],
  ["只能永久删除仍在回收站的会话。", msg("Only chats still in Trash can be permanently deleted.")],
  [
    "有待确认的方案，请先恢复会话处理。",
    msg("A proposal needs approval. Restore the chat to review it first."),
  ],
  [
    "所选会话已变化，请重新选择空会话。",
    msg("The selected chats changed. Select empty chats again."),
  ],
  [
    "有待确认的方案，请先处理或取消方案。",
    msg("A proposal needs approval. Review or cancel it first."),
  ],
  [
    "请为单个会话填写 1 到 120 字的标题。",
    msg("Enter a title of 1–120 characters for a single chat."),
  ],
  ["分组名称不能超过 60 字。", msg("Group names can’t exceed 60 characters.")],
  ["请选择稍后处理时间。", msg("Choose a snooze time.")],
  ["请选择未来的时间。", msg("Choose a future time.")],
  ["会话已变更，请刷新后再试。", msg("The chat changed. Refresh and try again.")],
  ["消息搜索失败，请重试。", msg("Message search failed. Try again.")],
  [
    "工作树不存在或不属于当前项目，请重新选择工作树。",
    msg("The worktree is missing or doesn’t belong to this project. Choose another worktree."),
  ],
  ["请选择 Git 仓库的工作树根目录。", msg("Select the root of a Git worktree.")],
  [
    "全局对话目录不可用，未切换到其他目录。",
    msg("The global chat directory is unavailable. No other directory was selected."),
  ],
  [
    "工作树分支读取失败，请检查项目目录。",
    msg("Couldn’t read the worktree branch. Check the project directory."),
  ],
  ["请指定有效的 Git 分支名称。", msg("Enter a valid Git branch name.")],
  [
    "所选工作树的分支已经变化，请刷新后重新选择。",
    msg("The selected worktree’s branch changed. Refresh and select again."),
  ],
  ["请选择仓库的工作树根目录。", msg("Select the root of the repository’s worktree.")],
  [
    "范围内有未解决的冲突、链接或子模块。",
    msg("The selected files include unresolved conflicts, links, or submodules."),
  ],
  [
    "无法安全定位原仓库的对象目录。",
    msg("Couldn’t safely locate the original repository’s object directory."),
  ],
  [
    "独立工作树与指定版本不一致。",
    msg("The isolated worktree doesn’t match the specified revision."),
  ],
  [
    "交付工作树已变动，原内容已保留。",
    msg("The delivery worktree changed. The original content was kept."),
  ],
  [
    "交付工作树的基准或暂存区已变化，停止写入。",
    msg("The delivery worktree’s base revision or staging area changed. Writes stopped."),
  ],
  [
    "交付工作树出现未授权的文件，已保留，请先核对。",
    msg("The delivery worktree contains unapproved files. They were kept. Check them first."),
  ],
  ["用量读取失败，请重试。", msg("Couldn’t load usage statistics. Try again.")],
  [
    "验收命令只接受固定的两个参数，不能附加选项。",
    msg("Acceptance commands require exactly two arguments and no extra options."),
  ],
  [
    "仅支持 node 或 python3 加已列明的脚本，以及 mvn test、gradle test、pnpm test。",
    msg("Use node or python3 with a listed script, or run mvn test, gradle test, or pnpm test."),
  ],
  ["请移除重复的验收命令。", msg("Remove duplicate acceptance commands.")],
  ["package.json 不是有效的 JSON。", msg("package.json isn’t valid JSON.")],
  [
    "pnpm 隔离测试不读取额外的包管理器配置，请只列出 package.json、脚本和所需源码。",
    msg(
      "Isolated pnpm tests ignore extra package manager configuration. List only package.json, scripts, and required source files.",
    ),
  ],
  [
    "pnpm test 需要独立的 test 脚本，不能有 pretest 或 posttest 钩子。",
    msg("pnpm test requires a standalone test script without pretest or posttest hooks."),
  ],
  [
    "pnpm test 仅支持 node 文件.js 单脚本，不允许参数、其他命令或 shell 语法。",
    msg(
      "pnpm test supports only a single node file.js script without arguments, other commands, or shell syntax.",
    ),
  ],
  [
    "检测到多个 Gradle 发行包，请设置 GRADLE_HOME 指定验收版本。",
    msg("Multiple Gradle distributions found. Set GRADLE_HOME to the version to use for testing."),
  ],
  ["未找到本机 JDK，请检查 JAVA_HOME。", msg("No local JDK found. Check JAVA_HOME.")],
  ["未找到 Maven，请检查 MAVEN_HOME 或 PATH。", msg("Maven not found. Check MAVEN_HOME or PATH.")],
  [
    "未找到 Gradle，请配置 GRADLE_HOME 或 PATH。隔离验收不执行项目包装脚本。",
    msg(
      "Gradle not found. Set GRADLE_HOME or PATH. Isolated tests don’t run project wrapper scripts.",
    ),
  ],
  ["未找到开发工具中的 Python 3。", msg("Python 3 wasn’t found in the developer tools.")],
  ["未找到独立 Node 运行时。", msg("No standalone Node runtime was found.")],
  ["验收超时，已终止本轮进程。", msg("Acceptance testing timed out. The process was terminated.")],
  [
    "验收输出超过 256 KiB，进程已中止。",
    msg("Test output exceeded 256 KiB. The process was stopped."),
  ],
  [
    "无法启动 macOS 隔离验收，请检查 sandbox-exec 和工具安装。",
    msg("Couldn’t start isolated tests on macOS. Check sandbox-exec and your tools."),
  ],
  [
    "Gradle 绑定端口失败，隔离验收只允许文件锁保留本地 UDP 端口。",
    msg("Gradle couldn’t bind a port. Isolated tests allow local UDP ports only for file locking."),
  ],
  [
    "隔离副本缺少依赖，未使用外网或本机缓存。",
    msg("The isolated copy is missing dependencies. The network and local cache weren’t used."),
  ],
  [
    "当前 JDK 与构建工具不兼容，请核对 JAVA_HOME。",
    msg("The current JDK is incompatible with the build tool. Check JAVA_HOME."),
  ],
  [
    "隔离验收禁止访问宿主配置、其他文件、外网或未授权程序。",
    msg(
      "Isolated tests can’t access host settings, other files, the network, or unapproved programs.",
    ),
  ],
  ["隔离验收被中断。", msg("Isolated testing was interrupted.")],
  [
    "无法在隔离副本中执行或核对测试，本项未通过。",
    msg("Couldn’t run or verify the test in the isolated copy. This check failed."),
  ],
  [
    "当前收件人仅支持 UTF-8 小文本附件（如 TXT、MD、JSON），请移除图片或其他格式，或切换 Agent。",
    snapshotErrors.unsupported,
  ],
  ["文件超过 2 MiB 的快照上限，请缩小文件。", snapshotErrors.tooLarge],
  ["消息和附件快照超出模型输入上限，请缩小文件后再发。", snapshotLimitError],
]);

// 文件名、Agent 名和模型标识来自原会话，不参与翻译。
export function collaborationErrorCopy(message: string) {
  const copy = diagnostics.get(message);
  if (copy) return copy;
  const previous = /^(.+) 上次未能交付，已暂停自动重试。请先检查工作会话。$/u.exec(message)?.[1];
  if (previous)
    return msg`The last delivery from ${{ name: previous }} failed. Automatic retries are paused. Check the work session first.`;
  const duplicate = /^同一批次出现重复写入路径 (.+)，请按顺序安排。$/u.exec(message)?.[1];
  if (duplicate)
    return msg`Multiple assignments would write to ${{ path: duplicate }} in the same batch. Schedule them in sequence.`;
  const model = /^该 Agent 未提供模型 (.+)，请在设置中重新选择。$/u.exec(message)?.[1];
  if (model)
    return msg`This Agent doesn’t offer the model ${{ model }}. Choose another model in Settings.`;
  const pending = /^(.+) 的运行尚未取得最终回执，未自动重试。请核对原会话。$/u.exec(message)?.[1];
  if (pending)
    return msg`No final receipt for the run by ${{ name: pending }}. Check the original session. No automatic retry was made.`;
  const failed = /^(.+) 的工作会话未正常完成，请打开原会话查看。$/u.exec(message)?.[1];
  if (failed)
    return msg`The work session for ${{ name: failed }} didn’t finish normally. Check the original session.`;
  const missing = /^(.+) 没有返回总结，请查看工作会话。$/u.exec(message)?.[1];
  if (missing) return msg`No summary from ${{ name: missing }}. Check the work session.`;
  const [, name, code] =
    /^(.+) 无法使用工作会话（([^（）]+)），请检查原会话、模型和项目权限。$/u.exec(message) ?? [];
  if (name && code)
    return msg`${{ name }} can’t use the work session (${{ code }}). Check the original session, model, and project permissions.`;
  const entry = /^请在方案中列出验收入口 (.+) 和所需依赖。$/u.exec(message)?.[1];
  if (entry)
    return msg`List the test entry point ${{ path: entry }} and its dependencies in the proposal.`;
  const approval = /^请把测试入口 (.+) 加入获准的文件范围。$/u.exec(message)?.[1];
  if (approval)
    return msg`Include the test entry point ${{ path: approval }} in the approved files.`;
  const launcher = /^未找到唯一的 (.+) 启动器，请检查本机工具安装。$/u.exec(message)?.[1];
  if (launcher)
    return msg`Couldn’t find a unique ${{ prefix: launcher }} launcher. Check your local installation.`;
  const file = /^未提供获准的验收文件 (.+)。$/u.exec(message)?.[1];
  if (file) return msg`The approved test file ${{ path: file }} is missing.`;
  return undefined;
}

export function collaborationNotice(message: string, resolve: M): string {
  const copy = collaborationErrorCopy(message);
  if (copy) return resolve(copy);

  // 交付预览可以同时包含授权和验收提示，仅转换两句都可识别的组合。
  const split = message.indexOf("。 ");
  if (split !== -1) {
    const first = diagnostics.get(message.slice(0, split + 1));
    const second = diagnostics.get(message.slice(split + 2));
    if (first && second) return resolve(first) + " " + resolve(second);
  }
  return message;
}
