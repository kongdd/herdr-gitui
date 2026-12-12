import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, realpathSync,
  renameSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { isDeepStrictEqual as equal } from 'node:util';

const source = import.meta.dirname;
const dir = process.env.HERDR_APP_HOME || join(homedir(), '.config', 'herdr-app');
const backup = join(dir, 'backups', `herdr-gitui-${Date.now()}-${process.pid}`);
const app = (...args) => execFileSync('herdr-app', args, { encoding: 'utf8' });
const read = file => JSON.parse(readFileSync(file, 'utf8'));
const layout = 'main-gitui';
const layoutFile = `layouts/${layout}.json`;
const mods = ['gitui', 'pi-clipboard'];
const undo = [];

// Move originals, including broken symlinks, without following their targets.
function install(file, src, data) {
  const entry = lstatSync(file, { throwIfNoEntry: false });
  if (!data && entry?.isSymbolicLink() && readlinkSync(file) === src) return;
  if (data && existsSync(file) && equal(read(file), data)) return;
  const saved = join(backup, 'herdr-app', relative(source, src));
  if (entry) {
    mkdirSync(dirname(saved), { recursive: true, mode: 0o700 });
    renameSync(file, saved);
    undo.push(() => renameSync(saved, file));
  }
  mkdirSync(dirname(file), { recursive: true });
  if (data) writeFileSync(file, JSON.stringify(data, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  else symlinkSync(src, file);
  undo.push(() => unlinkSync(file));
}

function settings() {
  const src = join(source, 'settings.json');
  const file = join(dir, 'settings.json');
  const defaults = read(src);
  if (existsSync(file) && !equal(read(file), defaults)) {
    console.log(`保留本机设置：${file}`);
    return;
  }
  install(file, src);
}

function keys() {
  const src = join(source, 'keys.json');
  const file = join(dir, 'keys.json');
  const defaults = read(src);
  const keys = existsSync(file) ? read(file) : structuredClone(defaults);
  const global = keys.global ??= {};
  const terminal = keys.terminal ??= {};
  const section = keys[`layout:${layout}`] ??= {};
  const bindings = defaults[`layout:${layout}`];
  const action = bindings['ctrl-v'];
  for (const binding of [global, terminal, section]) {
    const key = binding['ctrl-v'];
    if (key && !['terminal.paste_image', 'k-attach.paste-image', action].includes(key))
      throw Error(`Ctrl+V 已绑定 ${key}，未覆盖`);
  }
  const paste = bindings['cmd-v'];
  for (const binding of [global, terminal, section]) {
    const key = binding['cmd-v'];
    if (key && key !== 'terminal.paste' && key !== paste)
      throw Error(`Cmd+V 已绑定 ${key}，未覆盖`);
  }
  // Terminal bindings take precedence over layout bindings.
  for (const [key, command] of Object.entries(bindings)) {
    if (!key.startsWith('secondary-')) continue;
    const native = key.replace('secondary', process.platform === 'darwin' ? 'cmd' : 'ctrl');
    for (const name of [key, native]) {
      // Keep the default Windows/Linux copy shortcut in other layouts.
      if (native === 'ctrl-shift-c' && terminal[name] === 'terminal.copy') {
        global[name] ??= terminal[name];
        delete terminal[name];
      }
      for (const binding of [terminal, section, global]) {
        const value = binding[name];
        if (value && value !== command &&
            !(binding === global && native === 'ctrl-shift-c' && value === 'terminal.copy'))
          throw Error(`${native} 已绑定 ${value}，未覆盖`);
      }
    }
    section[key] = command;
  }
  global['cmd-v'] = 'terminal.paste';
  section['cmd-v'] = paste;
  delete terminal['cmd-v'];
  section['ctrl-v'] = action;
  global['ctrl-v'] = defaults.global['ctrl-v'];
  delete terminal['ctrl-v'];
  if (['k-attach.pi-image', 'pi-clipboard.pi-image'].includes(terminal['cmd-alt-v'])) delete terminal['cmd-alt-v'];
  install(file, src, equal(keys, defaults) ? undefined : keys);
}

try {
  const { layout: active } = JSON.parse(app('status'));
  const link = join(dir, 'mods/pi-clipboard');
  if (existsSync(link) && realpathSync(link) !== join(source, 'mods/pi-clipboard'))
    throw Error(`已有其他 pi-clipboard，未覆盖：${link}`);
  for (const mod of mods) app('check', join(source, 'mods', mod));
  read(join(source, layoutFile));
  keys();
  settings();
  for (const mod of mods) install(join(dir, 'mods', mod), join(source, 'mods', mod));
  install(join(dir, layoutFile), join(source, layoutFile));
  if (active !== layout) app('do', 'layout.switch', '--name', layout);
  for (const path of ['mods/project-tabs', 'layouts/k-main-gitui.json']) {
    const legacy = join(dir, path);
    if (lstatSync(legacy, { throwIfNoEntry: false })?.isSymbolicLink() &&
        readlinkSync(legacy) === join(source, 'config/herdr-app', path)) unlinkSync(legacy);
  }
  if (existsSync(backup)) console.log(`原配置备份：${backup}`);
  console.log(`Herdr GitUI 已安装，当前布局：${layout}`);
} catch (error) {
  for (const restore of undo.reverse()) restore();
  console.error(error.message);
  process.exitCode = 1;
}
