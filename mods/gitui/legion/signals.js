const SIGNAL_LIMIT = 24;
const DETAIL_LIMIT = 5;
const endpoint = n => Number.isSafeInteger(n) && n >= 0;

// Pi publishes a bounded stream of [sequence, sender, receiver]; 0 is Master.
export function signalRows(signals) {
  const rows = [];
  if (!Array.isArray(signals)) return rows;
  let sequence = 0;
  for (const row of signals.slice(-SIGNAL_LIMIT)) {
    if (!Array.isArray(row) || row.length !== 3) continue;
    const [seq, from, to] = row;
    if (!Number.isSafeInteger(seq) || seq <= sequence || !endpoint(from) || !endpoint(to) || from === to) continue;
    sequence = seq;
    rows.push(row);
  }
  return rows;
}

// Describe organizational direction, not message contents or delivery status.
export function signalDirection(from, to) {
  if (!from || (to?.parentId && to.parentId === from.id)) return "下达";
  if (!to || (from.parentId && from.parentId === to.id)) return "汇报";
  return "联络";
}

const text = value => typeof value === "string" ? value.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim() : "";
const number = task => task ? `#${task.n}` : "司令";
const identity = task => [text(task.member) || text(task.agent), number(task)].filter(Boolean).join(" ");

// Tasks are the visible roster before interactive folding, from the current snapshot.
export function signalSummary(master, tasks, signals) {
  const rows = signalRows(signals);
  if (!master?.address || !rows.length) return { caption: "", detail: "" };
  const byNumber = new Map(), byId = new Map();
  for (const task of tasks) {
    if (task?.owner !== master.address || !endpoint(task.n) || task.n === 0) continue;
    byNumber.set(task.n, task);
    if (task.id) byId.set(task.id, task);
  }
  const masterName = text(master.title) || text(master.pane_name) || text(master.tab_name) || text(master.address);
  function describe(task) {
    if (!task) return masterName ? `司令（${masterName}）` : "司令";
    let group = task;
    const seen = new Set([task]);
    for (let parent = byId.get(group.parentId); parent; parent = byId.get(group.parentId)) {
      if (seen.has(parent)) return identity(task);
      seen.add(parent);
      group = parent;
    }
    return group === task ? identity(task) : `${identity(group)} / ${identity(task)}`;
  }
  let caption = "";
  const detail = [];
  for (let i = rows.length - 1; i >= 0 && detail.length < DETAIL_LIMIT; i--) {
    const [, from, to] = rows[i];
    const a = byNumber.get(from), b = byNumber.get(to);
    if ((from && !a) || (to && !b)) continue;
    const direction = signalDirection(a, b);
    caption ||= `最近${direction}  ${number(a)} → ${number(b)}`;
    detail.push(`${direction}  ${describe(a)} → ${describe(b)}`);
  }
  return { caption, detail: detail.join("\n") };
}
