import { expect, it } from "@effect/vitest";
import { employeePrompt, supervisorPrompt } from "./instructions.ts";
import {
  explicitProjectRoute,
  resolveProjectRoutes,
  resolveProjectRoute,
  type ProjectRouting,
} from "./projectRouting.ts";

const project = { projectId: "dist-id", title: "distribution" };
const projects = [project, { projectId: "v2-id", title: "distribution-v2" }];
const first = { projectId: project.projectId, room: "work-1", title: "需求 #1484" };
const second = { ...first, room: "work-2", title: "退款校验" };
const open = { projectId: project.projectId, title: first.title };
const context: ProjectRouting = { projects, rooms: [], text: "请在Distribution里处理需求 #1484。" };
const ambiguous = { error: expect.any(String) };

it("only shortcuts explicit unambiguous addresses or a continuation of the immediately preceding relay", () => {
  const text = "请在 distribution 项目做一次只读核对";
  expect(explicitProjectRoute({ ...context, text })).toEqual({ projectId: project.projectId });
  for (const r of [
    { ...context, text, projects: [...projects, { ...project, projectId: "another" }] },
    { ...context, text, rooms: [first] },
    { ...context, text, quoteRoom: first.room },
    { ...context, text: text + "并在 distribution-v2 对比" },
    { ...context, text: "聊聊 distribution 项目做什么" },
    { ...context, text: text + "可以吗？" },
    { ...context, text: "请在 distribution 项目做什么比较好" },
    { ...context, text: text + "，先别转交" },
    { ...context, text: text + "，请暂缓派工" },
    { ...context, text: text + "，还要在 beta 项目查找" },
  ])
    expect(explicitProjectRoute(r)).toBeUndefined();
  const continuation = { ...context, text: "请在刚才的会话继续，核对结果。", rooms: [first] };
  expect(explicitProjectRoute(continuation, first.room)).toEqual({
    projectId: first.projectId,
    room: first.room,
  });
  expect(explicitProjectRoute(continuation, second.room)).toBeUndefined();
  expect(
    explicitProjectRoute({ ...continuation, text: "请在刚才的会话继续，先别转交" }, first.room),
  ).toBeUndefined();
  expect(
    explicitProjectRoute({ ...continuation, rooms: [first, second] }, first.room),
  ).toBeUndefined();
  expect(
    explicitProjectRoute(
      { ...continuation, text: "请在刚才的会话继续，核对 distribution-v2" },
      first.room,
    ),
  ).toBeUndefined();
});
it("requires a unique named project for new work and never trusts a guessed project ID", () => {
  expect(resolveProjectRoute(context, open)).toEqual(open);
  expect(resolveProjectRoute(context, { ...open, projectId: "hidden" })).toEqual(ambiguous);
  for (const text of [
    "你好",
    "请处理distribution-v2里的问题",
    "distribution-test",
    "distribution.api",
    "mydistribution",
    "对比 distribution 与 distribution-v2",
  ]) {
    expect(resolveProjectRoute({ ...context, text }, open)).toEqual(ambiguous);
  }
  const duplicate = {
    ...context,
    projects: [...projects, { projectId: "copy", title: "DISTRIBUTION" }],
  };
  expect(resolveProjectRoute(duplicate, open)).toEqual(ambiguous);
  expect(resolveProjectRoute({ ...duplicate, text: "请处理 dist-id 的需求 #1484" }, open)).toEqual(
    open,
  );
});

it("keeps a follow-up on the linked conversation, even when a model proposes a second title", () => {
  const linked = { ...context, rooms: [first] };
  expect(resolveProjectRoute(linked, open)).toEqual(first);
  expect(resolveProjectRoute(linked, { ...open, title: "需求 #1484 补充" })).toEqual(first);
  expect(resolveProjectRoute({ ...linked, text: "请继续分析边界" }, first)).toEqual(first);
  const newWork = { ...linked, text: "distribution 另开会话分析退款校验" };
  expect(resolveProjectRoute(newWork, { ...open, title: "退款校验" })).toEqual({
    ...open,
    title: "退款校验",
  });
  expect(resolveProjectRoute({ ...linked, text: "你好" }, open)).toEqual(ambiguous);
});

