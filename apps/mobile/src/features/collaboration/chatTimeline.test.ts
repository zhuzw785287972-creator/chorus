import { expect, it } from "vite-plus/test";
import { chatTimeline } from "./chatTimeline";

const entry = (seq: number, body: string, author = "system") => ({
  seq,
  author,
  body,
  name: author === "system" ? "系统" : "我的助理",
  files: [],
  quote: null,
  at: "2026-12-28T00:00:00.000Z",
});
const one = entry(1, "我的助理 邀请 方案设计师 加入群聊");
const two = entry(2, "我的助理 邀请 Java 后端 加入群聊");
const dispatch = entry(3, "@方案设计师 核实。\n@Java 后端 核实。", "lead");
const jobs = new Map([[3, [{ name: "Java 后端" }, { name: "方案设计师" }]]]);

it("combines only adjacent notices for the same assignment, preserving message identity and display order", () => {
  const raw = [one, two, dispatch];
  expect(chatTimeline(raw, "lead", jobs)).toEqual([
    { ...one, body: "我的助理 邀请 方案设计师、Java 后端 加入群聊" },
    dispatch,
  ]);
  expect(raw[0]?.body).toBe("我的助理 邀请 方案设计师 加入群聊");
  expect(raw).toHaveLength(3);
});

it("keeps unrelated events, messages, and incomplete assignments separate", () => {
  for (const raw of [
    [one, two],
    [one, entry(4, "其他通知"), two, dispatch],
    [one, { ...two, author: "user" }, dispatch],
    [one, { ...two, quote: 1 }, dispatch],
    [one, entry(2, "我的助理 邀请 其他人 加入群聊"), dispatch],
  ]) {
    expect(chatTimeline(raw, "lead", jobs)).toEqual(raw);
  }
  expect(chatTimeline([one, two, dispatch], "lead", new Map())).toEqual([one, two, dispatch]);
  expect(chatTimeline([one, { ...two, canceled: true }, two, dispatch], "lead", jobs)).toEqual([
    one,
    two,
    dispatch,
  ]);
  expect(chatTimeline([{ ...one, canceled: true }, two, dispatch], "lead", jobs)).toEqual([
    two,
    dispatch,
  ]);
});
