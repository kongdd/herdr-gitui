const ordinary = task => task?.owner && task.status === "running" && !task.room;

export const canTransfer = task => ordinary(task) && task.transferable === true
  && (task.agent === "worker" || task.agent === "scout");

export const transferParent = task => task.parentId ?? null;

export function transferLeaders(task, rows) {
  return rows.filter(row => ordinary(row) && row.acceptsTransfers === true && row.agent === "leader"
    && row.owner === task.owner && row.session === task.session && row.id !== task.id && row.id !== task.parentId)
    .sort((a, b) => a.n - b.n);
}

export function transferOptions(clicked, current, rows) {
  if (!canTransfer(current) || clicked.owner !== current.owner || transferParent(clicked) !== transferParent(current)) return;
  const expectedParentId = transferParent(current);
  const leaders = transferLeaders(current, rows).map(({ id, n, member }) => ({ id, n, member }));
  if (expectedParentId !== null || leaders.length) return { expectedParentId, leaders };
}
