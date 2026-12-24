import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';

registerHooks({ resolve(name, ctx, next) {
  if (name !== 'herdr') return next(name, ctx);
  const source = 'export const { appHome, exec, notify, shared, setShared, terminals, terminalRows, window } = globalThis.host';
  return { url: 'data:text/javascript,' + encodeURIComponent(source), shortCircuit: true };
} });

test('Friday subscribes only to remote Pi, plays once, and cancels active and queued audio on mute', async t => {
  const root = await mkdtemp(join(tmpdir(), 'friday-ui-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const local = join(root, 'local'), remote = join(root, 'remote');
  const dir = join(remote, '.cache/herdr-pi/friday');
  await mkdir(local);
  const stub = (name, body) => writeFile(join(local, name), '#!/bin/sh\n' + body, { mode: 0o755 });
  await stub('hc', 'test "$1 $2 $3 $4" = "exec --on mac --" || exit 1\nshift 4\nHOME=$REMOTE exec "$@"');
  await stub('audio-player', 'cat "$1" >> "$HOME/played"\n[ "$(cat "$1")" = x ] || exec sleep 5');
  let enabled = false, refresh, footer = '● Friday zh';
  const messages = [], tasks = [];
  const painted = [];
  const cx = {
    notify() { painted.push(friday.playing || friday.localPlaying || Boolean(friday.token)); },
    spawn(fn) { tasks.push(fn(cx)); },
    timer: { every(_, fn) { refresh = () => fn(cx); return { cancel() { refresh = null; } }; } },
  };
  async function settle() { while (tasks.length) await Promise.all(tasks.splice(0)); }
  const terminals = ['t1', 'mac/t2', 'mac/t3', 'mac/t4'].map(address => ({ address, state: 'live', agent: 'pi', labels: {} }));
  terminals[2].agent = 'bash';
  terminals[3].state = 'exited';
  globalThis.host = {
    appHome: () => join(import.meta.dirname, '../..'), terminals: () => terminals,
    window: () => ({ visible: true }),
    terminalRows(address, from, count) {
      assert.equal(address, 't1');
      if (!count) return { total: 33 };
      assert.deepEqual([from, count], [30, 3]);
      return { rows: [{ cells: [...footer].map(text => ({ text })) }] };
    },
    notify: event => messages.push(event), shared: () => enabled, setShared: (_, on) => { enabled = on; },
    async exec(cmd, args, { on, timeout }) {
      if (on) assert.equal(on, 'mac');
      const env = { HOME: on ? remote : local, REMOTE: remote, PATH: `${local}:/usr/bin:/bin` };
      await promisify(execFile)(cmd, args, { env, timeout });
      return { code: 0 };
    },
  };
  const { friday } = await import('../../mods/gitui/audio/friday.js');
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  friday.init(cx);
  friday.toggle(cx);
  await settle();
  const listener = join(dir, 'listener');
  assert.equal(await readFile(listener, 'utf8'), `${friday.token} t2\n`);
  await rm(listener);
  now += 59_999;
  refresh();
  await settle();
  await assert.rejects(readFile(listener), { code: 'ENOENT' });
  now++;
  refresh();
  await settle();
  assert.equal(await readFile(listener, 'utf8'), `${friday.token} t2\n`);
  const played = () => readFile(join(local, 'played'), 'utf8').catch(() => '');
  for (const value of ['x', 'a', 'b']) {
    const key = value === 'x' ? '0'.repeat(32) : value.repeat(32);
    await writeFile(join(dir, `${key}.mp3`), value);
    terminals[1].labels['gitui.audio'] = `${friday.token}.${key}`;
    refresh();
    refresh();
    if (value === 'x') {
      await settle();
      assert.deepEqual(painted, [true, 'mac/t2', true]);
    }
  }
  for (let i = 0; i < 100 && await played() !== 'xa'; i++) await delay(15);
  assert.equal(friday.playing, 'mac/t2');
  friday.toggle(cx);
  await settle();
  assert.equal(enabled, false);
  assert.equal(await played(), 'xa');
  assert.deepEqual(painted, [true, 'mac/t2', true, 'mac/t2', false]);
  assert.deepEqual(messages.map(m => m.body), ['已开启远端语音 · 本机播放', '远端语音已静音']);
  await assert.rejects(readFile(listener), { code: 'ENOENT' });
  painted.length = 0;
  for (footer of ['◉ Friday to audio', '◉ Friday speaking...', '◉ Friday speaking...', '● Friday zh']) refresh();
  assert.deepEqual(painted, ['t1', false]);
});
