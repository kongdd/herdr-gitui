// Black or white text, whichever reads better on the background.
export function inkOn(hex) {
  const lin = v => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  const [r, g, b] = [1, 3, 5].map(i => lin(parseInt(hex.slice(i, i + 2), 16)));
  const light = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return (light + 0.05) / 0.05 >= 1.05 / (light + 0.05) ? "#000000" : "#ffffff";
}

export function mix(background, foreground, weight) {
  return "#" + [1, 3, 5].map(i => {
    const base = parseInt(background.slice(i, i + 2), 16);
    const ink = parseInt(foreground.slice(i, i + 2), 16);
    return Math.round(base + (ink - base) * weight).toString(16).padStart(2, "0");
  }).join("");
}

export function sidebarRow(row, t, selected, color, { card = true } = {}) {
  const light = inkOn(t.chrome) === "#000000";
  const tint = !light && color ? mix(t.foreground, color, 0.18) : t.foreground;
  if (selected) return row.bg(light ? "#d6e8ff" : tint + "2a");
  return row.when(card, el => el.bg(light ? "#ffffff" : tint + "12"))
    .hover(s => s.bg(light ? "#e9eff6" : tint + "1c"));
}
