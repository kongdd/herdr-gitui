import { memberInfo, memberRowKey, memberRows, piChildren, piSnapshot, seatNumber, taskTree } from "../agents/pi-children.js";

// A terminal owns its own task numbers. Only the master's SDK rows share its signal stream.
export function readRoster(owner, all, snapshot, visible = tasks => tasks, history) {
  const seen = new Set();
  function load(address, source) {
    seen.add(address);
    source ??= piSnapshot(all.get(address));
    const tasks = piChildren(all.get(address), all, source);
    let visibleTasks = visible(tasks);
    if (visibleTasks.some(task => task.reorganization && task.memberState === "archived"))
      visibleTasks = visibleTasks.filter(task => !(task.reorganization && task.memberState === "archived"));
    const identities = new Set(visibleTasks.filter(task => task.owner && task.memberId).map(task => task.memberId));
    const extra = [];
    if (source && typeof source.session === "string" && /^[a-zA-Z0-9_-]{1,100}$/.test(source.session) && Array.isArray(source.members)) for (const member of source.members.slice(0, 128)) {
      const info = memberInfo(member);
      if (!info.memberState || info.memberState === "archived" || identities.has(member.memberId) || typeof member.member !== "string" || !member.member.trim() ||
          typeof member.agent !== "string" || !member.agent.trim()) continue;
      identities.add(member.memberId);
      extra.push({ owner: address, session: source.session, memberId: member.memberId,
        member: member.member.slice(0, 80), agent: member.agent.slice(0, 80), ...info, seatOnly: true });
    }
    const completed = history && history(visibleTasks, source);
    const shown = completed && new Set(completed.tasks.map(task => task.n));
    // Signals address current seats, not the histories of reused or hidden members.
    const members = [];
    function keep(row) {
      return row.seatOnly || row.memberState === "standby" || !shown || shown.has(row.n)
        || row.reports?.some(keep);
    }
    function branch(rows) {
      return rows.filter(keep).map(({ reports, ...task }) => {
        if (!task.historical) members.push(task);
        let children = [];
        if (reports) children = branch(reports);
        else if (task.terminal && !seen.has(task.terminal)) children = load(task.terminal).teams;
        const key = `${address}:${task.session}:${task.owner ? memberRowKey(task, seatNumber(task)) : task.id ?? task.n}${task.historical ? `:history:${task.id}` : ""}`;
        // Folding old successes must not shrink a leader's progress denominator.
        const hiddenDone = reports ? reports.filter(row => !row.historical && !keep(row)).length : 0;
        return { key, address, task, children, hiddenDone };
      });
    }
    const teams = branch(taskTree([...memberRows(visibleTasks), ...extra]));
    return { tasks, completed, members, teams };
  }
  return load(owner, snapshot);
}

export function roster(owner, all, snapshot, visible, history) {
  return readRoster(owner, all, snapshot, visible, history).teams;
}

export const isLeader = node => node.children.length > 0 || node.hiddenDone > 0
  || (node.task.agent === "leader" && !node.task.room);

// Include folded members, but not archived seats or fully hidden teams.
export function headcount(nodes) {
  return nodes.reduce((sum, node) => sum + (node.task.historical ? 0 : 1) + (node.hiddenDone ?? 0) + headcount(node.children), 0);
}

