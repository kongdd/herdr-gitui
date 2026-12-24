import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

const root = resolve(import.meta.dirname, '../..');
const calls = [], notices = [];
globalThis.host = {
  appHome: () => '/herdr', notify: message => notices.push(message),
  hc(args) {
    const machines = [{ name: 'mac', target: 'work' }, { name: 'relay', via: true, target: 'relay' }];
    return { code: 0, stdout: args[0] === 'exec' ? '/home/user' : JSON.stringify({ machines }) };
  },
  exec(cmd, args, options) {
    if (cmd === 'test' || (cmd === 'sh' && options.on)) {
      const path = args.at(-1);
      const directory = options.on ? path === '/remote project/./src' || path === 'src' : path === '/directory';
      return { code: directory ? 1 : 0 };
    }
    calls.push([cmd, ...args]);
    if (cmd === 'sh' && args.includes('/no-code.R')) return { code: 127, stderr: 'code: not found' };
    return args.includes('offline') ? { code: 1, stderr: 'offline' } : { code: 0, stdout: '/cached/file' };
  },
};
registerHooks({ resolve(name, ctx, next) {
  if (name !== 'herdr') return next(name, ctx);
  return { url: 'data:text/javascript,export const {appHome,exec,hc,notify}=globalThis.host', shortCircuit: true };
} });
const { handleLink } = await import('../../mods/gitui/link.js');
const click = (raw, machine = 'mac', kind = 'file') => handleLink({
  link: { kind, raw, path: null }, source: { machine, cwd: '/remote project' },
});

test('local files default to VS Code except images; directories pass through', async () => {
  const { link_handlers } = JSON.parse(readFileSync(join(root, 'mods/gitui/mod.json'), 'utf8'));
  const matches = path => link_handlers.some(({ kind, pattern }) =>
    kind === 'file' && new RegExp(pattern).test(path));
  const cwd = '/repo with spaces/paper/code';
  const source = { machine: null, cwd: '/repo with spaces' };
  for (const [name, suffix, line, column] of [
    ['queries_48.jl', '#L15', 15], ['queries_48.R', ''],
    ['combinations.jl', '#L112', 112], ['combinations.jl', '#L84', 84],
    ['示例 #1.rs', ':12:3', 12, 3], ['Makefile', ''], ['.env', ''],
    ['report.docx', ''], ['archive.zip', ''], ['data.unknown', ''],
  ]) {
    const path = `${cwd}/${name}`;
    const raw = `paper/code/${name}${suffix}`;
    assert.ok(matches(path));
    assert.equal(await handleLink({ link: { kind: 'file', raw, path, line, column }, source }), 'handled');
    const file = 'file://' + path.split('/').map(encodeURIComponent).join('/');
    const position = `:${line ?? 1}${column ? ':' + column : ''}`;
    assert.deepEqual(calls.shift().slice(3), ['code', '--folder-uri', 'file:///repo%20with%20spaces']);
    assert.deepEqual(calls.shift().slice(3), ['code', '--reuse-window', '--file-uri', file + position, '--goto']);
  }
  for (const path of ['/a.jpg', '/a.svg', '/a.HEIF', '/a.JP2', '/a.cr3', '/directory', null]) {
    const link = { kind: 'file', raw: path ?? 'missing.jl', path };
    assert.equal(await handleLink({ link, source }), 'pass');
  }
  assert.equal(calls.length, 0);
});

test('Pi PDF page links resolve against the clicked terminal cwd', async () => {
  const raw = 'docs/subagents.pdf#page=5';
  const { link_handlers } = JSON.parse(readFileSync(join(root, 'mods/gitui/mod.json'), 'utf8'));
  assert.ok(link_handlers.some(rule => rule.kind === 'url' && new RegExp(rule.pattern).test(raw)));
  for (const link of [{ kind: 'url', raw: '管理函数表', url: raw }, { kind: 'file', raw, path: null }]) {
    assert.equal(await handleLink({ link, source: { machine: null, cwd: '/my repo' } }), 'handled');
    assert.deepEqual(calls.shift().slice(3), ['code', '--folder-uri', 'file:///my%20repo']);
    assert.deepEqual(calls.shift().slice(3), ['code', '--reuse-window', '--file-uri', 'file:///my%20repo/docs/subagents.pdf']);
  }
  assert.equal(await click('https://example.org/doc.pdf#page=5', null, 'url'), 'pass');
  assert.equal(calls.length, 0);
});

