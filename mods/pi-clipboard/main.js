import { View, div } from "gpui-kit";
import { agents, checking, exec, focused, hc, appHome, nextCommand, notify, run } from "herdr";

function remotePi(address) {
  return address?.includes("/") && agents().some(a => a.address === address && a.app === "pi");
}

async function sendImage(address) {
  const [machine, terminal, extra] = address.split("/");
  if (extra !== undefined || !/^t[0-9a-z]+$/.test(terminal)) throw Error("Invalid terminal address");

  const info = await hc(["machine", "ls", "--json"]);
  if (info.code !== 0) throw Error(info.stderr || "Cannot resolve Herdr machine");
  const entry = JSON.parse(info.stdout).machines.find(m => m.name === machine);
  if (!entry) throw Error(`Unknown machine: ${machine}`);

  const host = entry.via ? "" : entry.target || "";
  const session = entry.session || "default";
  if (!/^[\w-]+$/.test(session)) throw Error("Invalid core session");
  const script = `${appHome()}/mods/pi-clipboard/pi-shot.sh`;
  const started = Date.now();
  const result = await exec("sh", [script, address, host, session], { timeout: 60000 });
  if (result.code !== 0) throw Error(result.stderr.trim() || "Image transfer failed");
  const seconds = ((Date.now() - started) / 1000).toFixed(2);
  notify({ title: "Pi image", body: `saving used ${seconds}s`, timeout: 2000 });
}

export default class PiClipboard extends View {
  init(_, cx) {
    if (checking()) return;
    cx.spawn(async cx => {
      for (;;) {
        const command = await nextCommand();
        if (command !== "paste-image" && command !== "pi-image") continue;
        const address = focused()?.terminal;
        if (!remotePi(address)) {
          if (command === "pi-image") notify({ title: "Pi image", body: "Focus a remote Pi terminal first." });
          else if (address) run("terminal.paste_image");
          continue;
        }
        cx.spawn(async () => {
          try { await sendImage(address); }
          catch (e) { notify({ title: "Pi image", body: e.message, level: "error" }); }
        });
      }
    });
  }

  render() { return div(); }
}
