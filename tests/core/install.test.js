import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

const root = resolve(import.meta.dirname, '../..');
const json = file => JSON.parse(readFileSync(file, 'utf8'));

test('install twice: preserve other extensions, layouts and keybindings', t => {
  const home = mkdtempSync(join(tmpdir(), 'pi-herdr-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const pi = join(home, 'agent'), app = join(home, 'app');
  mkdirSync(pi);
  mkdirSync(join(app, 'layouts'), { recursive: true });
  writeFileSync(join(home, 'herdr-app'), `#!/bin/sh\nif [ "$1" = status ]; then echo '{"layout":"custom"}'; fi\n`, { mode: 0o700 });
  const settings = join(pi, 'settings.json'), keys = join(app, 'keys.json'), layout = join(app, 'layouts/custom.json');
  writeFileSync(settings, JSON.stringify({ packages: ['npm:other', './apps/pi-kongdd'] }));
  writeFileSync(layout, JSON.stringify({ id: 'tabs', type: 'block', content: { mod: 'sheet-tabs' } }));
  const env = { ...process.env, HOME: home, HERDR_APP_HOME: app, PI_CODING_AGENT_DIR: pi, PATH: `${home}:${process.env.PATH}` };
  const run = () => execFileSync(process.execPath, [join(root, 'install.mjs')], { env, stdio: 'pipe' });
  writeFileSync(keys, JSON.stringify({ terminal: { 'ctrl-v': 'custom.command' } }));
  assert.throws(run, /Ctrl\+V/);
  writeFileSync(keys, JSON.stringify({ terminal: { 'cmd-v': 'custom.command' } }));
  assert.throws(run, /Cmd\+V/);
  const modifier = process.platform === 'darwin' ? 'cmd' : 'ctrl';
  writeFileSync(keys, JSON.stringify({ terminal: { [`${modifier}-shift-g`]: 'custom.command' } }));
  assert.throws(run, /shift-g/);
  assert.equal(json(settings).packages.length, 2);
  writeFileSync(keys, JSON.stringify({ terminal: {
    'ctrl-v': 'terminal.paste_image', 'cmd-v': 'terminal.paste', 'cmd-alt-v': 'pi-clipboard.pi-image',
    ...(modifier === 'ctrl' && { 'ctrl-shift-c': 'terminal.copy' }),
  } }));
  run(); run();
  assert.deepEqual(readdirSync(pi), ['settings.json']);
  assert.deepEqual(json(settings), { packages: ['npm:other', './apps/pi-kongdd'] });
  assert.deepEqual(json(keys).terminal, {});
  assert.equal(json(keys).global['cmd-v'], 'terminal.paste');
  if (modifier === 'ctrl') assert.equal(json(keys).global['ctrl-shift-c'], 'terminal.copy');
  assert.deepEqual(json(keys)['layout:main-gitui'], {
    'cmd-v': 'gitui.paste', 'ctrl-v': 'pi-clipboard.paste-image',
    'secondary-shift-g': 'gitui.gitui', 'secondary-shift-c': 'gitui.vscode',
    'secondary-shift-z': 'gitui.zed', 'secondary-shift-e': 'gitui.explorer',
  });
  assert.equal(json(keys)['layout:custom'], undefined);
  assert.deepEqual(json(layout), { id: 'tabs', type: 'block', content: { mod: 'sheet-tabs' } });
  assert.equal(readlinkSync(join(app, 'mods/pi-clipboard')), join(root, 'mods/pi-clipboard'));
});

test('migrate, roll back a failed switch, then reinstall without more backups', t => {
  const home = mkdtempSync(join(tmpdir(), 'herdr-gitui-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const app = join(home, 'app');
  const mods = join(app, 'mods');
  mkdirSync(join(mods, 'gitui'), { recursive: true });
  writeFileSync(join(mods, 'gitui/old'), 'original');
  const legacy = join(mods, 'project-tabs');
  symlinkSync(join(root, 'config/herdr-app/mods/project-tabs'), legacy);
  symlinkSync('/gone', join(mods, 'pi-clipboard'));
  mkdirSync(join(app, 'layouts'));
  symlinkSync(join(root, 'config/herdr-app/layouts/k-main-gitui.json'), join(app, 'layouts/k-main-gitui.json'));
  writeFileSync(join(home, 'herdr-app'), `#!/bin/sh
case $1 in
  status) echo '{"layout":"main"}' ;;
  do) test "$*" = 'do layout.switch --name main-gitui' && test "$FAIL" = 0 ;;
esac\n`, { mode: 0o700 });
  const run = (fail = 0) => execFileSync(process.execPath, [join(root, 'install.mjs')], {
    env: { HOME: home, HERDR_APP_HOME: app, PATH: `${home}:${process.env.PATH}`, FAIL: fail }, stdio: 'pipe',
  });
  assert.throws(() => run(1), /layout.switch/);
  assert.equal(readlinkSync(join(mods, 'pi-clipboard')), '/gone');
  assert.equal(readlinkSync(legacy), join(root, 'config/herdr-app/mods/project-tabs'));
  assert.equal(readFileSync(join(mods, 'gitui/old'), 'utf8'), 'original');
  assert.equal(existsSync(join(app, 'keys.json')), false);
  run();
  assert.ok(!readdirSync(mods).includes('project-tabs'));
  assert.deepEqual(readdirSync(join(app, 'layouts')), ['main-gitui.json']);
  const layout = json(join(app, 'layouts/main-gitui.json'));
  const tabs = layout.children.find(n => n.id === 'work').children.find(n => n.id === 'tabs');
  assert.deepEqual(tabs.children[0].content, { mod: 'gitui', props: { part: 'tabs' } });
  const backups = join(app, 'backups');
  const entries = readdirSync(backups);
  assert.ok(entries.some(name => existsSync(join(backups, name, 'herdr-app/mods/gitui/old'))));
  run();
  assert.deepEqual(readdirSync(backups), entries);
  for (const path of ['keys.json', 'settings.json', 'layouts/main-gitui.json',
    'mods/gitui', 'mods/pi-clipboard']) {
    assert.equal(readlinkSync(join(app, path)), join(root, path));
  }
  assert.equal(existsSync(join(home, '.config/gitui')), false);
});
