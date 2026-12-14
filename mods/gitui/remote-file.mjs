import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';

const [machine, path] = process.argv.slice(2);
const hash = data => createHash('sha256').update(data).digest('hex');
const deadline = Date.now() + 25000;
const MiB = 1024 * 1024;

// hc exec caps stdout at 8 MiB. Keep binary output away from the mod's text API.
const read = `
set -eu
case "$1" in
  /*) file=$1 ;;
  "~/"*) file=$HOME/\${1#??} ;;
  *) exit 1 ;;
esac
[ -f "$file" ] || { echo "找不到文件：$file" >&2; exit 1; }
if [ "$2" = info ]; then
  size=$(wc -c < "$file")
  [ "$size" -le 67108864 ] || { echo "文件超过 64 MiB" >&2; exit 1; }
  echo "$size"
  if command -v sha256sum >/dev/null; then sha256sum < "$file"; else shasum -a 256 < "$file"; fi
else
  dd if="$file" bs=1048576 skip="$2" count=8 2>/dev/null
fi`;

function fetch(offset) {
  const timeout = deadline - Date.now();
  if (timeout <= 0) throw Error('下载超时');
  return execFileSync('hc', ['exec', '--on', machine, '--', 'sh', '-c', read, 'herdr', path, String(offset)],
    { timeout, maxBuffer: 9 * MiB, stdio: 'pipe' });
}

function download() {
  const [length, digest] = fetch('info').toString().trim().split(/\s+/);
  const size = Number(length);
  if (!Number.isSafeInteger(size) || size < 0 || size > 64 * MiB || !/^[a-f0-9]{64}$/.test(digest))
    throw Error('远端文件校验信息无效');
  const key = hash(JSON.stringify([machine, path, digest]));
  const dir = join(homedir(), 'Library', 'Caches', 'herdr-gitui', key);
  const file = join(dir, basename(path));
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (existsSync(file)) {
    if (hash(readFileSync(file)) !== digest) throw Error(`缓存副本已修改，请先移走：${file}`);
    return file;
  }

  const temp = join(dir, randomUUID());
  try {
    writeFileSync(temp, '', { flag: 'wx', mode: 0o600 });
    const sum = createHash('sha256');
    for (let offset = 0; offset < size; offset += 8 * MiB) {
      const chunk = fetch(offset / MiB);
      if (chunk.length !== Math.min(8 * MiB, size - offset)) throw Error('远端文件传输不完整');
      sum.update(chunk);
      appendFileSync(temp, chunk);
    }
    if (sum.digest('hex') !== digest) throw Error('远端文件已变化，请重新点击');
    if (process.platform === 'darwin')
      execFileSync('/usr/bin/xattr', ['-w', 'com.apple.quarantine', `0081;${Math.floor(Date.now() / 1000).toString(16)};Herdr;`, temp]);
    renameSync(temp, file);
    return file;
  } finally {
    rmSync(temp, { force: true });
  }
}

function preview(file) {
  if (!/\.svg$/i.test(file)) return file;
  // Render an image instead of loading a remote SVG as an active browser document.
  const png = file + '.png';
  if (existsSync(png)) return png;
  const temp = join(dirname(file), randomUUID() + '.png');
  try {
    const timeout = deadline - Date.now();
    if (timeout <= 0) throw Error('生成预览超时');
    execFileSync('/usr/bin/sips', ['-Z', '4096', '-s', 'format', 'png', file, '--out', temp], { timeout });
    renameSync(temp, png);
    return png;
  } finally {
    rmSync(temp, { force: true });
  }
}

try {
  console.log(preview(download()));
} catch (error) {
  console.error(error.code === 'ETIMEDOUT' ? '下载超时' : error.stderr?.toString().trim() || error.message);
  process.exitCode = 1;
}
