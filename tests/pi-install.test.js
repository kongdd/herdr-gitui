import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

function fixture(t) {
  const home = mkdtempSync(join(realpathSync(tmpdir()), 'herdr-install-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const root = resolve(import.meta.dirname, '..');
  cpSync(join(root, 'pi'), join(home, 'pi'), { recursive: true });
  cpSync(join(root, 'install.sh'), join(home, 'install.sh'));
  for (const name of ['local', 'mac', 'amd']) mkdirSync(join(home, name, 'extensions'), { recursive: true });
  const env = { HOME: home, PATH: `${home}:${process.env.PATH}`, PI_CODING_AGENT_DIR: join(home, 'local'), HC_TERMINAL_ID: 't0' };
  writeFileSync(join(home, 'hc'), `#!/bin/sh
set -eu
case "$1" in
  machine) echo '{"machines":[{"name":"mac","state":"connected"},{"name":"amd","state":"connected"},{"name":"off","state":"offline"}]}' ;;
  exec) export PI_CODING_AGENT_DIR="$HOME/$3"; shift 5; exec "$@" ;;
  ls) echo '{"terminals":[
    {"address":"t0","agent":"pi","state":"live","status":"idle"},
    {"address":"t1","agent":"pi","state":"live","status":"idle"},
    {"address":"t2","agent":"pi","state":"live","status":"working"},
    {"address":"t3","agent":"pi","state":"live","status":"idle"},
    {"address":"t4","agent":"pi","state":"live","status":"idle"},
    {"address":"t7","agent":"pi","state":"live","status":"done"},
    {"address":"t8","agent":"pi","state":"live","status":"idle"},
    {"address":"mac/t5","agent":"pi","state":"live","status":"idle"},
    {"address":"amd/t6","agent":"zsh","state":"live","status":"idle"}]}' ;;
  read) text=''; if [ "$2" = t3 ]; then text=draft; fi
    printf '%s\\n' '{"complete":true,"text":"────────\\n'"$text"'\\n────────"}' ;;
  get) state=idle; case $2 in t4) state=working;; t8) state=done;; esac
    echo '{"state":"live","status":{"app":"pi","state":"'"$state"'"}}' ;;
  send) test -z "\${HC_TERMINAL_ID:-}"; echo "$*" >> "$HOME/sent"; echo '{"started":false}' ;;
  *) exit 1 ;;
esac\n`, { mode: 0o700 });
  const run = (...args) => execFileSync(join(home, 'install.sh'), args, { env, encoding: 'utf8', stdio: 'pipe' });
  const file = name => join(home, name, 'extensions/herdr-task.ts');
  const sent = () => readFileSync(join(home, 'sent'), 'utf8').trim().split('\n');
  return { run, file, sent, source: join(home, 'pi/herdr-task.ts') };
}

test('local Pi: migrate the old link, skip busy sessions and drafts, reload only on changes', t => {
  const { run, file, source, sent } = fixture(t);
  const old = file('local').replace(/ts$/, 'js');
  symlinkSync(source.replace(/ts$/, 'js'), old);
  const output = run('--pi');
  for (const id of ['t7', 't8']) assert.ok(output.includes(`${id}：请在空闲时执行 /reload`));
  assert.equal(readlinkSync(file('local')), source);
  assert.throws(() => readlinkSync(old), { code: 'ENOENT' });
  assert.match(run('--pi'), /已是最新版/);
  assert.deepEqual(sent(), ['send --if idle t1 /reload --json']);
  writeFileSync(source, '// new version\n');
  run('--pi');
  assert.equal(sent().length, 2);
});

test('Pi never adopts unrelated files or follows foreign links', t => {
  const { run, file, source } = fixture(t);
  cpSync(source, file('local'));
  cpSync(source, file('mac'));
  symlinkSync(source, file('amd'));
  assert.throws(() => run('--pi'), /未覆盖/);
  assert.throws(() => run('--remote', 'mac'), /未覆盖/);
  assert.throws(() => run('--remote', 'amd'), /未覆盖/);
  assert.equal(readlinkSync(file('amd')), source);
});

test('a failed transfer leaves the installed copy and version intact', t => {
  const { run, file, source } = fixture(t);
  run('--remote', 'mac');
  const script = join(import.meta.dirname, '../pi/deploy.sh');
  const agent = join(file('mac'), '../..');
  assert.throws(() => execFileSync('sh', [script, '0'.repeat(64)], {
    input: 'truncated', env: { ...process.env, PI_CODING_AGENT_DIR: agent }, stdio: 'pipe',
  }), /校验失败/);
  assert.deepEqual(readFileSync(file('mac')), readFileSync(source));
  assert.match(run('--remote', 'mac'), /已是最新版/);
});

test('remote Pi: select connected machines, update managed copies and preserve edits', t => {
  const { run, file, source, sent } = fixture(t);
  assert.throws(() => run('--remote', 'off'), /未连接/);
  run('--remote', 'mac');
  assert.equal(existsSync(file('amd')), false);
  assert.equal(existsSync(file('local')), false);
  run('--remote', 'all');
  assert.deepEqual(sent(), ['send --if idle mac/t5 /reload --json']);
  for (const name of ['mac', 'amd']) assert.deepEqual(readFileSync(file(name)), readFileSync(source));
  writeFileSync(file('amd'), 'my extension');
  writeFileSync(source, '// updated\n');
  assert.throws(() => run('--remote', 'all'), /未覆盖/);
  assert.equal(readFileSync(file('mac'), 'utf8'), '// updated\n');
  assert.equal(readFileSync(file('amd'), 'utf8'), 'my extension');
  assert.equal(sent().length, 2);
});
