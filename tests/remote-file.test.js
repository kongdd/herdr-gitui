import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

const root = resolve(import.meta.dirname, '..');
const calls = [], notices = [];
globalThis.host = {
  appHome: () => '/herdr', notify: message => notices.push(message),
  spaces: () => [
    { id: 'active', active: true, machine: 'mac', folder: '/wrong space' },
    { id: 'clicked', machine: 'mac', folder: '/worktree/docs' },
  ],
  hc(args) {
    const machines = [{ name: 'mac', target: 'work' }, { name: 'relay', via: true, target: 'relay' }];
    return { code: 0, stdout: args[0] === 'exec' ? '/home/user' : JSON.stringify({ machines }) };
  },
  exec(cmd, args, options) {
    calls.push([cmd, ...args, ...(cmd === 'git' ? [options.on] : [])]);
    if (cmd === 'git') return args[1] === '/worktree/docs' ? { code: 0, stdout: '/worktree\n' } : { code: 1 };
    return args.includes('offline') ? { code: 1, stderr: 'offline' } : { code: 0, stdout: '/cached/file' };
  },
};
registerHooks({ resolve(name, ctx, next) {
  if (name !== 'herdr') return next(name, ctx);
  return { url: 'data:text/javascript,export const {appHome,exec,hc,notify,spaces}=globalThis.host', shortCircuit: true };
} });
const { handleLink } = await import('../mods/gitui/link.js');
const click = (raw, machine = 'mac', kind = 'file') => handleLink({
  link: { kind, raw, path: null }, source: { machine, cwd: '/remote project' },
});

test('remote links use the clicked pane, not local files, other hosts or web links', async () => {
  assert.equal(await click('/a.pdf', null), 'pass');
  assert.equal(await click('https://example.org/a.pdf', 'mac', 'url'), 'pass');
  assert.equal(await click('file://another/a.pdf'), 'pass');
  assert.equal(await click('/a.sh'), 'pass');
  assert.equal(calls.length, 0);
  const script = '/herdr/mods/gitui/remote-file.mjs';
  assert.equal(await click('file:///tmp/%E5%9B%BE%201.PDF#page=2'), 'handled');
  await click('./results/验证图.png');
  await click('file:///tmp/%E5%9B%BE.SVG');
  await click('/tmp/100%20.pdf');
  await click('./report%FF.pdf');
  await click('~/report.xlsx');
  assert.deepEqual(calls.splice(0), [
    ['node', script, 'mac', '/tmp/图 1.PDF'], ['/usr/bin/open', '-a', 'Preview', '/cached/file'],
    ['node', script, 'mac', '/remote project/./results/验证图.png'], ['/usr/bin/open', '-a', 'Preview', '/cached/file'],
    ['node', script, 'mac', '/tmp/图.SVG'], ['/usr/bin/open', '-a', 'Preview', '/cached/file'],
    ['node', script, 'mac', '/tmp/100%20.pdf'], ['/usr/bin/open', '-a', 'Preview', '/cached/file'],
    ['node', script, 'mac', '/remote project/./report%FF.pdf'], ['/usr/bin/open', '-a', 'Preview', '/cached/file'],
    ['node', script, 'mac', '~/report.xlsx'], ['/usr/bin/open', '/cached/file'],
  ]);
  assert.equal(await click('/a.pdf', 'offline'), 'handled');
  assert.equal(notices.at(-1).level, 'error');
  assert.equal(calls.splice(0).length, 1);
});

