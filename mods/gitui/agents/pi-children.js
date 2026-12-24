const prefixOf = address => address.slice(0, address.lastIndexOf("/") + 1);
const active = new Set(["pending", "running"]);
const validKey = value => typeof value === "string" && /^[a-zA-Z0-9_-]{1,100}$/.test(value);
export const avatars = new Set(["chair", "rain", "soil", "river", "dam", "researcher", "analyst", "reviewer"]);
const discussionSeat = child => validKey(child.room) && Number.isSafeInteger(child.seat) && child.seat >= 0 && avatars.has(child.avatar)
  ? { room: child.room, seat: child.seat, avatar: child.avatar } : {};

// Treat the membership tuple as a single assertion; incomplete or contradictory
// snapshots must never imply an affiliation or permission.
export function memberInfo(child) {
  if (!validKey(child?.memberId) || !Object.hasOwn(child, "managerId") ||
      !(child.managerId === null || validKey(child.managerId))) return {};
  const { memberState, standbyReason, assignable } = child;
  if (memberState === "busy" && (assignable !== false || standbyReason !== undefined)) return {};
  if (memberState === "standby" && (typeof assignable !== "boolean" || child.managerId === null || (standbyReason !== undefined && standbyReason !== "assigned"))) return {};
  if (memberState === "available" && (child.managerId !== null || assignable !== true ||
      (standbyReason !== undefined && !["released", "team-ended"].includes(standbyReason)))) return {};
  if (memberState === "archived" && (child.managerId !== null || assignable !== false || standbyReason !== undefined)) return {};
  if (!["busy", "standby", "available", "archived"].includes(memberState)) return {};
  return { managerId: child.managerId, memberState, assignable, ...(standbyReason === undefined ? {} : { standbyReason }) };
}

export function membershipLabel(task) {
  if (task.memberInfoInvalid) return "成员状态未知";
  if (!task.memberState) return "";
  if (task.memberState === "archived") return "已归档 · 不可调配";
  const manager = task.memberState === "available" ? "共享池" : task.managerId ? `负责人 ${task.managerId}` : "司令";
  const state = { busy: "执行占用", standby: "本队待命", available: "共享待命" }[task.memberState];
  const reason = { assigned: "留队", released: "已释放", "team-ended": "团队结束" }[task.standbyReason];
  return `${manager} · ${state}${reason ? `（${reason}）` : ""} · ${task.assignable ? "可调配" : "不可调配"}`;
}

export function seatStatus(task, status) {
  if (task.memberState === "archived") return { label: "已归档", color: "dim", icon: "clock" };
  if (!task.seatOnly) return status(task);
  return task.memberState === "busy"
    ? { label: "执行占用", color: "working", icon: "spinner", spin: true }
    : { label: task.memberState === "standby" ? "本队待命" : "共享待命", color: "dim", icon: "clock" };
}

export const currentManager = task => task.memberInfoInvalid ? undefined : task.memberState ? task.managerId : task.parentId;

export function sdkState(status) {
  if (active.has(status)) return "working";
  if (status === "failed" || status === "blocked" || status === "partial") return "blocked";
  return status === "completed" ? "done" : "idle";
}

const ended = new Set(["completed", "failed", "aborted", "partial", "skipped"]);

function pastCleanupAge(task, now) {
  const activity = task.observedActivity ?? task.lastActivity;
  return task.protectedFromCleanup !== true && Number.isSafeInteger(activity)
    && activity > 0 && now - activity > 15 * 60_000;
}

export function isDead(task, now = Date.now()) {
  return task.status === "running" && pastCleanupAge(task, now);
}

// Ended SDK results can be dismissed without marking them inactive or canceling them.
export function isOldResult(task, now = Date.now()) {
  return Boolean(task.owner) && ended.has(task.status) && pastCleanupAge(task, now);
}

// Remote timestamps use the publisher's clock; only elapsed local observation is safe.
const observations = new Map();
function observedActivity(key, child) {
  const signature = JSON.stringify([child.lastActivity, child.status, child.protectedFromCleanup]);
  let observation = observations.get(key);
  if (!observation || observation.signature !== signature) {
    observation = { signature, at: Date.now() };
    observations.set(key, observation);
    if (observations.size > 10_000) observations.delete(observations.keys().next().value);
  }
  return observation.at;
}

