const prefixOf = address => address.slice(0, address.lastIndexOf("/") + 1);
const active = new Set(["pending", "running"]);
const validKey = value => typeof value === "string" && /^[a-zA-Z0-9_-]{1,100}$/.test(value);

export function sdkState(status) {
  if (active.has(status)) return "working";
  if (status === "failed" || status === "blocked" || status === "partial") return "blocked";
  return status === "completed" ? "done" : "idle";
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

    // SDK tasks can outlive execution, but never own a Herdr terminal.
    if (child.backend === "sdk") {
      if (Object.hasOwn(child, "terminal") || !validKey(snapshot.session) || !validKey(child.id) || seen.has(`sdk:${child.id}`)) return [];
      seen.add(n);
      seen.add(`sdk:${child.id}`);
      return [{ ...progress, id: child.id, owner: parent.address }];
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

export function currentChild(parent, child, terminals) {
  const all = new Map(terminals.map(k => [k.address, k]));
  const current = piChildren(all.get(parent), all).find(c =>
    c.terminal === child.terminal && c.n === child.n && c.session === child.session);
  return current && all.get(current.terminal);
}
