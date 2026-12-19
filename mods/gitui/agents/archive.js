export const closedKey = "gitui.agents.closedSdk";
export const archiveKey = "gitui.agents.archivedSdk";
export const taskKey = task => `${task.owner}/${task.session}/${task.id}`;

// A full SDK label may omit reports. Inspect it before hiding closed or folded rows.
const sdkLabelLimit = 128;
export function archiveCheck(tasks) {
  const counts = new Map(), parents = new Set();
  for (const task of tasks) {
    if (!task.owner) continue;
    const group = `${task.owner}/${task.session}`;
    counts.set(group, (counts.get(group) ?? 0) + 1);
    if (task.parentId) parents.add(`${group}/${task.parentId}`);
  }
  return task => Boolean(task?.owner && !task.room && !task.protectedFromCleanup
    && ["completed", "failed", "aborted"].includes(task.status)
    && counts.get(`${task.owner}/${task.session}`) < sdkLabelLimit && !parents.has(taskKey(task)));
}

// One publisher snapshot. Unlike manual archive, leave teams and both ends of reuse alone.
export function archiveSuggestions(snapshot, tasks, shared) {
  if (!snapshot) return;
  const sdk = tasks.filter(t => t.owner);
  if (sdk.length >= sdkLabelLimit || sdk.length !== snapshot.children.filter(t => t?.backend === "sdk").length) return;
  const excluded = new Set([...(shared(closedKey) ?? []), ...(shared(archiveKey) ?? [])]);
  const reused = new Set(sdk.map(t => t.reusedFrom));
  const canArchive = archiveCheck(sdk);
  return sdk.filter(t => t.status === "completed" && t.agent !== "leader" && !t.parentId
    && !t.reusedFrom && !reused.has(t.n) && !excluded.has(taskKey(t)) && canArchive(t));
}
