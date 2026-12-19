import { signalRows } from "./signals.js";

function lineage(node) {
  const nodes = new Set();
  for (; node; node = node.parent) {
    if (nodes.has(node)) return [];
    nodes.add(node);
  }
  return [...nodes];
}

function hasWire({ wire }) {
  if (!Array.isArray(wire) || wire.length < 2) return false;
  for (const point of wire) {
    if (!Array.isArray(point) || point.length !== 2 || !Number.isFinite(point[0]) || !Number.isFinite(point[1])) return false;
  }
  return true;
}
const samePoint = (a, b) => a[0] === b[0] && a[1] === b[1];
const reversed = wire => [...wire].reverse();

function join(a, b) {
  let fork = a[0];
  const [ax, ay] = fork, [bx, by] = b[0];
  if (!samePoint(fork, b[0])) {
    // Different ports meet inside the parent card. Use the same corner in either direction.
    const bridge = ax === bx || ay === by ? [] : [ax < bx ? [ax, by] : [bx, ay]];
    return [...reversed(a), ...bridge, ...b];
  }

  // Follow the shared trunk to its fork, even when one wire ends its segment sooner.
  let i = 1, j = 1;
  while (true) {
    while (a[i] && samePoint(fork, a[i])) i++;
    while (b[j] && samePoint(fork, b[j])) j++;
    if (!a[i] || !b[j]) break;
    const axis = a[i][0] === fork[0] && b[j][0] === fork[0] ? 1
      : a[i][1] === fork[1] && b[j][1] === fork[1] ? 0 : -1;
    if (axis < 0) break;
    const da = a[i][axis] - fork[axis], db = b[j][axis] - fork[axis];
    if (Math.sign(da) !== Math.sign(db)) break;
    fork = Math.abs(da) <= Math.abs(db) ? a[i] : b[j];
  }
  return [...reversed(a.slice(i)), fork, ...b.slice(j)];
}

// Use the visible branches, not a straight chord through unrelated seats.
export function route(from, to) {
  if (from === to) return [];
  const up = lineage(from), down = lineage(to);
  if (!up.length || up.at(-1) !== down.at(-1)) return [];
  while (up.length && up.at(-1) === down.at(-1)) {
    up.pop();
    down.pop();
  }
  if (!up.every(hasWire) || !down.every(hasWire)) return [];
  const branch = up.length && down.length ? join(up.pop().wire, down.pop().wire) : [];
  return up.flatMap(node => reversed(node.wire)).concat(branch, down.reverse().flatMap(node => node.wire));
}

export function position(path, progress) {
  const lengths = path.slice(1).map(([x, y], i) => Math.hypot(x - path[i][0], y - path[i][1]));
  let at = progress * lengths.reduce((sum, n) => sum + n, 0);
  for (let i = 0; i < lengths.length; i++) {
    if (at < lengths[i]) return path[i].map((v, k) => v + (path[i + 1][k] - v) * at / lengths[i]);
    at -= lengths[i];
  }
  return path.at(-1);
}

const PASS_MS = 1100;
const MASTER_PASSES = 3;

function passes(event) {
  return event.from === 0 || event.to === 0 ? MASTER_PASSES : 1;
}

export function trafficProgress(event, now) {
  return ((now - event.start) % PASS_MS) / PASS_MS;
}

// Baseline on open/session switch: a retained label is not a burst of new traffic.
export class Traffic {
  active = [];
  sequence = 0;

  update(owner, snapshot, now) {
    const session = `${owner}:${snapshot?.session ?? ""}`;
    const reset = this.session !== session;
    if (reset) {
      this.session = session;
      this.sequence = 0;
      this.active = [];
    }
    for (const [seq, from, to] of signalRows(snapshot?.signals)) {
      if (seq <= this.sequence) continue;
      this.sequence = seq;
      if (!reset) this.active.push({ from, to, start: now });
    }
    this.active = this.active.filter(event => now - event.start < PASS_MS * passes(event)).slice(-24);
    return this.active;
  }
}
