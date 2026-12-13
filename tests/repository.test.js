import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { githubUrl, location, openProject, pushBranch } from '../mods/gitui/repository.js';

test('push only the displayed branch to its tracked upstream and reject stale clicks', async t => {
  const cwd = mkdtempSync(join(tmpdir(), 'space push-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_ALLOW_PROTOCOL: 'file' };
  const git = (...args) => execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: 'pipe' }).trim();
  git('init', '-b', 'dev');
  git('init', '--bare', 'remote.git');
  git('remote', 'add', 'team', './remote.git');
  const commit = message => git('-c', 'user.name=test', '-c', 'user.email=test@example.org', 'commit', '--allow-empty', '-m', message);
  commit('base');
  git('push', '-u', 'team', 'dev:topic');
  git('config', 'remote.team.push', 'dev:other');
  commit('ahead');
  const exec = (cmd, args, options) => {
    assert.equal(cmd, 'git');
    assert.equal(options.cwd, cwd);
    return { code: 0, stdout: git(...args) };
  };
  const push = () => pushBranch({ cwd }, 'dev', exec);
  await push();
  assert.equal(git('--git-dir=remote.git', 'for-each-ref', '--format=%(refname) %(objectname)'),
    'refs/heads/topic ' + git('rev-parse', 'HEAD'));
  git('switch', '-c', 'different');
  await assert.rejects(push(), /分支已变更/);
  await assert.rejects(pushBranch({ cwd }, 'different', exec), /未设置远端上游/);
});

function remotes(entries) {
  return (_, args) => {
    const name = args.at(-1);
    if (name === 'remote') return { code: 0, stdout: Object.keys(entries).join('\n') };
    assert.deepEqual(args.slice(2), ['remote', 'get-url', '--all', '--', name]);
    return { code: 0, stdout: entries[name] };
  };
}

test('GitHub prefers origin, checking every fetch URL and dropping credentials', async () => {
  const exec = remotes({
    backup: 'git@github.com:team/backup.git',
    origin: 'https://gitlab.com/team/app.git\nhttps://user:token@github.com/user/my.repo.git\n',
  });
  assert.equal(await githubUrl({ cwd: '/src' }, exec), 'https://github.com/user/my.repo');
});

test('SSH checks other remotes when origin is not on GitHub', async () => {
  const exec = remotes({
    origin: 'https://github.com.example.org/alice/app.git',
    upstream: 'ssh://git@ssh.github.com:443/team/app.git',
  });
  const hc = args => {
    assert.deepEqual(args.slice(0, 5), ['exec', '--on', 'mac', '--', 'git']);
    return exec('git', args.slice(5));
  };
  assert.equal(await githubUrl({ cwd: '/src', on: 'mac' }, null, hc), 'https://github.com/team/app');
});

test('GitHub normalizes SSH shorthand and Git URLs', async () => {
  for (const origin of ['git@github.com:user/app.git', 'git://GitHub.com/user/app/'])
    assert.equal(await githubUrl({ cwd: '/src' }, remotes({ origin })), 'https://github.com/user/app');
});

test('GitHub stays closed without a valid GitHub fetch URL', async () => {
  assert.equal(await githubUrl({}), null);
  assert.equal(await githubUrl({ cwd: '/src' }, () => ({ code: 128 })), null);
  assert.equal(await githubUrl({ cwd: '/src' }, remotes({})), null);
  for (const origin of [
    'git@gitlab.com:user/repo.git', 'https://ssh.github.com/user/app', 'ftp://github.com/user/app',
    'https://github.com/user/app/issues', 'git@github.com:user/...git', 'git@github.com:user/' + 'a'.repeat(101),
  ]) assert.equal(await githubUrl({ cwd: '/src' }, remotes({ origin })), null);
});

test('Explorer opens the local directory and falls back to Finder when unavailable', async () => {
  const cwd = '/new repo/src';
  const calls = [];
  const exec = (cmd, args) => {
    calls.push([cmd, args]);
    return { code: calls.length === 2 ? 1 : 0 };
  };
  await openProject('explorer', { cwd }, exec);
  assert.deepEqual(calls, [['/usr/bin/open', ['-a', 'Explorer', cwd]]]);
  await openProject('explorer', { cwd }, exec);
  assert.deepEqual(calls.slice(1), [
    ['/usr/bin/open', ['-a', 'Explorer', cwd]],
    ['/usr/bin/open', ['-a', 'Finder', cwd]],
  ]);
});

test('Explorer opens the SSH target and never sends its URL to Finder', async () => {
  const target = location({}, { terminal: 'mac/t1', cwd: '/repo a/#1%' }, []);
  const hc = args => {
    assert.deepEqual(args, ['machine', 'ls', '--json']);
    return { code: 0, stdout: JSON.stringify({ machines: [{ name: 'mac', target: 'me@work' }] }) };
  };
  for (const code of [0, 1]) {
    const calls = [];
    await openProject('explorer', target, (_, args) => {
      calls.push(args);
      return { code: args[1] === 'Explorer' ? code : 0 };
    }, hc);
    assert.deepEqual(calls[0], ['-a', 'Explorer', 'ssh://me@work/repo%20a/%231%25']);
    assert.deepEqual(calls.slice(1), code ? [['-a', 'Finder']] : []);
  }
});

test('Windows and Linux use local launchers for the same four toolbar actions', async () => {
  for (const platform of ['windows', 'linux']) {
    const cwd = platform === 'windows' ? 'C:\\my repo' : '/my repo';
    const calls = [];
    const exec = (cmd, args) => {
      calls.push([cmd, ...args]);
      return { code: 0, stdout: cwd + '\r\n' };
    };
    for (const app of ['gitui', 'vscode', 'zed', 'explorer'])
      await openProject(app, location({}, { cwd }, [], platform), exec);
    assert.deepEqual(calls, [
      ['git', '-C', cwd, 'rev-parse', '--show-toplevel'],
      ['gitui-launcher', cwd], ['code', cwd], ['zed', cwd],
      [platform === 'windows' ? 'explorer.exe' : 'xdg-open', cwd],
    ]);
  }
});

test('GitUI resolves the focused terminal, not a stale pane or space', async () => {
  const focus = { pane: 'p', terminal: 't1', cwd: '/new repo/src' };
  const repo = location({ machine: 'mac' }, focus, [{ pane: 'p', cwd: '/gone' }]);
  const calls = [];
  await openProject('gitui', repo, (...args) => {
    calls.push(args);
    return { code: 0, stdout: '/new repo\n' };
  }, null, 'launcher');
  assert.deepEqual(calls, [
    ['/usr/bin/git', ['-C', focus.cwd, 'rev-parse', '--show-toplevel']],
    ['launcher', ['/new repo']],
  ]);
});

test('SSH queries Git through hc and launches GitUI locally', async () => {
  const repo = location({}, { terminal: 'mac/t1', cwd: '/repo a/src' }, []);
  const calls = [];
  const hc = args => {
    calls.push(args);
    const machines = [{ name: 'mac', target: 'work' }];
    return { code: 0, stdout: args[0] === 'exec' ? '/repo a\n' : JSON.stringify({ machines }) };
  };
  await openProject('gitui', repo, (...args) => {
    calls.push(args);
    return { code: 0 };
  }, hc, 'launcher');
  assert.deepEqual(calls, [
    ['exec', '--on', 'mac', '--', 'git', '-C', '/repo a/src', 'rev-parse', '--show-toplevel'],
    ['machine', 'ls', '--json'],
    ['launcher', ['ssh://work/repo%20a']],
  ]);
});
