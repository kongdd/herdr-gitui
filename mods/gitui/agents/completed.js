import { currentManager, memberRows } from "./pi-children.js";

// Count current seats, not the task records that make up a reused seat.
export function completedView(tasks, expanded = false) {
  const rows = memberRows(tasks);
  const groups = new Map();
  for (const row of rows) {
    if (!row.owner) continue;
    const key = JSON.stringify([row.owner, row.session]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  const hidden = new Set();
  let count = 0;
  for (const group of groups.values()) {
    const byId = new Map(group.map(row => [row.id, row]));
    for (const row of group) for (const task of row.assignments ?? [])
      if (!byId.has(task.id)) byId.set(task.id, row);
    const keep = new Set();
    const ancestors = row => {
      const chain = [], seen = new Set();
      while (row && !seen.has(row.id)) {
        seen.add(row.id);
        chain.push(row);
        row = byId.get(currentManager(row));
      }
      return chain;
    };
    for (const row of group) {
      if (row.status !== "completed" || row.memberState === "standby") for (const parent of ancestors(row)) keep.add(parent.id);
    }
    let budget = 3;
    for (const row of [...group].sort((a, b) => b.n - a.n)) {
      if (row.status !== "completed" || keep.has(row.id)) continue;
      const needed = ancestors(row).filter(parent => !keep.has(parent.id));
      if (needed.length > budget) continue;
      for (const parent of needed) keep.add(parent.id);
      budget -= needed.length;
    }
    for (const row of group) {
      if (row.status !== "completed" || keep.has(row.id)) continue;
      count++;
      for (const n of row.memberHistory ?? [row.n]) hidden.add(JSON.stringify([row.owner, row.session, n]));
    }
  }
  return { count, tasks: expanded === true ? tasks : tasks.filter(task => !hidden.has(JSON.stringify([task.owner, task.session, task.n]))) };
}
