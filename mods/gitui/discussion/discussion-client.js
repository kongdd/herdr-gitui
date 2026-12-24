// Plain Node and Herdr share this control client. Keep gpui imports out of this module.
import { avatars, memberInfo, piChildren, piSnapshot } from "../agents/pi-children.js";
import { canTransfer, transferLeaders, transferParent } from "../agents/transfer.js";

// Never send a slash command to a terminal, or pass label text as shell code.
const command = `export PATH="$PATH:$HOME/.local/node/bin:$HOME/.local/bin:/opt/homebrew/bin"
agent="\${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}"
root=$(node -p '
  const fs = require("node:fs"), path = require("node:path");
  const file = process.argv[1];
  const packages = fs.existsSync(file) ? require(file).packages : [];
  packages?.map(p => typeof p === "string" ? p : p.source)
    .find(p => p && path.isAbsolute(p) && path.basename(p) === "pi-subagents-lite") || ""
' "$agent/settings.json") || exit 1
root="\${root:-$agent/apps/pi-subagents-lite}"
for script in "$root/src/sdk/sdk-control.mjs" "$root/src/sdk-control.mjs"; do
  if [ -f "$script" ]; then exec node "$script" "$@"; fi
done
echo "Missing sdk-control.mjs in $root/src" >&2
exit 1`;
const terminalId = address => address.split("/").at(-1);
const label = value => typeof value === "string" ? value.slice(0, 4096) : "";
const active = status => status === "pending" || status === "running";
const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isSeat = value => Number.isSafeInteger(value) && value >= 0;
const isTaskRef = value => value === null || (typeof value === "string" && /^[a-zA-Z0-9_-]{1,100}$/.test(value));
const transferFields = new Set(["leaderId", "expectedParentId"]);

const roomActions = new Set(["room", "role", "say", "moderate"]);
const roomFields = new Set(["after"]);
const roleFields = new Set(["seat", "patch"]);
const rolePatchFields = new Set(["name", "role", "avatar", "model", "thinkingLevel", "systemPrompt", "instructions"]);
const sayFields = new Set(["text", "to", "replyTo", "kind"]);
const sayKinds = new Set(["speak", "reply", "agree", "challenge"]);
const moderateFields = new Set(["command"]);
const moderateCommands = new Set(["pause", "resume", "finish"]);

function fields(value, allowed, name) {
  if (!isObject(value)) throw new Error(`${name} must be a JSON object.`);
  for (const key of Object.keys(value))
    if (!allowed.has(key)) throw new Error(`Unknown ${name} field: ${key}.`);
  return value;
}

function payloadJson(action, payload) {
  if (action === "room") {
    fields(payload, roomFields, "room");
    if (payload.after !== undefined && !isSeat(payload.after))
      throw new Error("room.after must be a non-negative integer.");
  } else if (action === "role") {
    fields(payload, roleFields, "role");
    if (!isSeat(payload.seat)) throw new Error("role.seat must be a non-negative integer.");
    fields(payload.patch, rolePatchFields, "role.patch");
    for (const [key, value] of Object.entries(payload.patch)) {
      if (typeof value !== "string") throw new Error(`role.patch.${key} must be a string.`);
      if (key === "avatar" && !avatars.has(value)) throw new Error(`Unknown avatar: ${value}.`);
    }
  } else if (action === "say") {
    fields(payload, sayFields, "say");
    if (typeof payload.text !== "string" || !payload.text.trim())
      throw new Error("say.text must be a non-empty string.");
    if (payload.to !== undefined && !isSeat(payload.to))
      throw new Error("say.to must be a non-negative integer seat.");
    if (payload.replyTo !== undefined && !(Number.isSafeInteger(payload.replyTo) && payload.replyTo >= 1))
      throw new Error("say.replyTo must be a positive integer message id.");
    if (payload.kind !== undefined && !sayKinds.has(payload.kind))
      throw new Error(`Unknown say kind: ${payload.kind}.`);
  } else if (action === "moderate") {
    fields(payload, moderateFields, "moderate");
    if (!moderateCommands.has(payload.command))
      throw new Error('moderate.command must be "pause", "resume" or "finish".');
  } else {
    throw new Error(`Unknown discussion action: ${String(action)}.`);
  }
  return JSON.stringify(payload);
}

/**
 * @param {object} options
 * @param {() => {address: string, state: string, labels?: Record<string, string>}[]} options.terminals
 * @param {(address: string) => string} options.machineOf
 * @param {(command: string, args: string[], options: {on: string, timeout: number}) => Promise<{code: number, stdout?: string, stderr?: string}>} options.exec
 * @param {typeof piChildren} [options.children]
 */
