import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

test('one-line install clones, fast-forwards and protects local work', t => {
  const home = mkdtempSync(join(tmpdir(), 'herdr home-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const remote = join(home, 'upstream');
  const dir = join(home, '.config/herdr/herdr-gitui');
  const script = readFileSync(join(import.meta.dirname, '../../install.sh'), 'utf8');
  const env = {
    HOME: home, PATH: `${home}:${process.env.PATH}`, GIT_ALLOW_PROTOCOL: 'file',
    GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 'test', GIT_AUTHOR_EMAIL: 'test@example.org',
    GIT_COMMITTER_NAME: 'test', GIT_COMMITTER_EMAIL: 'test@example.org',
  };
  const run = (cmd, ...args) => execFileSync(cmd, args, { env, encoding: 'utf8', stdio: 'pipe' });
  const git = (cwd, ...args) => run('git', '-C', cwd, ...args);
  const install = (...args) => run('/bin/sh', '-c', script, '--', ...args);
  for (const cmd of ['uname', 'hc', 'herdr-app'])
    writeFileSync(join(home, cmd), '#!/bin/sh\necho Darwin\n', { mode: 0o755 });
  mkdirSync(remote);
  git(remote, 'init', '-b', 'main');
  git(remote, 'config', '--global', `url.${remote}.insteadOf`, 'https://github.com/kongdd/herdr-gitui.git');
  function publish(version) {
    writeFileSync(join(remote, 'setup.sh'), `#!/bin/sh\necho "${version}:$*"\n`, { mode: 0o755 });
    git(remote, 'add', '.');
    git(remote, 'commit', '-m', version);
  }
  publish('v1');
  assert.match(install(), /v1:\n$/);
  publish('v2');
  assert.match(install('herdr'), /v2:herdr\n$/);
  assert.match(install(), /v2:\n$/);
  const setup = join(dir, 'setup.sh');
  writeFileSync(setup, 'mine');
  assert.throws(install, /本地改动/);
  git(dir, 'commit', '-am', 'local');
  assert.throws(install, /本地提交/);
  git(dir, 'remote', 'set-url', 'origin', 'other');
  assert.throws(install, /不是预期/);
  assert.equal(readFileSync(setup, 'utf8'), 'mine');
});