it("does not treat a year or an amount as a ticket or override a new topic", () => {
  const rooms = [
    { ...first, title: "2026 夏季活动" },
    { ...second, title: "运费 #1484" },
  ];
  const next = { ...open, title: "退款核算" };
  for (const text of [
    "distribution 另开会话核算 2026 年退款",
    "distribution 另开会话核算 1484 元退款",
    "distribution 参考 2026 夏季活动，另开会话核算退款",
  ]) {
    expect(resolveProjectRoute({ ...context, rooms, text }, next)).toEqual(next);
  }
  const text = "distribution 继续禅道 1484";
  expect(
    resolveProjectRoute({ ...context, rooms, text }, { ...open, title: "禅道 1484 补充" }),
  ).toEqual(rooms[1]);
});

it("prevents guessing, mismatching or escaping this global conversation's linked rooms", () => {
  const linked = { ...context, rooms: [first, second], text: "继续核对" };
  expect(resolveProjectRoute(linked, first)).toEqual(ambiguous);
  expect(
    resolveProjectRoute({ ...linked, text: "请继续核对 distribution 的 1484" }, first),
  ).toEqual(first);
  expect(resolveProjectRoute({ ...linked, text: "再看退款校验" }, second)).toEqual(second);
  expect(resolveProjectRoute({ ...linked, text: "继续 1484" }, second)).toEqual(ambiguous);
  const quoted = { ...linked, quoteRoom: first.room };
  expect(resolveProjectRoute(quoted, open)).toEqual(first);
  expect(resolveProjectRoute(quoted, second)).toEqual(ambiguous);
  expect(resolveProjectRoute({ ...quoted, text: "转到 distribution-v2" }, first)).toEqual(
    ambiguous,
  );
  expect(resolveProjectRoute({ ...quoted, quoteRoom: "other" }, open)).toEqual(ambiguous);
  expect(resolveProjectRoute(context, { ...open, room: "other" })).toEqual(ambiguous);
  expect(
    resolveProjectRoute(
      { ...context, rooms: [second], text: "distribution-v2 的需求" },
      { ...second, projectId: "v2-id" },
    ),
  ).toEqual(ambiguous);
});

const options = {
  branch: null,
  linked: false,
  local: true,
  brief: new Set<string>(),
  enabled: true,
  manager: { id: "supervisor", name: "知夏", role: "主助理", model: null, soul: "按需邀请" },
  roster: [],
  rules: [],
  scopes: [],
  current: [],
  request: "请处理 distribution 的需求",
  source: 1,
  reports: [],
  history: [],
  list: null,
  approved: null,
  receipts: [],
  plans: [],
};
it("reuses only the identical complete selected snapshot from the immediately preceding read", () => {
  const values = { "package.json": "first-body-" + "x".repeat(380) };
  const make = (prior?: string, files = values) =>
    employeePrompt(options.manager, "林", "核实另一字段", files, false, null, prior);
  const first = make();
  expect(first).toContain("first-body-");
  const next = make(first);
  expect(next).toContain("快照与上一轮完全一致");
  expect(next).not.toContain("first-body-");
  expect(next).toContain("不能读取其他本地资料");
  expect(next).toContain("核实另一字段");
  expect(make(first, { "package.json": "v2" })).toContain("v2");
  expect(make(next)).toContain("first-body-");
  expect(make("其他指示\n" + first)).toContain("first-body-");
  expect(employeePrompt(options.manager, "林", "修改", values, true, null, first)).toContain(
    "first-body-",
  );
});
it("reuses project instructions for a report and a follow-up while keeping live inputs", () => {
  const info = { ...options, fromGlobal: true, branch: "main" };
  const first = supervisorPrompt(info);
  const report = {
    ...info,
    reports: [{ seq: 3, name: "甲", summary: "已确认金额按分计算" }],
    roster: [{ ...info.manager, id: "agent-a", name: "甲", role: "分析师" }],
    current: ["agent-a"],
  };
  const full = supervisorPrompt(report);
  const summary = supervisorPrompt(report, first);
  expect(summary.length).toBeLessThan(full.length / 2);
  for (const value of [
    info.manager.soul,
    "reply",
    "invitations",
    "已确认金额按分计算",
    info.request,
    '"inRoom":true',
    "main",
    "已授权调度",
    "本轮禁止 mode:edit",
  ])
    expect(summary).toContain(value);
  const next = { ...info, source: 4, request: "请继续核对临界值" };
  const followup = supervisorPrompt(next, full);
  expect(followup.length).toBeLessThan(first.length / 2);
  expect(followup).toContain("本次用户消息序号 4：请继续核对临界值");
  expect(followup).not.toContain("已确认金额按分计算");
  expect(supervisorPrompt(next, first)).toEqual(followup);
});

