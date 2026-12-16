const prefixOf = address => address.slice(0, address.lastIndexOf("/") + 1);
const active = new Set(["pending", "running"]);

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
    if (!Number.isSafeInteger(n) || n < 1 || seen.has(n) || !active.has(status)
        || ![agent, task, action, elapsed].every(value => typeof value === "string") || !Number.isFinite(turns)) return [];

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
    const percent = Number.isInteger(contextPercent) && contextPercent >= 0 && contextPercent <= 100 ? contextPercent : undefined;
    return [{ n, agent, status, task, action, turns, elapsed, terminal, session: snapshot.session,
      address: terminal ?? `${parent.address}#${n}`, contextPercent: percent }];
  });
}

export function currentChild(parent, child, terminals) {
  const all = new Map(terminals.map(k => [k.address, k]));
  const current = piChildren(all.get(parent), all).find(c =>
    c.terminal === child.terminal && c.n === child.n && c.session === child.session);
  return current && all.get(current.terminal);
}
