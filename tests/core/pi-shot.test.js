import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

const mod = resolve(import.meta.dirname, '../../mods/pi-clipboard');
const mocks = {
  'gpui-kit': 'export class View {} export function div() {}',
  herdr: 'export const { agents, checking, exec, focused, hc, appHome, nextCommand, notify, run } = globalThis.host',
};
registerHooks({ resolve(name, ctx, next) {
  if (!Object.hasOwn(mocks, name)) return next(name, ctx);
  return { url: 'data:text/javascript,' + encodeURIComponent(mocks[name]), shortCircuit: true };
} });

const calls = [];
let terminal, machine, command, result;
globalThis.host = {
  agents: () => [{ app: 'pi', address: 'mac/t1' }, { app: 'codex', address: 'mac/t2' }],
  checking: () => false, appHome: () => '/home/test', focused: () => ({ terminal }),
  nextCommand: () => { const key = command; command = null; return key || new Promise(() => {}); },
  hc: async () => ({ code: 0, stdout: JSON.stringify({ machines: [machine] }) }),
  exec: async (_, args) => {
    assert.equal(args[0], '/home/test/mods/pi-clipboard/pi-shot.sh');
    calls.push(args.slice(1));
    return result;
  },
  run: action => calls.push(action), notify: e => calls.push(e.body),
};
const { default: Clipboard } = await import(join(mod, 'main.js'));

async function paste(address, text, error) {
  terminal = address;
  command = 'paste-image';
  result = error ? { code: 1, stderr: error } : { code: 0 };
  const cx = { spawn: fn => fn(cx), read_from_clipboard: () => text };
  new Clipboard().init(null, cx);
  await new Promise(resolve => setImmediate(resolve));
  return calls.splice(0);
}

test('remote Ctrl+V falls back to text only when the clipboard has no image', async () => {
  machine = { name: 'mac', target: 'work-mac' };
  const capture = ['mac/t1', 'work-mac', 'default'];
  const noImage = 'clipboard-image: clipboard does not contain an image: unavailable\n';
  assert.deepEqual(await paste('mac/t1', '中文\ntext', noImage), [capture, 'terminal.paste']);
  assert.deepEqual(await paste('mac/t1', '', noImage), [capture]);
  assert.deepEqual(await paste('mac/t1', 'text', 'SSH failed'), [capture, 'SSH failed']);
});

test('Ctrl+V keeps native paste and reports elapsed time only after successful remote saves', async t => {
  let now = 0;
  t.mock.method(Date, 'now', () => now += 234);
  machine = { name: 'mac', target: 'work-mac', session: 'test-core' };
  for (const id of ['t1', 'other/t1', 'mac/t2']) assert.deepEqual(await paste(id), ['terminal.paste_image']);
  assert.deepEqual(await paste(null), []);
  assert.deepEqual(await paste('mac/t1', 'also text'), [['mac/t1', 'work-mac', 'test-core'], 'saving used 0.23s']);
  machine.via = true;
  assert.deepEqual(await paste('mac/t1'), [['mac/t1', '', 'test-core'], 'saving used 0.23s']);
  machine.session = 'bad;session';
  assert.deepEqual(await paste('mac/t1'), ['Invalid core session']);
});

// Exercise the real sender and receiver in a private home with no system clipboard or network.
test('SSH publishes one complete image; offline Pi fails without fallback; via uses hc put', t => {
  const home = mkdtempSync(join(tmpdir(), 'pi-shot-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const script = join(home, 'pi-shot.sh');
  copyFileSync(join(mod, 'pi-shot.sh'), script);
  const bin = join(home, 'tools');
  const route = join(home, '.cache/herdr-pi/inbox/default');
  const inbox = join(home, 'inbox with spaces');
  for (const dir of [bin, route, inbox]) mkdirSync(dir, { recursive: true });
  const stub = (name, body) => writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o700 });
  stub('clipboard-image', 'printf fixture > "$2"');
  stub('ssh', 'for arg do cmd=$arg; done; exec sh -c "$cmd"');
  stub('hc', 'test "$1:$2" = put:mac/t1 && cp "$3" "$HOME/via"');
  const send = target => spawnSync('sh', [script, 'mac/t1', target, 'default'], {
    env: { HOME: home, PATH: `${bin}:/usr/bin:/bin`, TMPDIR: home }, encoding: 'utf8',
  });
  assert.match(send('work-mac').stderr, /offline/);
  assert.deepEqual(readdirSync(inbox), []);
  writeFileSync(join(route, 't1'), `${process.pid}\n${inbox}\n`);
  const result = send('work-mac');
  assert.equal(result.status, 0, result.stderr);
  const files = readdirSync(inbox);
  assert.equal(files.length, 1);
  assert.match(files[0], /^pi-shot-[a-zA-Z0-9]{10}-7\.png$/);
  assert.equal(readFileSync(join(inbox, files[0]), 'utf8'), 'fixture');
  assert.equal(send('').status, 0);
  assert.equal(readFileSync(join(home, 'via'), 'utf8'), 'fixture');
});