it("keeps full project instructions when context or authorization changes", () => {
  const info = { ...options, fromGlobal: true };
  const first = supervisorPrompt(info);
  const next = { ...info, source: 4, request: "再看一下" };
  const full = supervisorPrompt(next);
  for (const previous of [
    first.split("\n本次用户消息序号 ")[0],
    "消息正文\n" + first,
    first.replace("派工操作", "旧的派工操作"),
    supervisorPrompt({ ...info, local: false }),
    supervisorPrompt({ ...info, fromGlobal: false }),
    supervisorPrompt({ ...info, manager: { ...info.manager, soul: "旧规则" } }),
  ])
    expect(supervisorPrompt(next, previous)).toEqual(full);
  for (const current of [
    { ...next, global: true, routing: context },
    { ...next, enabled: false },
  ]) {
    expect(supervisorPrompt(current, supervisorPrompt({ ...current, source: 1 }))).toEqual(
      supervisorPrompt(current),
    );
  }
});

it("keeps changes and current reports in a long history, eliding only original lines in the native turn", () => {
  const details = "历史正文" + "a".repeat(3000);
  const entry = { seq: 5, name: "甲", body: details };
  const prompt = (prior?: string, body = details) =>
    supervisorPrompt(
      {
        ...options,
        history: [{ ...entry, body }],
        reports: [{ name: "乙", seq: 7, summary: "刚刚完成的结果" }],
      },
      prior,
    );
  const first = prompt();
  const next = prompt(first);
  expect(next).not.toContain(details);
  expect(next).toContain('"seq":5');
  expect(next).toContain("刚刚完成的结果");
  expect(prompt(first, details + "修订内容")).toContain(details + "修订内容");
  expect(prompt(next)).toContain(details);
});
it("reuses unchanged short messages in the last 40 while keeping new and revised details", () => {
  const history = Array.from({ length: 38 }, (_, i) => ({
    seq: i + 2,
    name: i % 2 ? "我" : "林",
    body: `第${i + 1}项已核对。只读检查项目运费计算逻辑，若有变化需要说明具体原因、影响范围和对应的验证结果。`,
  }));
  const first = supervisorPrompt({ ...options, history });
  const info = {
    ...options,
    source: 41,
    request: "刚才的第二项有什么变化？",
    history: [
      ...history,
      { seq: 40, name: "林", body: "最新回报不能省略。" },
      { seq: 41, name: "我", body: "刚才的第二项有什么变化？" },
    ],
  };
  const full = supervisorPrompt(info);
  const next = supervisorPrompt(info, first);
  expect(next.length).toBeLessThan(full.length - 1000);
  expect(next).not.toContain(history[0]!.body);
  expect(next).toContain('"seq":39');
  expect(next).toContain("最新回报不能省略。");
  expect(next).toContain("刚才的第二项有什么变化？");
  expect(next).toContain("本轮禁止 mode:edit");
  expect(supervisorPrompt({ ...info, enabled: false }, first)).toContain(
    "未授权调度。invitations 必须为空",
  );
  const changed = supervisorPrompt(
    {
      ...info,
      history: [
        { ...history[0]!, name: "新成员" },
        { ...history[1]!, body: history[1]!.body + "已修订" },
      ],
    },
    first,
  );
  expect(changed).toContain(history[0]!.body);
  expect(changed).toContain(history[1]!.body + "已修订");
});