export function piSnapshot(parent) {
  const label = parent?.labels?.["gitui.children"];
  if (parent?.state !== "live" || typeof label !== "string" || !label) return;
  let snapshot;
  try { snapshot = JSON.parse(label); } catch { return; }
  if (validKey(snapshot?.session) && Array.isArray(snapshot.children)) return snapshot;
}

export function piChildren(parent, terminals, snapshot = piSnapshot(parent)) {
  if (!snapshot) return [];

  const seen = new Set();
  return snapshot.children.flatMap(child => {
    const { n, agent, status, task, action = "", turns = 0, elapsed = "", contextPercent } = child ?? {};
    if (!Number.isSafeInteger(n) || n < 1 || seen.has(n) || !status
        || ![agent, task, status, action, elapsed].every(value => typeof value === "string") || !Number.isFinite(turns)) return [];
    const percent = Number.isInteger(contextPercent) && contextPercent >= 0 && contextPercent <= 100 ? contextPercent : undefined;
    const progress = { n, agent, status, task, action, turns, elapsed, session: snapshot.session, contextPercent: percent };

    if (Number.isSafeInteger(child.lastActivity) && child.lastActivity > 0) {
      progress.lastActivity = child.lastActivity;
      if (parent.address.includes("/")) {
        progress.observedActivity = observedActivity(`${parent.address}/${snapshot.session}/${child.id ?? n}`, child);
      }
    }
    if (child.protectedFromCleanup === true) progress.protectedFromCleanup = true;

    // SDK tasks can outlive execution, but never own a Herdr terminal.
    if (child.backend === "sdk") {
      if (Object.hasOwn(child, "terminal") || !validKey(snapshot.session) || !validKey(child.id) || seen.has(`sdk:${child.id}`)) return [];
      seen.add(n);
      seen.add(`sdk:${child.id}`);
      if (child.reusedFrom === true || (Number.isSafeInteger(child.reusedFrom) && child.reusedFrom > 0 && child.reusedFrom < n))
        progress.reusedFrom = child.reusedFrom;
      const parentId = validKey(child.parentId) ? { parentId: child.parentId } : {};
      const member = typeof child.member === "string" && child.member.trim() ? { member: child.member.slice(0, 80) } : {};
      if (validKey(child.memberId)) progress.memberId = child.memberId;
      if (Object.hasOwn(snapshot, "reorg")) progress.reorganization = true;
      const membership = memberInfo(child);
      Object.assign(progress, membership);
      if (!membership.memberState && ["managerId", "memberState", "standbyReason", "assignable"].some(key => Object.hasOwn(child, key)))
        progress.memberInfoInvalid = true;
      for (const key of ["transferable", "acceptsTransfers", "transferred"])
        if (child[key] === true) progress[key] = true;
      return [{ ...progress, id: child.id, owner: parent.address, ...parentId, ...member, ...discussionSeat(child) }];
    }
    if (!active.has(status)) return [];
    let terminal;
    if (Object.hasOwn(child, "terminal")) {
      // The publisher writes a bare ID on the parent's machine, never an app address.
      if (typeof child.terminal !== "string" || !/^t[0-9a-z]+$/.test(child.terminal)) return [];
      terminal = prefixOf(parent.address) + child.terminal;
      const target = terminals.get(terminal);
      if (terminal === parent.address || target?.state !== "live" || target.parent !== parent.address) return [];
    }
    if (seen.has(terminal)) return [];
    seen.add(n);
    if (terminal) seen.add(terminal);
    return [{ ...progress, terminal, address: terminal ?? `${parent.address}#${n}` }];
  });
}

