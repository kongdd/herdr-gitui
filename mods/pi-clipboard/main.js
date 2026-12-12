import { View, div } from "gpui-kit";
import { agents, checking, exec, focused, hc, appHome, nextCommand, notify, run } from "herdr";

function remotePi(address) {
  return address?.includes("/") && agents().some(a => a.address === address && a.app === "pi");
}

async function paste(address, cx) {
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
  if (result.code !== 0) {
    const error = result.stderr.trim();
    if (!error.startsWith("clipboard-image: clipboard does not contain an image:"))
      throw Error(error || "Image transfer failed");
    if (focused()?.terminal === address && cx.read_from_clipboard()) run("terminal.paste");
    return;
  }
  const seconds = ((Date.now() - started) / 1000).toFixed(2);
  notify({ title: "Pi image", body: `saving used ${seconds}s`, timeout: 2000 });
}

export default class PiClipboard extends View {
  init(_, cx) {
    if (checking()) return;
    cx.spawn(async cx => {
      for (;;) {
        if (await nextCommand() !== "paste-image") continue;
        const address = focused()?.terminal;
        if (!address) continue;
        if (!remotePi(address)) {
          run("terminal.paste_image");
          continue;
        }
        cx.spawn(async cx => {
          try { await paste(address, cx); }
          catch (e) { notify({ title: "Pi image", body: e.message, level: "error" }); }
        });
      }
    });
  }

  render() { return div(); }
}
