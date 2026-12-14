import { appHome, exec, hc, notify, spaces } from "herdr";
import { openVscodeFile } from "./repository.js";

// Herdr leaves link.path null for remote terminals. Only the clicked pane owns the path.
function remotePath(raw, { machine, cwd }) {
  if (/^file:/i.test(raw)) {
    const url = new URL(raw);
    if (url.hostname && url.hostname !== machine.toLowerCase()) return null;
    return decodeURIComponent(url.pathname);
  }
  if (/^[a-z][\w+.-]*:/i.test(raw)) return null;
  if (raw.startsWith("/") || raw.startsWith("~/")) return raw;
  if (!cwd) throw Error("无法确定远端工作目录");
  return `${cwd}/${raw}`;
}

async function open(file, app) {
  const result = await exec("/usr/bin/open", app ? ["-a", app, file] : [file], { timeout: 2000 });
  if (result.code !== 0) throw Error(result.stderr.trim() || "打开失败");
}

export async function handleLink({ link, source }) {
  if (!source.machine || link.kind !== "file") return "pass";
  try {
    const raw = link.line ? link.raw.replace(/(?::\d+(?::\d+|-\d+)?|#L\d+(?:-L?\d+)?)$/, "") : link.raw;
    const path = remotePath(raw, source);
    if (!path || /[\x00-\x1f]/.test(path)) return "pass";
    const text = /\.(typ|md|markdown)$/i.test(path);
    const office = /\.(docx?|xlsx?|pptx?)$/i.test(path);
    if (text) {
      const space = spaces().find(s => s.id === source.space && s.machine === source.machine);
      const { line, column } = link;
      if (await openVscodeFile({ on: source.machine, folder: space?.folder || source.cwd, path, line, column }, exec, hc))
        return "handled";
    } else if (!office && !/\.(pdf|svg|png|jpe?g|gif|webp|bmp|tiff?|heic|avif)$/i.test(path)) return "pass";
    const name = path.split("/").pop();
    notify({ title: source.machine, body: `正在获取 ${name}…`, timeout: 1500 });
    const script = `${appHome()}/mods/gitui/remote-file.mjs`;
    const result = await exec("node", [script, source.machine, path], { timeout: 27000 });
    if (result.code !== 0) throw Error(result.stderr.trim() || "下载失败");
    if (text) notify({ title: source.machine, body: "无直连 SSH，打开本地副本，修改不会回传" });
    await open(result.stdout.trim(), text ? "Visual Studio Code" : office ? null : "Preview");
  } catch (error) {
    notify({ title: `远端文件 · ${source.machine}`, body: error.message, level: "error" });
  }
  return "handled";
}