// Collapse history only in the UI. The latest task keeps its real number and control ID.
export function memberRows(tasks) {
  const slots = new Map();
  const identities = new Map();
  const rows = [];
  // Keep managers with reports intact: replacing one would orphan its branch.
  const parents = new Set(tasks.filter(t => t.owner && t.parentId)
    .map(t => JSON.stringify([t.owner, t.session, t.parentId])));
  for (let task of [...tasks].sort((a, b) => a.n - b.n)) {
    const source = rows[slots.get(JSON.stringify([task.owner, task.session, task.reusedFrom]))];
    if (source?.memberId && task.memberId && source.memberId !== task.memberId) {
      const { reusedFrom, ...rest } = task;
      task = rest;
    }
    if (!task.owner || task.room) {
      rows.push(task);
      continue;
    }
    const key = n => JSON.stringify([task.owner, task.session, n]);
    const identity = validKey(task.memberId) && validKey(task.session) && validKey(task.id)
      ? JSON.stringify([task.owner, task.session, task.memberId]) : undefined;
    const index = identity ? identities.get(identity) : slots.get(key(task.reusedFrom));
    const prior = rows[index];
    const hasReports = prior && parents.has(JSON.stringify([prior.owner, prior.session, prior.id]));
    const sameIdentity = prior?.memberId || task.memberId
      ? !!prior?.memberId && prior.memberId === task.memberId : true;
    if (prior && sameIdentity && !active.has(prior.status) &&
        (identity || (prior.parentId === task.parentId && !hasReports))) {
      rows[index] = { ...task, reusedFrom: seatNumber(prior), memberId: task.memberId ?? prior.memberId,
        seatId: prior.seatId ?? prior.id, memberHistory: [...(prior.memberHistory ?? [prior.n]), task.n],
        assignments: [...(prior.assignments ?? [prior]), task] };
      slots.set(key(task.n), index);
    } else {
      slots.set(key(task.n), rows.length);
      if (identity) identities.set(identity, rows.length);
      if (!prior) slots.set(key(seatNumber(task)), rows.length);
      rows.push(prior ? { ...task, reusedFrom: true } : task);
    }
  }
  const counts = new Map();
  for (const task of rows) if (task.owner && task.memberId) {
    const key = JSON.stringify([task.owner, task.session, task.memberId]);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return rows.map(task => counts.get(JSON.stringify([task.owner, task.session, task.memberId])) > 1
    ? { ...task, memberCollision: true } : task);
}

export const memberRowKey = (task, fallback) => task.memberId
  ? `member:${task.memberId}${task.memberCollision ? `:task:${task.id}` : ""}`
  : fallback;

export const seatNumber = task => Number.isInteger(task.reusedFrom) ? task.reusedFrom : task.n;

// Group one terminal snapshot for the organization view only. The control client
// must still be able to find any task by its original owner, session and id.
export function taskTree(tasks) {
  const nodes = tasks.map(task => ({ ...task }));
  const key = (task, id) => JSON.stringify([task.owner, task.session, id]);
  const sdk = new Map(nodes.filter(t => t.owner && t.id).map(t => [key(t, t.id), t]));
  for (const node of nodes) for (const assignment of node.assignments ?? [])
    if (assignment.id && !sdk.has(key(node, assignment.id))) sdk.set(key(node, assignment.id), node);
  const parent = task => currentManager(task) && sdk.get(key(task, currentManager(task)));
  // Leave a read-only delivery under each former manager, without duplicating
  // the current seat or giving an old task control over its successor.
  for (const node of nodes) {
    if (!node.memberState) continue;
    const current = currentManager(node);
    for (const assignment of node.assignments ?? [node]) {
      if (!assignment.parentId || assignment.parentId === current) continue;
      const manager = sdk.get(key(node, assignment.parentId));
      if (manager && manager !== node) (manager.reports ??= []).push({ ...assignment, historical: true });
    }
  }
  return nodes.filter(task => {
    const manager = parent(task);
    if (!manager) return true;
    // A transfer can attach an older worker to a newer leader. Only malformed
    // cycles are detached, leaving the task rows accessible as roots.
    const seen = new Set();
    for (let ancestor = manager; ancestor && !seen.has(ancestor); ancestor = parent(ancestor)) {
      if (ancestor === task) return true;
      seen.add(ancestor);
    }
    (manager.reports ??= []).push(task);
    return false;
  });
}

export function currentChild(parent, child, terminals) {
  const all = new Map(terminals.map(k => [k.address, k]));
  const current = piChildren(all.get(parent), all).find(c =>
    c.terminal === child.terminal && c.n === child.n && c.session === child.session);
  return current && all.get(current.terminal);
}