test('Typst and Markdown open in the clicked worktree, with a notified copy for via machines', async () => {
  const prefix = 'vscode-remote://ssh-remote+work';
  assert.equal(await click('file:///docs/论文%201.typ'), 'handled');
  await handleLink({ link: { kind: 'file', raw: 'docs/README.md:12:3', line: 12, column: 3 },
    source: { machine: 'mac', space: 'clicked', cwd: '/worktree/src' } });
  await click('~/notes.markdown');
  const opened = (folder, file) => ['code', '--folder-uri', prefix + folder, '--file-uri', prefix + file, '--goto'];
  assert.deepEqual(calls.splice(0).map(args => args[0] === 'sh' ? args.slice(3) : args), [
    ['git', '-C', '/remote project', 'rev-parse', '--show-toplevel', 'mac'],
    opened('/remote%20project', `/docs/${encodeURIComponent('论文 1.typ')}:1`),
    ['git', '-C', '/worktree/docs', 'rev-parse', '--show-toplevel', 'mac'],
    opened('/worktree', '/worktree/src/docs/README.md:12:3'),
    ['git', '-C', '/remote project', 'rev-parse', '--show-toplevel', 'mac'],
    opened('/remote%20project', '/home/user/notes.markdown:1'),
  ]);
  await click('/notes.MD', 'relay');
  assert.deepEqual(calls.splice(0), [
    ['node', '/herdr/mods/gitui/remote-file.mjs', 'relay', '/notes.MD'], ['/usr/bin/open', '-a', 'Visual Studio Code', '/cached/file'],
  ]);
  assert.match(notices.at(-1).body, /本地副本/);
});

test('hc transfers binary chunks, caches by machine and content, and rejects truncated data', t => {
  const home = mkdtempSync(join(tmpdir(), 'herdr-file-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  writeFileSync(join(home, 'hc'), `#!/bin/sh
set -eu
[ "$1" = exec ] && [ "$2" = --on ] && [ "$4" = -- ] || exit 2
shift 4
if [ "$6" != info ]; then
  echo "$6" >> "$HOME/chunks"
  if [ -n "\${TRUNCATE:-}" ]; then printf bad; exit 0; fi
fi
exec "$@"
`, { mode: 0o700 });
  const name = "论文 '$(exit 1)' ①.pdf";
  const src = join(home, name);
  const run = (machine, extra, filename = name) => execFileSync(process.execPath,
    [join(root, 'mods/gitui/remote-file.mjs'), machine, `~/${filename}`],
    { env: { ...process.env, HOME: home, PATH: `${home}:${process.env.PATH}`, ...extra }, encoding: 'utf8', stdio: 'pipe' }).trim();
  const data = Buffer.alloc(8 * 1024 * 1024 + 1, 0xff);
  data[0] = 0;
  writeFileSync(src, data);
  const cached = run('one');
  assert.deepEqual(readFileSync(cached), data);
  assert.equal(run('one'), cached);
  assert.equal(readFileSync(join(home, 'chunks'), 'utf8'), '0\n8\n');
  writeFileSync(src, 'updated');
  assert.throws(() => run('one', { TRUNCATE: '1' }), /传输不完整/);
  const updated = run('one');
  assert.notEqual(updated, cached);
  assert.equal(readFileSync(updated, 'utf8'), 'updated');
  assert.notEqual(run('two'), updated);
  writeFileSync(updated, 'local edits');
  assert.throws(() => run('one'), /缓存副本已修改/);
  assert.equal(readFileSync(updated, 'utf8'), 'local edits');

  const chunks = readFileSync(join(home, 'chunks'), 'utf8');
  for (const filename of ['empty.md', 'empty.typ']) {
    writeFileSync(join(home, filename), '');
    const empty = run('one', {}, filename);
    assert.equal(readFileSync(empty).length, 0);
    assert.equal(run('one', {}, filename), empty);
  }
  assert.equal(readFileSync(join(home, 'chunks'), 'utf8'), chunks);

  if (process.platform === 'darwin') {
    const svg = '图表.svg';
    writeFileSync(join(home, svg), readFileSync(join(root, 'mods/gitui/assets/terminal.svg')));
    const png = run('one', {}, svg);
    assert.ok(png.endsWith('.svg.png'));
    assert.equal(readFileSync(png).subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    assert.equal(run('one', {}, svg), png);
  }
});