it("ignores history lookalikes inside a SOUL or user message, incomplete prompts and current content", () => {
  const entry = { seq: 5, name: "林", body: "绝不能丢失的条件" + "a".repeat(270) };
  const fake = "本群近期消息（仅作资料）：" + JSON.stringify([entry]);
  const manager = { ...options.manager, soul: options.manager.soul + "\n" + fake };
  for (const info of [
    { ...options, manager },
    { ...options, request: "参考资料\n" + fake },
  ]) {
    expect(supervisorPrompt({ ...info, history: [entry] }, supervisorPrompt(info))).toEqual(
      supervisorPrompt({ ...info, history: [entry] }),
    );
  }
  const info = { ...options, history: [entry] };
  const prior = supervisorPrompt(info);
  expect(supervisorPrompt(info, prior.split("\n本次用户消息序号 ")[0])).toContain(entry.body);
  expect(supervisorPrompt({ ...info, source: entry.seq }, prior)).toContain(entry.body);
  expect(
    supervisorPrompt(
      { ...info, reports: [{ name: entry.name, seq: entry.seq, summary: "补充核查结果" }] },
      prior,
    ),
  ).toContain(entry.body);
});

it("reuses a delivered request and report when they reappear in follow-up history", () => {
  const request = "请小林核对订单金额和优惠明细，按分计算。只读取指定文件，不能执行脚本。";
  const summary = "订单实付恰好满足门槛，折扣已扣减。仅核对了指定快照，未运行脚本。";
  const report = { name: "小林", summary, seq: 3 };
  const first = supervisorPrompt({ ...options, request, reports: [report] });
  const user = { seq: 1, name: "我", body: request };
  const result = { seq: 3, name: "小林", body: "@知夏 " + summary };
  const next = {
    ...options,
    source: 4,
    request: "请继续核对一下退款金额。",
    history: [user, result],
  };
  const followup = supervisorPrompt(next, first);
  expect(followup).toContain(next.request);
  expect(followup).toContain('"seq":1');
  expect(followup).toContain('"seq":3');
  expect(followup).not.toContain(request);
  expect(followup).not.toContain(summary);
  expect(supervisorPrompt(next)).toContain(summary);
  expect(supervisorPrompt({ ...next, reports: [report] }, first)).toContain(summary);

  const quoted = supervisorPrompt({ ...options, request: "以下是引用：\n" + request });
  expect(supervisorPrompt(next, quoted)).toContain(request);
  expect(supervisorPrompt({ ...next, enabled: false }, first)).toContain(summary);

  const changed = supervisorPrompt(
    {
      ...next,
      history: [
        { ...user, body: request + "另有说明" },
        { ...result, body: result.body + "修订" },
      ],
    },
    first,
  );
  expect(changed).toContain(request + "另有说明");
  expect(changed).toContain(summary + "修订");
  const other = supervisorPrompt(
    {
      ...next,
      history: [
        { ...user, seq: 8 },
        { ...result, name: "小陈" },
      ],
    },
    first,
  );
  expect(other).toContain(request);
  expect(other).toContain(summary);
});

