import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

function element(props = {}) {
  return new Proxy(props, { get(target, key, el) {
    if (key in target) return target[key];
    return value => { target[key] = value; return el; };
  } });
}

globalThis.linksTestElement = element;
function stroke(width) {
  const points = [];
  const path = {
    move_to(...point) { points.push(point); return path; },
    line_to(...point) { points.push(point); return path; },
    build() { return { width, points }; },
  };
  return path;
}
globalThis.linksTestStroke = stroke;
registerHooks({ resolve(name, context, next) {
  if (name !== "gpui-kit") return next(name, context);
  const div = "export const div = globalThis.linksTestElement;";
  const builder = "export const PathBuilder = { stroke: globalThis.linksTestStroke };";
  const source = context.parentURL.endsWith("?preview") ? div : div + builder;
  return { url: `data:text/javascript,${encodeURIComponent(source)}`, shortCircuit: true };
} });
globalThis.window = { paint_path: (path, color) => element({ path, color }) };

const { Links } = await import("../../mods/gitui/legion/links.js");
const { Links: PreviewLinks } = await import("../../mods/gitui/legion/links.js?preview");
const root = {};
const a = { parent: root, task: { id: "a" }, wire: [[0, 0], [0, 8], [12, 8]] };
const b = { parent: root, task: { id: "b" }, wire: [[0, 0], [0, 12], [24, 12]] };
const c = { parent: root, task: { id: "c" }, wire: [] };
const d = { parent: root, task: { id: "d" } };
const model = { session: "s1", master: { address: "t1" }, signals: [[1, 0, 1]] };
const graph = { boxes: [a, b, c, d], byNumber: new Map([[0, root], [1, a], [2, b], [3, c], [4, d]]) };

test("links use the real new signal's color and direction without queuing extra frames on redraw", ({ mock }) => {
  let now = 0, notified = 0;
  mock.method(Date, "now", () => now);
  const frames = new Set();
  const cx = { notify: () => notified++, timer: { after(ms, cb) {
    assert.equal(ms, 32);
    const frame = { fire() { frames.delete(frame); cb(cx); }, cancel() { frames.delete(frame); } };
    frames.add(frame);
    return frame;
  } } };
  const links = new Links();
  const draw = (t, snapshot = model, layout = graph) => links.render(t, cx, snapshot, layout);
  assert.deepEqual(draw({}).map(el => el.color), ["#AAA9DC", "#AAA9DC"]);
  assert.equal(frames.size, 0);
  const update = { ...model, signals: [...model.signals, [2, 1, 0], [3, 0, 1], [4, 1, 2]] };
  const active = draw({ is_dark: true }, update);
  assert.deepEqual(active.filter(el => el.path?.width === 2).map(el => [el.color, el.path.points[0]]), [
    ["#08B799", a.wire.at(-1)], ["#7056FF", a.wire[0]], ["#E59A32", a.wire.at(-1)],
  ]);
  assert.deepEqual(active.slice(0, 2).map(el => el.color), ["#626396", "#626396"]);
  const [frame] = frames;
  now = 550;
  const redrawn = draw({}, update, { ...graph });
  assert.equal(redrawn.length, active.length);
  assert.notEqual(redrawn[4].left, active[4].left);
  assert.deepEqual([...frames], [frame]);
  frame.fire();
  assert.equal(notified, 1);
  assert.equal(frames.size, 0);
  assert.equal(draw({}, update).length, active.length);
  assert.equal(frames.size, 1);
  assert.equal(draw({}, { ...update, session: "s2" }).length, 2);
  assert.equal(frames.size, 0);
  assert.equal(draw({}, { ...update, session: "s2" }).length, 2);
});

test("links skip wireless and missing endpoints, and tolerate previews without path or timer support", () => {
  const links = new Links();
  assert.equal(links.render({}, null, model, graph).length, 2);
  const signals = [...model.signals, [2, 0, 3], [3, 1, 4], [4, 0, 5]];
  assert.equal(links.render({}, null, { ...model, signals }, graph).length, 2);
  assert.equal(links.render({}, null, { ...model, signals: [...signals, [5, 0, 1]] }, graph).length, 7);
  assert.deepEqual(new PreviewLinks().render({}, null, model, graph), []);
});
