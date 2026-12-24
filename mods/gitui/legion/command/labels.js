// Reserve space for card padding and use a conservative full-em width per character.
const capacity = width => Math.max(0, Math.floor((width - 10) / 11));

export function compactLabels(members) {
  const labels = members.map(({ name, n, width }) => {
    const chars = Array.from(name);
    const count = capacity(width);
    return chars.length <= count ? name : count >= 2 ? chars.slice(-count).join("") : n ? `#${n}` : name;
  });
  // A suffix or a fallback number can collide with another displayed name.
  for (;;) {
    const counts = new Map();
    for (const label of labels) counts.set(label, (counts.get(label) ?? 0) + 1);
    let changed = false;
    for (let i = 0; i < labels.length; i++) {
      const fallback = members[i].n ? `#${members[i].n}` : members[i].name;
      if (counts.get(labels[i]) > 1 && labels[i] !== fallback) {
        labels[i] = fallback;
        changed = true;
      }
    }
    if (!changed) break;
  }
  return labels;
}

export function compactFontSize(label, width) {
  return Math.min(11, Math.max(1, (width - 10) / Math.max(1, Array.from(label).length)));
}
