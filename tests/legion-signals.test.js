import assert from "node:assert/strict";
import { test } from "node:test";
import { signalRows, signalSummary } from "../mods/gitui/legion/signals.js";

const master = { address: "t1", title: "水文项目" };
const task = (n, member, parentId, extra) => ({ owner: master.address, id: `id${n}`, n, member, parentId, ...extra });
const tasks = [
  task(1, "降水"), task(2, "径流"), task(3, "甲", "id1", { status: "completed" }),
  task(4, "甲", "id2"), task(5, "乙", "id1"),
];

test("keeps the short caption and names both parties and their teams, newest first", () => {
  const signals = [[1, 0, 2], [2, 2, 4], [3, 1, 3], [4, 3, 1]];
  assert.deepEqual(signalSummary(master, tasks, signals), {
    caption: "最近汇报  #3 → #1",
    detail: [
      "汇报  降水 #1 / 甲 #3 → 降水 #1",
      "下达  降水 #1 → 降水 #1 / 甲 #3",
      "下达  径流 #2 → 径流 #2 / 甲 #4",
      "下达  司令（水文项目） → 径流 #2",
    ].join("\n"),
  });
  assert.equal(signalSummary(master, tasks, signals.slice(0, 1)).caption, "最近下达  司令 → #2");
  assert.equal(signalSummary(master, tasks, signals.slice(0, 3)).caption, "最近下达  #1 → #3");
});

test("shows lateral signals by direction without inventing a message type", () => {
  assert.deepEqual(signalSummary(master, tasks, [[1, 5, 3]]), {
    caption: "最近联络  #5 → #3",
    detail: "联络  降水 #1 / 乙 #5 → 降水 #1 / 甲 #3",
  });
});

test("ignores hidden or absent endpoints and never joins numbers or managers across owners", () => {
  const rows = [tasks[2], task(1, "外部组长", undefined, { owner: "t2" }), task(4, "外部成员", "id1", { owner: "t2" })];
  assert.deepEqual(signalSummary(master, rows, [[1, 3, 0], [2, 0, 4], [3, 3, 1], [4, 0, 9]]), {
    caption: "最近汇报  #3 → 司令",
    detail: "汇报  甲 #3 → 司令（水文项目）",
  });
  assert.deepEqual(signalSummary(master, rows, [[1, 0, 4]]), { caption: "", detail: "" });
  assert.deepEqual(signalSummary(master, tasks), { caption: "", detail: "" });
});

test("validates the publisher tuples and bounds the retained and displayed history", () => {
  const rows = [null, [0, 0, 1], [1, 0, 1], [1, 1, 0], [2, 1, 1], [2, -1, 1],
    [2, 1, "0"], [2, 1, Number.MAX_SAFE_INTEGER + 1], [2, 1], [2, 1, 0, 1], [, 0, 1], [2, 1, 0]];
  assert.deepEqual(signalRows(rows), [[1, 0, 1], [2, 1, 0]]);
  const signals = Array.from({ length: 27 }, (_, i) => [i + 1, 0, 1]);
  assert.equal(signalRows(signals).length, 24);
  assert.equal(signalRows(signals)[0][0], 4);
  assert.equal(signalSummary(master, tasks, signals).detail.split("\n").length, 5);
});
