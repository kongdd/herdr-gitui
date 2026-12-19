const prefixOf = address => address.slice(0, address.lastIndexOf("/") + 1);
const active = new Set(["pending", "running"]);
const validKey = value => typeof value === "string" && /^[a-zA-Z0-9_-]{1,100}$/.test(value);
export const avatars = new Set(["chair", "rain", "soil", "river", "dam", "researcher", "analyst", "reviewer"]);
const discussionSeat = child => validKey(child.room) && Number.isSafeInteger(child.seat) && child.seat >= 0 && avatars.has(child.avatar)
  ? { room: child.room, seat: child.seat, avatar: child.avatar } : {};

export function sdkState(status) {
  if (active.has(status)) return "working";
  if (status === "failed" || status === "blocked" || status === "partial") return "blocked";
  return status === "completed" ? "done" : "idle";
}

export function isDead(task, now = Date.now()) {
  const activity = task.observedActivity ?? task.lastActivity;
  return task.status !== "pending" && task.protectedFromCleanup !== true && Number.isSafeInteger(activity)
    && activity > 0 && now - activity > 15 * 60_000;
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

export function piChildren(parent, terminals) {
  if (parent?.state !== "live") return [];
  const label = parent.labels?.["gitui.children"];
  if (typeof label !== "string" || !label) return [];
  let snapshot;
  try { snapshot = JSON.parse(label); } catch { return []; }
  if (typeof snapshot?.session !== "string" || !snapshot.session.trim() || !Array.isArray(snapshot.children)) return [];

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
      const parentId = validKey(child.parentId) ? { parentId: child.parentId } : {};
      const member = typeof child.member === "string" && child.member.trim() ? { member: child.member.slice(0, 80) } : {};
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

// Group one terminal snapshot for the organization view only. The control client
// must still be able to find any task by its original owner, session and id.
export function taskTree(tasks) {
  const nodes = tasks.map(task => ({ ...task }));
  const sdk = new Map(nodes.filter(t => t.owner).map(t => [t.id, t]));
  return nodes.filter(task => {
    const manager = sdk.get(task.parentId);
    // Numbers increase at dispatch. Missing or stale parents cannot form cycles.
    if (!manager || manager.owner !== task.owner || manager.session !== task.session || manager.n >= task.n) return true;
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
