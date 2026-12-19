import { memberRows, piChildren, seatNumber, taskTree } from "../agents/pi-children.js";

// A terminal owns its own task numbers. Only the master's SDK rows share its signal stream.
export function readRoster(owner, all, snapshot, visible = tasks => tasks, history) {
  const seen = new Set();
  function load(address, source) {
    seen.add(address);
    const tasks = piChildren(all.get(address), all, source);
    const visibleTasks = visible(tasks);
    const completed = history && history(visibleTasks);
    const shown = completed && new Set(completed.tasks.map(task => task.n));
    // Signals address current seats, not the histories of reused or hidden members.
    const members = [];
    function branch(rows) {
      return rows.filter(row => !shown || shown.has(row.n)).map(({ reports, ...task }) => {
        members.push(task);
        let children = [];
        if (reports) children = branch(reports);
        else if (task.terminal && !seen.has(task.terminal)) children = load(task.terminal).teams;
        const key = `${address}:${task.session}:${task.owner ? seatNumber(task) : task.id ?? task.n}`;
        // Folding old successes must not shrink a leader's progress denominator.
        const hiddenDone = reports ? reports.length - children.length : 0;
        return { key, address, task, children, hiddenDone };
      });
    }
    const teams = branch(taskTree(memberRows(visibleTasks)));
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
  return nodes.reduce((sum, node) => sum + 1 + (node.hiddenDone ?? 0) + headcount(node.children), 0);
}

