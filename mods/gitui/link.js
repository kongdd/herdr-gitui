import { appHome, exec, hc, notify } from "herdr";
import { openVscodeFile } from "./shared/repository.js";

const previewTypes = new Set(`
  svg svgz png apng jpg jpeg jpe jfif jp2 j2k jpf jpx jxl gif webp bmp tif tiff
  heic heics heif avci avif avifs ico icns cur psd pict pic exr tga pbm pgm ppm pnm
  atx dds sgi astc ktx ktx2 dcm mpo pvr dng cr2 cr3 crw dxo erf raf 3fr fff dcr mrw
  mos raw rwl nefx nrw nef orf rw2 pef iiq srw arw axr srf sr2
`.trim().split(/\s+/));

// Resolve unresolved links against the clicked pane, not the active Space.
function resolvePath({ raw, line }, { machine, cwd }) {
  if (line) raw = raw.replace(/(?::\d+(?::\d+|-\d+)?|#L\d+(?:-L?\d+)?)$/, "");
  if (/^file:/i.test(raw)) {
    const url = new URL(raw);
    if (url.hostname && url.hostname !== (machine ?? "localhost").toLowerCase()) return null;
    return decodeURIComponent(url.pathname);
  }
  if (/^[a-z][\w+.-]*:/i.test(raw)) return null;
  if (raw.startsWith("/") || raw.startsWith("~/")) return raw;
  if (!cwd) throw Error("无法确定终端工作目录");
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
  try {
    // Pi Markdown links can arrive as OSC 8 URLs rather than resolved file paths.
    const target = link.url ?? link.raw;
    const pdf = target.match(/^(.+\.pdf)(?:#page=[1-9]\d*)?$/i);
    if (link.kind !== "file" && !pdf) return "pass";
    let path = link.path;
    if (pdf && (link.kind === "url" || target !== pdf[1])) {
      const raw = pdf[1];
      if (raw.startsWith("//")) return "pass";
      path = resolvePath({ raw: /^file:/i.test(raw) ? raw : decodeURIComponent(raw) }, source);
    } else if (source.machine) {
      path = resolvePath(link, source);
    }
    if (!path || path.endsWith("/") || /[\x00-\x1f]/.test(path)) return "pass";
    const preview = previewTypes.has(path.split(".").pop().toLowerCase());
    if (preview && !source.machine) return "pass";
    if (!await isFile(path, source.machine)) return "pass";
    const { line, column } = link;
    if (!preview) {
      if (await openVscodeFile({ on: source.machine, folder: source.cwd, path, line, column }, exec, hc))
        return "handled";
    }
    const name = path.split("/").pop();
    notify({ title: source.machine, body: `正在获取 ${name}…`, timeout: 1500 });
    const script = `${appHome()}/mods/gitui/remote/remote-file.mjs`;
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
