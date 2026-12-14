import { appHome, exec, hc, notify, spaces } from "herdr";
import { openVscodeFile } from "./repository.js";

const previewTypes = new Set(`
  pdf svg svgz png apng jpg jpeg jpe jfif jp2 j2k jpf jpx jxl gif webp bmp tif tiff
  heic heics heif avci avif avifs ico icns cur psd pict pic exr tga pbm pgm ppm pnm
  atx dds sgi astc ktx ktx2 dcm mpo pvr dng cr2 cr3 crw dxo erf raf 3fr fff dcr mrw
  mos raw rwl nefx nrw nef orf rw2 pef iiq srw arw axr srf sr2
`.trim().split(/\s+/));

// Herdr leaves link.path null for remote terminals. Only the clicked pane owns the path.
function remotePath({ raw, line }, { machine, cwd }) {
  if (line) raw = raw.replace(/(?::\d+(?::\d+|-\d+)?|#L\d+(?:-L?\d+)?)$/, "");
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

async function isFile(path, on) {
  const result = path.startsWith("~/")
    ? await exec("sh", ["-c", 'test -f "$HOME/$1"', "sh", path.slice(2)], { on })
    : await exec("test", ["-f", path], { on });
  if (result.code !== 0 && result.code !== 1) throw Error(result.stderr.trim() || "无法检查文件");
  return result.code === 0;
}

export async function handleLink({ link, source }) {
  if (link.kind !== "file") return "pass";
  try {
    const path = source.machine ? remotePath(link, source) : link.path;
    if (!path || path.endsWith("/") || /[\x00-\x1f]/.test(path)) return "pass";
    const preview = previewTypes.has(path.split(".").pop().toLowerCase());
    if (preview && !source.machine) return "pass";
    if (!await isFile(path, source.machine)) return "pass";
    const { line, column } = link;
    if (!preview) {
      const space = source.machine && spaces().find(s => s.id === source.space && s.machine === source.machine);
      if (await openVscodeFile({ on: source.machine, folder: space?.folder || source.cwd, path, line, column }, exec, hc))
        return "handled";
    }
    const name = path.split("/").pop();
    notify({ title: source.machine, body: `正在获取 ${name}…`, timeout: 1500 });
    const script = `${appHome()}/mods/gitui/remote-file.mjs`;
    const result = await exec("node", [script, source.machine, path], { timeout: 27000 });
    if (result.code !== 0) throw Error(result.stderr.trim() || "下载失败");
    const file = result.stdout.replace(/\r?\n$/, "");
    if (preview) {
      const opened = await exec("/usr/bin/open", ["-a", "Preview", file], { timeout: 2000 });
      if (opened.code !== 0) throw Error(opened.stderr.trim() || "打开失败");
    } else {
      notify({ title: source.machine, body: "无直连 SSH，打开本地副本，修改不会回传" });
      await openVscodeFile({ path: file, line, column }, exec, hc);
    }
  } catch (error) {
    if (!source.machine && (error.code === 127 || error.code === "ENOENT")) return "pass";
    notify({ title: source.machine ? `远端文件 · ${source.machine}` : "本地文件", body: error.message, level: "error" });
  }
  return "handled";
}
