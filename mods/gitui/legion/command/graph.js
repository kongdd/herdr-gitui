import { headcount, isLeader } from "../roster.js";
import { currentManager } from "../../agents/pi-children.js";

export const stem = 8;

// Managers occupy a lane. Leaf members fan out below their manager, wrapping on narrow panels.
export function chart(owner, teams, width, folded) {
  const root = { x: 0, y: 0, w: width, h: 62 };
  const leaders = teams.filter(isLeader);
  const direct = teams.filter(node => !isLeader(node));
  const boxes = [], byNumber = new Map([[0, root]]);
  let height = root.h;
  function place(parent, members) {
    const x = parent.x + 2 * stem;
    const room = Math.max(180, width - x);
    const columns = Math.max(1, Math.min(6, Math.floor((room + 4) / 57)));
    for (let i = 0; i < members.length;) {
      const compact = !isLeader(members[i]) && (parent !== root || direct.length > 1);
      let count = 1;
      while (compact && count < columns && i + count < members.length && !isLeader(members[i + count])) count++;
      const w = compact ? Math.min(116, (room + 4) / count - 4) : room;
      const h = compact ? 44 : 38;
      const y = height + (compact ? 12 : 9);
      height = y + h;
      for (let j = 0; j < count; j++) {
        const node = members[i++];
        const left = x + (w + 4) * j;
        const start = [parent.x + stem, parent.y + parent.h];
        const end = compact ? [left + w / 2, y] : [left, y + h / 2];
        const elbow = compact ? y - 6 : end[1];
        const wire = [start, [start[0], elbow], [end[0], elbow]];
        if (compact) wire.push(end);
        const detached = parent === root && (node.task.memberInfoInvalid || node.task.memberState === "available" || currentManager(node.task));
        const box = { ...node, parent, x: left, y, w, h, wire: detached ? [] : wire, compact };
        boxes.push(box);
        if (node.task.owner === owner && !node.task.historical && Number.isSafeInteger(node.task.n)) byNumber.set(node.task.n, box);
        if (node.children.length && !folded.has(node.key)) {
          place(box, node.children);
          box.bottom = height;
        }
      }
    }
  }
  place(root, leaders);
  let directLabel;
  if (leaders.length && direct.length) {
    directLabel = { y: height + 6, count: direct.length,
      detached: direct.some(node => node.task.memberInfoInvalid || node.task.memberState === "available" || currentManager(node.task)) };
    height += 22;
  }
  place(root, direct);
  const extent = Math.max(width, ...boxes.map(b => b.x + b.w));
  return { root, leaders, directLabel, count: headcount(teams), boxes, byNumber, height, width: extent };
}
