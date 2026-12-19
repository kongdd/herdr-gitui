import { appHome, exec, notify, setShared, shared, terminalRows, terminals, window } from "herdr";

const setting = "gitui.friday";
const POLL_MS = 250;
const RENEW_MS = 60_000;

// Local Friday plays directly. Read only the footer of attached local Pi views.
function speaking({ address }) {
  if (!/^t[0-9a-z]+$/.test(address)) return false;
  const total = terminalRows(address, 0, 0)?.total;
  if (!total) return false;
  return terminalRows(address, Math.max(0, total - 3), 3)?.rows.some(row =>
    row.cells.map(c => c.text).join("").includes("◉ Friday speaking"));
}

// One short-lived subscription per machine, refreshed on terminal changes.
const subscribe = `
set -eu
umask 077
dir="$HOME/.cache/herdr-pi/friday"
mkdir -p "$dir"
cd "$dir"
if [ "$#" -gt 1 ]; then
  printf '%s\\n' "$*" > "$1.$$.tmp"
  mv "$1.$$.tmp" listener
elif [ -f listener ] && [ "$(cut -d' ' -f1 listener)" = "$1" ]; then
  rm -f listener
fi`;

async function run(args, options) {
  const result = await exec("sh", args, options);
  if (result.code !== 0) throw Error(result.stderr.trim() || "Friday audio failed");
}

const local = (action, token, ...args) =>
  run([`${appHome()}/mods/gitui/audio/pi-audio.sh`, action, token, ...args], { timeout: action === "play" ? 600000 : 10000 });
const remote = (on, token, ids = []) =>
  run(["-c", subscribe, "friday", token, ...ids], { on, timeout: 5000 });
const warn = e => notify({ title: "Friday", body: String(e.message || e), level: "error" });

export class Friday {
  init(cx) {
    if (shared(setting) === true) this.start(cx);
    cx.timer.every(POLL_MS, cx => this.sync(cx));
  }

  toggle(cx) {
    const on = !this.token;
    setShared(setting, on);
    if (on) this.start(cx);
    else cx.spawn(() => this.stop());
    cx.notify(); // Repaint the local token change without waiting for shared settings.
    notify({ title: "Friday", body: on ? "已开启远端语音 · 本机播放" : "远端语音已静音", timeout: 1800 });
  }

  start(cx) {
    this.token = Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
    this.routes = new Map();
    this.seen = new Map();
    this.queue = Promise.resolve();
    const token = this.token;
    cx.spawn(async cx => {
      try { await local("start", token); }
      catch (e) {
        if (this.token === token) {
          this.token = null;
          setShared(setting, false);
          cx.notify();
          warn(e);
        }
        return;
      }
      if (this.token !== token) return local("stop", token);
      this.sync(cx);
    });
  }

  async stop() {
    const token = this.token;
    if (!token) return;
    this.token = null;
    this.playing = null;
    await Promise.allSettled([local("stop", token), ...Array.from(this.routes.keys(), m => remote(m, token))]);
  }

  sync(cx) {
    const visible = window()?.visible;
    if (!this.token && !visible) return;
    const pi = terminals().filter(t =>
      t.state === "live" && (t.agent || t.report?.app || t.program?.key) === "pi");
    const localAddress = visible ? pi.find(speaking)?.address : undefined;
    if (this.localPlaying !== localAddress) {
      this.localPlaying = localAddress;
      cx.notify();
    }
    if (this.token) this.syncRemote(cx, pi);
  }

  syncRemote(cx, pi) {
    const token = this.token;
    const hosts = new Map();
    for (const t of pi) {
      const match = /^([^/]+)\/(t[0-9a-z]+)$/.exec(t.address);
      if (!match) continue;
      const [, machine, id] = match;
      if (!hosts.has(machine)) hosts.set(machine, []);
      hosts.get(machine).push(id);
      this.enqueue(cx, machine, t);
    }

    const now = Date.now();
    for (const machine of new Set([...hosts.keys(), ...this.routes.keys()])) {
      const ids = hosts.get(machine) || [];
      const list = ids.sort().join(" ");
      const old = this.routes.get(machine);
      if (old?.list === list && now < old.until) continue;
      if (list) this.routes.set(machine, { list, until: now + RENEW_MS });
      else this.routes.delete(machine);
      cx.spawn(async () => {
        try {
          await remote(machine, token, ids);
          if (list && this.token !== token) await remote(machine, token);
        } catch (e) { if (this.token === token && list) warn(e); }
      });
    }
  }

  enqueue(cx, machine, { address, labels }) {
    const token = this.token;
    const label = labels?.["gitui.audio"];
    if (!label?.startsWith(token + ".") || this.seen.get(address) === label) return;
    const key = label.slice(token.length + 1);
    if (!/^[0-9a-f]{32}$/.test(key)) return;
    this.seen.set(address, label);

    // Fetch immediately, but serialize playback across machines.
    cx.spawn(cx => {
      if (this.token !== token) return;
      const download = local("get", token, key, machine).catch(e => e);
      this.queue = this.queue.then(async () => {
        const error = await download;
        if (this.token !== token) return;
        if (error) throw error;
        await this.play(cx, token, address, key);
      }).catch(e => { if (this.token === token) warn(e); });
      return this.queue;
    });
  }

  async play(cx, token, address, key) {
    this.playing = address;
    cx.notify();
    try { await local("play", token, key); }
    finally {
      if (this.token === token) {
        this.playing = null;
        cx.notify();
      }
    }
  }
}

export const friday = new Friday();
