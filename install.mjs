import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, realpathSync,
  renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

const root = import.meta.dirname;
const home = homedir();
const app = (...args) => execFileSync('herdr-app', args, { encoding: 'utf8' });
const changes = [];
const read = path => JSON.parse(readFileSync(path, 'utf8'));
function configure(path, edit) {
  const file = existsSync(path) ? realpathSync(path) : path;
  const before = existsSync(file) ? readFileSync(file, 'utf8') : null;
  const data = JSON.parse(before ?? '{}');
  const original = JSON.stringify(data);
  edit(data);
  if (JSON.stringify(data) !== original) changes.push({ file, before, after: JSON.stringify(data, null, 2) + '\n' });
}

function installHerdr() {
  const dir = process.env.HERDR_APP_HOME || join(home, '.config/herdr-app');
  const mod = join(root, 'herdr');
  const link = join(dir, 'mods/pi-clipboard');
  const generated = ['gpui-kit.d.ts', 'jsconfig.json'].map(f => join(mod, f)).filter(f => !existsSync(f));
  try { app('check', mod); }
  finally { for (const file of generated) rmSync(file, { force: true }); }
  const entry = lstatSync(link, { throwIfNoEntry: false });
  const old = entry?.isSymbolicLink() ? readlinkSync(link) : null;
  if (entry && old !== mod) throw Error(`已有其他 pi-clipboard，未覆盖：${link}`);
  if (old !== mod) changes.push({ file: link, before: old, after: mod, link: true });

  const { layout } = JSON.parse(app('status'));
  const shipped = read(join(dir, 'installed.json'));
  const stock = Object.hasOwn(shipped, `layout:${layout}`);
  const name = stock ? `${layout}-pi` : layout;
  const path = join(dir, 'layouts', `${name}.json`);
  const action = 'pi-clipboard.paste-image';
  configure(join(dir, 'keys.json'), keys => {
    const global = keys.global ??= {};
    const terminal = keys.terminal ??= {};
    const local = keys[`layout:${name}`] ??= {};
    for (const section of [global, terminal, local]) {
      if (section['ctrl-v'] && !['terminal.paste_image', 'k-attach.paste-image', action].includes(section['ctrl-v']))
        throw Error(`Ctrl+V 已绑定 ${section['ctrl-v']}，未覆盖`);
    }
    global['ctrl-v'] = 'terminal.paste_image';
    delete terminal['ctrl-v'];
    local['ctrl-v'] = action;
    if (terminal['cmd-alt-v'] === 'k-attach.pi-image') terminal['cmd-alt-v'] = 'pi-clipboard.pi-image';
  });
  if (stock && !existsSync(path)) app('do', 'layout.clone', '--name', layout, '--as', name);
  if (!existsSync(path)) throw Error(`找不到布局 ${path}`);
  configure(path, tree => {
    const find = (node, match) => match(node) ? node : node.children?.map(n => find(n, match)).find(Boolean);
    const block = find(tree, n => n.id === 'pi-clipboard');
    if (block) {
      if (block.content?.mod === 'k-attach' && block.content.props?.piOnly) block.content = { mod: 'pi-clipboard' };
      if (block.content?.mod !== 'pi-clipboard') throw Error('布局已有其他 pi-clipboard 块');
      return;
    }
    const tabs = find(tree, n => n.id === 'tabs');
    if (!tabs || !['row', 'block'].includes(tabs.type)) throw Error('请切换到带 tabs 的布局');
    if (tabs.type === 'block') {
      tabs.children = [{ id: 'pi-tabs', type: 'block', content: tabs.content }];
      tabs.type = 'row';
      tabs.resizable = false;
      delete tabs.content;
    }
    tabs.children.push({ id: 'pi-clipboard', type: 'block', size: { px: 1 }, content: { mod: 'pi-clipboard' } });
  });
  return stock ? name : null;
}

function replace({ file, link }, value) {
  if (value === null) return rmSync(file, { force: true });
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.install-${process.pid}`;
  if (link) symlinkSync(value, tmp);
  else writeFileSync(tmp, value, { flag: 'wx', mode: 0o600 });
  renameSync(tmp, file);
}

const applied = [];
try {
  const activate = installHerdr();
  for (const change of changes) {
    replace(change, change.after);
    applied.push(change);
  }
  if (activate) app('do', 'layout.switch', '--name', activate);
  console.log('Herdr 贴图插件已安装。');
} catch (error) {
  for (const change of applied.reverse()) replace(change, change.before);
  console.error(error.message);
  process.exitCode = 1;
}
