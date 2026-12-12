import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readlinkSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

const root = resolve(import.meta.dirname, '..');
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
  writeFileSync(join(app, 'installed.json'), '{}');
  writeFileSync(layout, JSON.stringify({ id: 'tabs', type: 'block', content: { mod: 'sheet-tabs' } }));
  const env = { ...process.env, HOME: home, HERDR_APP_HOME: app, PI_CODING_AGENT_DIR: pi, PATH: `${home}:${process.env.PATH}` };
  const run = () => execFileSync(process.execPath, [join(root, 'install.mjs')], { env, stdio: 'pipe' });
  writeFileSync(keys, JSON.stringify({ terminal: { 'ctrl-v': 'custom.command' } }));
  assert.throws(run, /Ctrl\+V/);
  assert.equal(json(settings).packages.length, 2);
  writeFileSync(keys, JSON.stringify({ terminal: { 'ctrl-v': 'terminal.paste_image', 'cmd-v': 'terminal.paste' } }));
  run(); run();
  assert.deepEqual(readdirSync(pi), ['settings.json']);
  assert.deepEqual(json(settings), { packages: ['npm:other', './apps/pi-kongdd'] });
  assert.equal(json(keys).terminal['cmd-v'], 'terminal.paste');
  assert.equal(json(keys)['layout:custom']['ctrl-v'], 'pi-clipboard.paste-image');
  assert.deepEqual(json(layout).children.map(node => node.content.mod), ['sheet-tabs', 'pi-clipboard']);
  assert.equal(readlinkSync(join(app, 'mods/pi-clipboard')), join(root, 'herdr'));
});