test('a missing VS Code launcher lets Herdr open the local file', async () => {
  const link = { kind: 'file', raw: './no-code.R', path: '/no-code.R' };
  assert.equal(await handleLink({ link, source: { machine: null } }), 'pass');
  assert.deepEqual(calls.shift().slice(3), ['code', link.path]);
});

test('remote links use the clicked pane, not local files, other hosts or web links', async () => {
  assert.equal(await click('./src'), 'pass');
  assert.equal(await click('~/src', 'relay'), 'pass');
  assert.equal(await click('/a.pdf', null), 'pass');
  assert.equal(await click('https://example.org/a.pdf', 'mac', 'url'), 'pass');
  assert.equal(await click('file://another/a.pdf'), 'pass');
  assert.equal(calls.length, 0);
  const script = '/herdr/mods/gitui/remote/remote-file.mjs';
  assert.equal(await click('file:///tmp/%E5%9B%BE%201.PDF#page=2'), 'handled');
  const prefix = 'vscode-remote://ssh-remote+work';
  const pdf = file => [
    ['code', '--folder-uri', prefix + '/remote%20project'],
    ['code', '--reuse-window', '--file-uri', prefix + file],
  ];
  await click('/tmp/100%20.pdf');
  await click('./report%FF.pdf');
  await click('docs/subagents.pdf#page=5', 'mac', 'url');
  assert.deepEqual(calls.splice(0).map(args => args.slice(3)), [
    ...pdf('/tmp/%E5%9B%BE%201.PDF'),
    ...pdf('/tmp/100%2520.pdf'),
    ...pdf('/remote%20project/./report%25FF.pdf'),
    ...pdf('/remote%20project/docs/subagents.pdf'),
  ]);
  await click('./results/验证图.png');
  await click('file:///tmp/%E5%9B%BE.SVG');
  await click('/photo.jp2');
  assert.deepEqual(calls.splice(0), [
    ['node', script, 'mac', '/remote project/./results/验证图.png'], ['/usr/bin/open', '-a', 'Preview', '/cached/file'],
    ['node', script, 'mac', '/tmp/图.SVG'], ['/usr/bin/open', '-a', 'Preview', '/cached/file'],
    ['node', script, 'mac', '/photo.jp2'], ['/usr/bin/open', '-a', 'Preview', '/cached/file'],
  ]);
  assert.equal(await click('/a.pdf', 'offline'), 'handled');
  assert.equal(notices.at(-1).level, 'error');
  assert.equal(calls.splice(0).length, 1);
});

test('remote files open in the clicked terminal cwd, with a notified copy for via machines', async () => {
  const prefix = 'vscode-remote://ssh-remote+work';
  assert.equal(await click('/worktree/src/main.R'), 'handled');
  assert.equal(await click('file:///docs/论文%201.typ'), 'handled');
  await handleLink({ link: { kind: 'file', raw: 'docs/README.md:12:3', line: 12, column: 3 },
    source: { machine: 'mac', space: 'clicked', cwd: '/worktree/src' } });
  await click('~/notes.markdown');
  await click('~/report.xlsx');
  await handleLink({ link: { kind: 'file', raw: 'paper/code/queries_48.jl#L15', line: 15 },
    source: { machine: 'mac', space: 'clicked', cwd: '/worktree' } });
  const opened = (folder, file) => [
    ['code', '--folder-uri', prefix + folder],
    ['code', '--reuse-window', '--file-uri', prefix + file, '--goto'],
  ];
  assert.deepEqual(calls.splice(0).map(args => args.slice(3)), [
    opened('/remote%20project', '/worktree/src/main.R:1'),
    opened('/remote%20project', `/docs/${encodeURIComponent('论文 1.typ')}:1`),
    opened('/worktree/src', '/worktree/src/docs/README.md:12:3'),
    opened('/remote%20project', '/home/user/notes.markdown:1'),
    opened('/remote%20project', '/home/user/report.xlsx:1'),
    opened('/worktree', '/worktree/paper/code/queries_48.jl:15'),
  ].flat());
  await handleLink({ link: { kind: 'file', raw: './test.R:84:3', line: 84, column: 3 },
    source: { machine: 'relay', cwd: '/repo' } });
  assert.deepEqual(calls.shift(), ['node', '/herdr/mods/gitui/remote/remote-file.mjs', 'relay', '/repo/./test.R']);
  assert.deepEqual(calls.shift().slice(3), ['code', '--goto', '/cached/file:84:3']);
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
    [join(root, 'mods/gitui/remote/remote-file.mjs'), machine, `~/${filename}`],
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