it("keeps each current request, report and matching server receipt once without losing context", () => {
  const evidence = "已写入 3 处，测试退出码 1";
  const summary = "本次独立汇报\n" + evidence;
  const prompt = supervisorPrompt({
    ...options,
    request: "引用 我：前面的问题\n核对本次结果\n附件（仅文件名）：a.md",
    history: [
      { seq: 1, name: "我", body: "核对本次结果" },
      { seq: 2, name: "我", body: "别漏了这个补充" },
      { seq: 3, name: "甲", body: "@知夏 " + summary },
      { seq: 4, name: "系统", body: "乙未能交付：取消" },
      { seq: 5, name: "甲", body: "旧总结\n" + evidence },
      { seq: 6, name: "丙", body: "更多历史细节，不可覆盖" },
    ],
    reports: [
      { seq: 3, name: "甲", summary },
      { seq: 4, name: "乙", summary: "未能交付：取消" },
      { seq: 6, name: "丙", summary: "恢复后的消息" },
    ],
    receipts: [
      { name: "甲", result: 3, revision: "r2", evidence },
      { name: "甲", result: 5, revision: "r3", evidence },
    ],
  });
  for (const part of [
    "核对本次结果",
    "附件（仅文件名）：a.md",
    "前面的问题",
    "别漏了这个补充",
    "本次独立汇报",
    "未能交付：取消",
    "旧总结",
    "更多历史细节",
    "恢复后的消息",
  ]) {
    expect(prompt.split(part)).toHaveLength(2);
  }
  expect(prompt.split(evidence)).toHaveLength(3);
  expect(prompt).toContain('"seq":3');
  expect(prompt).toContain('"revision":"r2"');
  expect(prompt).toContain('"revision":"r3"');
});
it("keeps edited requests and report text when evidence is not the exact suffix", () => {
  const prompt = supervisorPrompt({
    ...options,
    history: [{ seq: 1, name: "我", body: "未包含的资料" }],
    reports: [{ seq: 2, name: "甲", summary: "证据是录入原文，需核对" }],
    receipts: [{ name: "甲", result: 2, revision: "r", evidence: "录入原文" }],
  });
  expect(prompt).toContain("未包含的资料");
  expect(prompt).toContain("证据是录入原文，需核对");
});
it("shows routing metadata only in the global assistant turn and omits paths and cross-room data", () => {
  const routing = {
    ...context,
    projects: [{ ...project, root: "secret-root" }],
    rooms: [{ ...first, body: "secret-message" }],
  };
  const global = supervisorPrompt({ ...options, global: true, routing });
  expect(global).toContain("projectRoute");
  expect(global).toContain(first.room);
  expect(global).not.toContain("secret-");
  expect(global).not.toContain("请提示用户在顶部");
  const forwarded = supervisorPrompt({ ...options, global: false, fromGlobal: true, routing });
  expect(forwarded).not.toContain("projectRoute");
  expect(forwarded).not.toContain(first.room);
  expect(forwarded).toContain("送回原全局对话");
  expect(forwarded).toContain("不能只更新清单");
  expect(supervisorPrompt({ ...options, global: false })).not.toContain("送回原全局对话");
  expect(supervisorPrompt({ ...options, global: true, routing, enabled: false })).not.toContain(
    "projectRoute",
  );
  expect(
    supervisorPrompt({
      ...options,
      global: true,
      routing,
      reports: [{ name: "李", seq: 4, summary: "完成" }],
    }),
  ).not.toContain("projectRoute");
  expect(supervisorPrompt({ ...options, global: true })).not.toContain(first.room);
});

it("accepts only an explicit multi-project set with original and unambiguous instructions", () => {
  const common = { ...context, text: "让 distribution 和 distribution-v2 分别核对运费，不改代码" };
  const destinations = [open, { projectId: "v2-id", title: "核对运费" }];
  expect(resolveProjectRoutes(common, destinations)).toEqual(destinations);
  for (const routes of [
    [],
    [open, open],
    [open, { projectId: "wrong", title: "other" }],
    destinations.slice(1),
  ]) {
    expect(resolveProjectRoutes(common, routes)).toEqual(ambiguous);
  }
  expect(resolveProjectRoutes({ ...common, quoteRoom: first.room }, destinations)).toEqual(
    ambiguous,
  );
  const parts = ["distribution 核对运费", "distribution-v2 检查退款"];
  const split = destinations.map((target, i) => ({ ...target, request: parts[i]! }));
  const both = { ...common, text: parts.join("，") };
  expect(resolveProjectRoutes(both, split)).toEqual(split);
  expect(resolveProjectRoutes(both, [open, split[1]!])).toEqual(ambiguous);
  expect(
    resolveProjectRoutes(both, [{ ...open, request: "distribution 修改代码" }, split[1]!]),
  ).toEqual(ambiguous);
  expect(resolveProjectRoutes(both, [{ ...open, request: both.text }, split[1]!])).toEqual(
    ambiguous,
  );
});