export function createControlClient({ exec, terminals, machineOf, children = piChildren } = {}) {
  if ([exec, terminals, machineOf, children].some(fn => typeof fn !== "function"))
    throw new Error("Invalid SDK control client dependencies.");

  function listedTasks(owner) {
    const all = new Map(terminals().map(k => [k.address, k]));
    return children(all.get(owner), all);
  }

  // Re-check identity after a master reload or a long-lived dialog.
  function resolve(task, rows = listedTasks(task?.owner)) {
    const { owner, session, id } = task ?? {};
    const current = rows.find(c => c.owner === owner && c.id === id && c.session === session);
    if (!current || typeof owner !== "string" || !/^t[0-9a-z]+$/.test(terminalId(owner)))
      throw new Error("Task is no longer listed.");
    return current;
  }

  async function send(current, action, extra) {
    const args = ["-c", command, "gitui", action, current.session, current.id, terminalId(current.owner)];
    if (extra !== undefined) args.push(extra);
    const result = await exec("sh", args, { on: machineOf(current.owner), timeout: 5000 });
    if (result.code !== 0) throw new Error(label(result.stderr).trim().slice(0, 240) || "Pi task is unavailable.");
    let reply;
    try { reply = JSON.parse(result.stdout); } catch { throw new Error("Invalid reply from Pi."); }
    if (reply?.id !== current.id || !label(reply.status)) throw new Error("Invalid reply from Pi.");
    if (Object.hasOwn(reply, "error")) {
      if (typeof reply.error !== "string") throw new Error("Invalid reply from Pi.");
      if (reply.error.trim()) {
        const error = new Error(label(reply.error).trim().slice(0, 240));
        error.reply = reply;
        throw error;
      }
    }
    return reply;
  }

  async function controlTask(task, verb, text) {
    const current = resolve(task);
    if (verb === "steer" || verb === "interrupt") {
      if (current.status !== "running") throw new Error("任务未在执行。");
      if (typeof text !== "string" || !text.trim()) throw new Error("请输入指令。");
      const reply = await send(current, verb, JSON.stringify({ text }));
      if (reply.ok !== true) throw new Error("Pi 未确认指令，请核对对话记录。");
      return reply;
    }
    if (verb === "pause" || verb === "continue") {
      if (current.status !== "running") throw new Error("任务未在执行。");
      const reply = await send(current, verb);
      if (reply.ok !== true) throw new Error("Pi 未确认操作，请刷新任务状态。");
      return reply;
    }
    if (verb === "cancel-snapshot") {
      if (!active(current.status)) throw new Error("Task has already ended.");
      if (!Array.isArray(text) || !text.every(id => typeof id === "string" && /^[a-zA-Z0-9_-]{1,100}$/.test(id)))
        throw new Error("Invalid cleanup snapshot.");
      const reply = await send(current, verb, JSON.stringify({ ids: text }));
      if (reply.ok !== true) throw new Error("Pi 未确认取消，请刷新任务状态。");
      return reply;
    }
    if (verb !== "status" && verb !== "cancel" && verb !== "cancel-dead") throw new Error("Unknown SDK action.");
    if ((verb === "cancel" || verb === "cancel-dead") && !active(current.status)) throw new Error("Task has already ended.");
    return send(current, verb);
  }

  async function transferTask(task, payload) {
    fields(payload, transferFields, "transfer");
    const { leaderId, expectedParentId } = payload;
    if (![...transferFields].every(key => Object.hasOwn(payload, key) && isTaskRef(payload[key])))
      throw new Error("转交须指定接收组长和当前上级；司令使用 null。");

    const rows = listedTasks(task?.owner);
    const current = resolve(task, rows);
    if (!canTransfer(current) || (task.n !== undefined && current.n !== task.n)
        || transferParent(current) !== expectedParentId)
      throw new Error("成员状态或直属上级已变化，请重新打开菜单。");
    const leader = leaderId === null ? null : transferLeaders(current, rows).find(row => row.id === leaderId);
    if (leaderId === expectedParentId || (leaderId !== null && !leader))
      throw new Error("接收组长已不可用，请重新打开菜单。");

    let reply;
    try {
      reply = await send(current, "transfer", JSON.stringify({ leaderId, expectedParentId }));
    } catch (error) {
      throw new Error(`Pi 未确认转交：${error.message}（请检查连接或 Pi 版本）`, { cause: error });
    }
    if (reply.ok !== true || reply.target !== current.n || reply.leader !== (leader?.n ?? null))
      throw new Error("Pi 未确认转交，请检查任务状态或 Pi 版本。");
    return reply;
  }

  async function controlRoom(task, action, payload = {}) {
    const current = resolve(task);
    if (!roomActions.has(action)) throw new Error(`Unknown discussion action: ${String(action)}.`);
    if (action !== "room" && !active(current.status)) throw new Error("Task has already ended.");
    return send(current, action, payloadJson(action, payload));
  }

  async function draftSwarm(owner, session, text) {
    const current = piSnapshot(terminals().find(t => t.address === owner));
    if (current?.draft !== true || current.session !== session || !/^t[0-9a-z]+$/.test(terminalId(owner)))
      throw new Error("司令会话已切换，请重新编组。");
    const reply = await send({ owner, session, id: "master" }, "draft", JSON.stringify({ text }));
    if (reply.ok !== true) throw new Error("Pi 未确认写入草稿，请检查输入框。");
  }

  // A confirmation is bound to the exact preview displayed by this client.
  const previews = new Map();
  const requests = new Map();
  async function controlMembers(owner, session, payload) {
    const key = JSON.stringify([owner, session]);
    const currentSnapshot = () => {
      if (typeof owner !== "string" || !/^t[0-9a-z]+$/.test(terminalId(owner)))
        throw new Error("无效的司令地址。");
      const snapshot = piSnapshot(terminals().find(t => t.address === owner));
      if (!snapshot || snapshot.session !== session) throw new Error("司令会话已切换。");
      return snapshot;
    };
    const snapshot = currentSnapshot();
    fields(payload, new Set(["action", "previewId", "memberIds"]), "members");
    if (payload.action === "preview") {
      if (Object.keys(payload).length !== 1) throw new Error("无效的预览请求。");
      previews.delete(key);
    } else if (payload.action === "archive" || payload.action === "recall") {
      const preview = previews.get(key);
      const meta = snapshot.reorg;
      const members = snapshot.members ?? [];
      if (!preview || !preview.complete || payload.previewId !== preview.previewId ||
          !Array.isArray(payload.memberIds) || !payload.memberIds.length ||
          new Set(payload.memberIds).size !== payload.memberIds.length ||
          !payload.memberIds.every(id => preview.members.some(m => m.memberId === id &&
            (payload.action === "archive" ? m.eligible && !m.archived : m.archived))) ||
          snapshot.membersTruncated === true || !Array.isArray(members) ||
          members.some(m => !isObject(m) || !isTaskRef(m.memberId) || m.memberId === null ||
            typeof m.member !== "string" || !m.member.trim() || typeof m.agent !== "string" || !m.agent.trim() || !memberInfo(m).memberState) ||
          new Set(members.map(m => m.memberId)).size !== members.length ||
          meta?.version !== 1 || meta.complete !== true ||
          meta.tasks !== snapshot.children.filter(c => c?.backend === "sdk").length || meta.members !== members.length ||
          children(terminals().find(t => t.address === owner), new Map(terminals().map(t => [t.address, t])))
            .filter(c => c.owner === owner).length !== meta.tasks)
        throw new Error("预览或成员快照不完整，请重新核对。");
      previews.delete(key);
    } else throw new Error("无效的成员操作。");

    const request = Symbol();
    requests.set(key, request);
    const reply = await send({ owner, session, id: "roster" }, "members", JSON.stringify(payload));
    currentSnapshot();
    if (requests.get(key) !== request) throw new Error("成员操作已被更新，请重新核对。");
    if (reply.status !== "idle" || reply.ok !== true || !isObject(reply.result))
      throw new Error("Pi 未确认成员操作。");
    const result = reply.result;
    if (payload.action === "preview") {
      if (typeof result.previewId !== "string" || !result.previewId || typeof result.complete !== "boolean" ||
          !Array.isArray(result.members) || result.members.some(m => !isObject(m) ||
            typeof m.memberId !== "string" || !m.memberId || typeof m.name !== "string" ||
            typeof m.role !== "string" || typeof m.version !== "string" || !m.version ||
            typeof m.archived !== "boolean" || typeof m.eligible !== "boolean" ||
            (m.latestTaskId !== undefined && typeof m.latestTaskId !== "string") ||
            (m.reason !== undefined && typeof m.reason !== "string")) ||
          new Set(result.members.map(m => m.memberId)).size !== result.members.length)
        throw new Error("Pi 返回的成员预览无效。");
      previews.set(key, structuredClone(result));
    } else if (!["kept", "archived", "skipped", "recalled"].every(k =>
      Number.isSafeInteger(result[k]) && result[k] >= 0) ||
      (payload.action === "archive" ? result.recalled !== 0 || result.archived + result.skipped !== payload.memberIds.length
        : result.archived !== 0 || result.recalled + result.skipped !== payload.memberIds.length)) throw new Error("Pi 返回的操作计数无效。");
    return result;
  }

  return { controlTask, controlRoom, draftSwarm, transferTask, controlMembers };
}

let configured;
export function configureControlClient(dependencies) {
  configured = createControlClient(dependencies);
  return configured;
}

// The plugin binds its transport through sdk-task.js; tests and Node bind their own.
async function client() {
  if (configured) return configured;
  const [{ exec, terminals }, { machineOf }] = await Promise.all([
    import("herdr"),
    import("../sheet-side/machines.js"),
  ]);
  configured = createControlClient({
    exec: (...args) => exec(...args),
    terminals: () => terminals(),
    machineOf,
  });
  return configured;
}

export async function controlMembers(owner, session, payload) {
  return (await client()).controlMembers(owner, session, payload);
}

export async function controlTask(task, verb, text) {
  return (await client()).controlTask(task, verb, text);
}

export async function transferTask(task, payload) {
  return (await client()).transferTask(task, payload);
}

export async function draftSwarm(owner, session, text) {
  return (await client()).draftSwarm(owner, session, text);
}

export async function controlRoom(task, action, payload = {}) {
  return (await client()).controlRoom(task, action, payload);
}
