import assert from 'node:assert/strict';
import { test } from 'node:test';
import { location, openProject } from '../mods/gitui/repository.js';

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

test('Explorer never passes a remote path to a local file manager', async () => {
  const calls = [];
  await openProject('explorer', { on: 'mac', cwd: '/remote' }, (_, args) => {
    calls.push(args);
    return { code: args[1] === 'Explorer' ? 1 : 0 };
  });
  assert.deepEqual(calls, [['-a', 'Explorer'], ['-a', 'Finder']]);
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
