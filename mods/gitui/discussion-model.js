// Pure data helpers for the discussion room. Keep transport and rendering out of this file.

export const AVATARS = ["chair", "rain", "soil", "river", "dam", "researcher", "analyst", "reviewer"];

export const STATES = new Map([
  ["running", ["进行中", "#3263ED"]],
  ["paused", ["已暂停", "#A14B00"]],
  ["completed", ["已完成", "#087B57"]],
  ["aborted", ["已中止", "#6B7280"]],
  ["failed", ["失败", "#B42318"]],
]);

export const KINDS = new Map([
  ["speak", ["发言", "#3263ED"]],
  ["reply", ["回复", "#008979"]],
  ["agree", ["同意", "#087B57"]],
  ["challenge", ["质疑", "#B42318"]],
  ["summary", ["总结", "#8C47D9"]],
]);

export const TERMINAL_STATES = new Set(["completed", "aborted", "failed"]);

export function isTerminal(state) {
  return TERMINAL_STATES.has(state);
}

export function avatarKey(role) {
  if (AVATARS.includes(role?.avatar)) return role.avatar;
  return role?.seat === 0 ? "chair" : "researcher";
}

export function avatarPath(key) {
  return `mods/gitui/assets/avatars/${AVATARS.includes(key) ? key : "researcher"}.svg`;
}

// Merge pages by message id; the server assigns increasing ids, so sort on id.
export function mergeMessages(previous, incoming) {
  const byId = new Map();
  for (const message of [...(previous ?? []), ...(incoming ?? [])]) {
    if (!message || !Number.isSafeInteger(message.id) || message.id < 1) continue;
    byId.set(message.id, message);
  }
  return [...byId.values()].sort((a, b) => a.id - b.id);
}

export function lastId(messages) {
  return (messages ?? []).reduce((last, message) => Number.isSafeInteger(message?.id) && message.id > last ? message.id : last, 0);
}

export function nameOf(roles, seat) {
  if (seat === -1) return "我（用户）";
  const role = (roles ?? []).find(item => item.seat === seat);
  return role?.name || `#${seat}`;
}

export function messageIndex(messages, id) {
  return (messages ?? []).findIndex(message => message.id === id);
}

// Fixed diagram geometry: host centred on top, experts in rows of six.
export function seatPositions(roles) {
  const width = 1000;
  const list = (roles ?? []).slice().sort((a, b) => a.seat - b.seat);
  const experts = list.filter(role => role.seat !== 0);
  const rows = Math.max(1, Math.ceil(experts.length / 6));
  const map = new Map();
  if (list.some(role => role.seat === 0)) map.set(0, { x: width / 2, y: 40 });
  experts.forEach((role, index) => {
    const row = Math.floor(index / 6);
    const columns = row === rows - 1 ? experts.length - row * 6 : 6;
    const column = index % 6;
    const cell = width / Math.max(columns, 1);
    map.set(role.seat, { x: cell * (column + 0.5), y: 132 + row * 94 });
  });
  return { width, height: 132 + (rows - 1) * 94 + 56, map };
}

// Structure edges run from the host to every expert; recent messages draw the active debate.
export function seatLinks(roles, messages, highlightedId) {
  const { map } = seatPositions(roles);
  const links = [];
  if (map.has(0)) {
    for (const seat of map.keys()) {
      if (seat !== 0) links.push({ from: 0, to: seat, kind: "structure" });
    }
  }
  const byId = new Map((messages ?? []).map(message => [message.id, message]));
  for (const message of (messages ?? []).slice(-16)) {
    const source = Number.isSafeInteger(message.from) && message.from >= 0 ? message.from : null;
    const quoted = message.replyTo != null ? byId.get(message.replyTo) : null;
    const target = Number.isSafeInteger(message.to) && message.to >= 0 ? message.to
      : Number.isSafeInteger(quoted?.from) && quoted.from >= 0 ? quoted.from : null;
    if (source == null || target == null || source === target || !map.has(source) || !map.has(target)) continue;
    links.push({
      from: source, to: target, kind: message.kind ?? "speak", id: message.id,
      highlight: message.id === highlightedId || message.replyTo === highlightedId,
    });
  }
  return links;
}

export function moderateAllowed(state, command) {
  if (command === "pause") return state === "running";
  if (command === "resume") return state === "paused";
  if (command === "finish") return state === "running" || state === "paused";
  return false;
}
