import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

function element(path) {
  const node = { path, kids: [], calls: {} };
  const proxy = new Proxy(node, { get(target, key) {
    if (key in target) return target[key];
    return (...args) => {
      if (key === "child") target.kids.push(args[0]);
      else if (key === "when") { if (args[0]) args[1](proxy); }
      else target.calls[key] = args;
      return proxy;
    };
  } });
  return proxy;
}

globalThis.legionBlockedElement = element;
const mocks = {
  "gpui-kit": "export const div = globalThis.legionBlockedElement, svg = div;",
  "gpui-base": "export const h_flex = globalThis.legionBlockedElement, v_flex = h_flex;",
  herdr: "export const openOverlay = () => {};",
};
registerHooks({ resolve(name, context, next) {
  if (!Object.hasOwn(mocks, name)) return next(name, context);
  return { url: `data:text/javascript,${encodeURIComponent(mocks[name])}`, shortCircuit: true };
} });
const { chart } = await import("../../mods/gitui/legion/command/graph.js");
const { seat } = await import("../../mods/gitui/legion/command/seats.js");
const { workerStatus } = await import("../../mods/gitui/shared/worker-status.js");

const theme = { blocked: "red", working: "green", background: "white", muted: "gray" };
const member = (n, status, extra = {}, children = []) => ({
  key: String(n), children, task: { n, member: "同名成员", agent: "worker", status, ...extra },
});
const actions = {
  status: task => workerStatus(task.liveStatus ?? task.status, { dead: task.dead }),
  openMember: () => {},
  menuMember: () => () => {},
};
const progressOf = card => card.kids.find(node => node.calls?.id?.[0] === "fold-1");

test("folded and open leader seats show only direct warning states at a 280px panel width", () => {
  const leader = member(1, "running", { owner: "t", agent: "leader" }, [
    member(2, "running", { terminal: "native", liveStatus: "blocked" }), member(3, "failed"),
    member(4, "partial"), member(5, "running", { dead: true }),
    member(6, "failed", { terminal: "paused", liveStatus: "paused" }), member(7, "aborted"),
    member(8, "cancelled"), member(9, "done"), member(10, "running", {}, [member(11, "error")]),
  ]);
  leader.hiddenDone = 2;
  for (const folded of [true, false]) {
    const width = 280 - 2 * 12;
    const graph = chart("t", [leader], width, new Set(folded ? [leader.key] : []));
    assert.equal(graph.width, width);
    assert.equal(graph.boxes.length, folded ? 1 : 11);
    const card = seat(theme, graph.boxes[0], folded, () => {}, actions);
    assert.deepEqual(card.calls.h, [38]);
    assert.equal(card.kids[0].kids[0].path, "mods/workspace-chrome/spinner.svg");
    const progress = progressOf(card);
    const [ratio, warning, arrow] = progress.kids;
    assert.equal(ratio, "✓ 3/11");
    assert.deepEqual(warning.kids, ["! 4"]);
    assert.deepEqual(warning.calls.text_color, [theme.blocked]);
    assert.ok(arrow.path.endsWith(folded ? "chevron-right.svg" : "chevron-down.svg"));
    assert.equal(progress.calls.tooltip[0], [
      `直属成员已完成 3/11 · ${folded ? "展开" : "收起"}本组 · 受阻/失败 4`,
      "#2 同名成员 · 受阻", "#3 同名成员 · 失败", "#4 同名成员 · 部分完成", "#5 同名成员 · 长时间无活动",
    ].join("\n"));
  }
});

test("a group without warnings keeps its original fold control and tooltip", () => {
  const leader = member(1, "running", { agent: "leader" }, [member(2, "paused"), member(3, "cancelled"), member(4, "done")]);
  const { boxes: [box] } = chart("t", [leader], 256, new Set([leader.key]));
  const progress = progressOf(seat(theme, box, true, () => {}, actions));
  assert.equal(progress.kids.length, 2);
  assert.equal(progress.kids[0], "✓ 1/3");
  assert.equal(progress.kids[1].path, "mods/workspace-chrome/chevron-right.svg");
  assert.equal(progress.calls.tooltip[0], "直属成员已完成 1/3 · 展开本组");
});
