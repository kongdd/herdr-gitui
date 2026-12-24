export const closedKey = "gitui.agents.closedSdk";
export const archiveKey = "gitui.agents.archivedSdk";
export const taskKey = task => `${task.owner}/${task.session}/${task.id}`;

// A successful SDK reuse can replace a result without changing its ID or number.
export const resultKey = task => task.lastActivity ? `${taskKey(task)}/${task.lastActivity}` : taskKey(task);
export const markedResult = (keys, task) => keys.has(resultKey(task)) || keys.has(taskKey(task));

// A full SDK label may omit reports. Inspect it before hiding closed or folded rows.
const sdkLabelLimit = 128;
export function archiveCheck(tasks) {
  const counts = new Map(), parents = new Set(), identities = new Map();
  for (const task of tasks) {
    if (!task.owner) continue;
    const group = `${task.owner}/${task.session}`;
    counts.set(group, (counts.get(group) ?? 0) + 1);
    if (task.memberId) {
      const key = `${group}/${task.memberId}`;
      identities.set(key, (identities.get(key) ?? 0) + 1);
    }
    if (task.parentId) parents.add(`${group}/${task.parentId}`);
  }
  return task => Boolean(task?.owner && !task.reorganization && !task.room && !task.protectedFromCleanup
    && ["completed", "failed", "aborted"].includes(task.status)
    && counts.get(`${task.owner}/${task.session}`) < sdkLabelLimit && !parents.has(taskKey(task))
    && (!task.memberId || identities.get(`${task.owner}/${task.session}/${task.memberId}`) === 1));
}

// One publisher snapshot. Unlike manual archive, leave teams and both ends of reuse alone.
export function completeSdkSnapshot(snapshot, tasks) {
  if (!snapshot) return false;
  const sdk = tasks.filter(t => t.owner);
  return sdk.length < sdkLabelLimit && sdk.length === snapshot.children.filter(t => t?.backend === "sdk").length;
}

export function archiveSuggestions(snapshot, tasks, shared) {
  if (!completeSdkSnapshot(snapshot, tasks) || Object.hasOwn(snapshot, "reorg")) return;
  const sdk = tasks.filter(t => t.owner);
  const excluded = new Set([...(shared(closedKey) ?? []), ...(shared(archiveKey) ?? [])]);
  const reused = new Set(sdk.map(t => t.reusedFrom));
  const canArchive = archiveCheck(sdk);
  return sdk.filter(t => t.status === "completed" && t.agent !== "leader" && !t.parentId
    && !t.reusedFrom && !reused.has(t.n) && !markedResult(excluded, t) && canArchive(t));
}
