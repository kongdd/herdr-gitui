import { currentManager } from "../agents/pi-children.js";
import { isLeader } from "./roster.js";

const LEADER = 80, MEMBER = 56, GAP = 4, STEP = 12;
const ROW = 54, PORT = 14;

// Every row has a left reporting line and a separate right bus for its own members.
export function matrixLayout(owner, teams, viewportWidth) {
  const width = Math.max(viewportWidth, STEP + LEADER + PORT + MEMBER);
  const root = { x: 0, y: 0, h: 0 };
  const boxes = [], bands = [], byNumber = new Map([[0, root]]);
  let height = 0;
  function add(box) {
    boxes.push(box);
    if (box.task && box.task.owner === owner && !box.task.historical && Number.isSafeInteger(box.task.n)) byNumber.set(box.task.n, box);
  }

  function row(leader, parent, members, label) {
    // At extreme depths share the last rail rather than pushing seats off screen.
    const limit = Math.max(STEP, width - LEADER - PORT - MEMBER - GAP);
    const x = Math.min((parent?.x ?? 0) + STEP, limit);
    const y = height + GAP;
    const head = { node: leader, task: leader?.task, label, parent, x, y, w: LEADER, h: ROW };
    if (parent) {
      const start = x - parent.x >= STEP ? [parent.x + STEP / 2, parent.y + parent.h]
        : [parent.x - STEP / 2, parent.y + ROW / 2];
      head.wire = [start, [start[0], y + ROW / 2], [x, y + ROW / 2]];
    }
    add(head);

    const left = x + LEADER + PORT;
    const columns = Math.max(1, Math.floor((width - left) / (MEMBER + GAP)));
    const rows = Math.max(1, Math.ceil(members.length / columns));
    height = y + rows * ROW + GAP;
    bands.push({ x: x - 3, y: y - 2, h: rows * ROW + 4 });
    members.forEach((node, i) => {
      const cx = left + (i % columns) * (MEMBER + GAP);
      const cy = y + Math.floor(i / columns) * ROW + PORT;
      const edge = x + LEADER, trunk = edge + PORT / 2, mid = y + ROW / 2;
      const end = cx + MEMBER / 2;
      // Unattached members have no known manager: do not draw a fictitious link.
      const wire = leader || parent ? [[edge, mid], [trunk, mid], [trunk, cy - PORT / 2],
        [end, cy - PORT / 2], [end, cy]] : [];
      add({ node, task: node.task, parent: head, x: cx, y: cy, w: MEMBER, h: ROW - PORT, wire });
    });
    return head;
  }

  function visit(node, parent) {
    const head = row(node, parent, node.children.filter(child => !isLeader(child)));
    for (const child of node.children) if (isLeader(child)) visit(child, head);
  }
  const direct = [], detached = [], available = [];
  for (const node of teams) {
    if (node.task.memberState === "available" && !isLeader(node)) { available.push(node); continue; }
    const parent = node.task.memberInfoInvalid || currentManager(node.task) ? null : root;
    if (isLeader(node)) visit(node, parent);
    else (parent ? direct : detached).push(node);
  }
  if (direct.length) row(null, root, direct, "司令直属");
  if (detached.length) row(null, null, detached, "上级未显示");
  if (available.length) row(null, null, available, "共享池");
  return { root, boxes, bands, byNumber, width, height };
}
