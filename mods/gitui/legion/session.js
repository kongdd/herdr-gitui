import { agents, focused, run, spaces, terminals } from "herdr";
import { addressMenu, openHelper } from "../agents/address.js";
import { currentChild, isDead, piSnapshot } from "../agents/pi-children.js";
import { openDiscussion } from "../discussion/discussion.js";
import { workerStatus } from "../shared/worker-status.js";
import { showSdkTask } from "../tasks/task-ui.js";

export function currentSession() {
  const space = spaces().find(s => s.active)?.id;
  const all = new Map(terminals().map(terminal => [terminal.address, terminal]));
  const live = agents();
  const roots = live.filter(agent => agent.space === space && (agent.app === "pi" || agent.program?.key === "pi")
    && !all.get(agent.address)?.labels?.["pi.lite.native"]);
  const current = focused();
  const master = roots.find(agent => agent.address === (current?.agent ?? current?.terminal))
    ?? roots.find(agent => agent.focused) ?? roots.find(agent => agent.tab === current?.tab) ?? roots[0];
  const snapshot = piSnapshot(all.get(master?.address));
  const session = `${master?.address ?? ""}:${snapshot?.session ?? ""}`;
  return { space, all, live, roots, master, snapshot, session };
}

export function memberActions(master, space, live = agents()) {
  const nativeStatuses = new Map();
  for (const agent of live) {
    if (!nativeStatuses.has(agent.address)) nativeStatuses.set(agent.address, agent.status);
  }
  return {
    openMaster: () => run("agent.focus", { terminal: master.address }),
    menuMaster: addressMenu(master.address),
    status: task => workerStatus(task.owner ? task.status : (task.terminal && nativeStatuses.get(task.terminal)) ?? task.status,
      { sdk: Boolean(task.owner), dead: isDead(task) }),
    openMember: ({ task, address }) => {
      if (task.room) return openDiscussion(task);
      if (task.owner) return showSdkTask(task);
      const target = currentChild(address, task, terminals());
      if (target) openHelper(target, space);
    },
    menuMember: ({ task }) => addressMenu(task.owner ?? task.terminal, task.owner ? task : undefined),
  };
}
