import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { promisify } from 'node:util';

const source = join(import.meta.dirname, 'herdr-task.ts');
const data = readFileSync(source);
const hash = createHash('sha256').update(data).digest('hex');
const deploy = join(import.meta.dirname, 'deploy.sh');
const statusText = { installed: '已安装', unchanged: '已是最新版', skipped: '未检测到 Pi，跳过' };
const run = promisify(execFile);
// Otherwise hc wraps /reload in <hc from="…"> and Pi treats it as a prompt.
const { HC_TERMINAL_ID: self, ...env } = process.env;
const hc = async (...args) => JSON.parse((await run('hc', [...args, '--json'], { env, timeout: 15000 })).stdout);

async function reload({ address, turn }) {
  const screen = await hc('read', address);
  // Only an empty, recognizable Pi editor is safe to submit.
  const lines = screen.text.trimEnd().split('\n');
  const borders = lines.flatMap((line, i) => /^[─━]{8,}$/.test(line.trim()) ? [i] : []);
  const [top, bottom] = borders.slice(-2);
  if (!screen.complete || bottom !== top + 2 || lines[top + 1].trim()) return false;
  const t = await hc('get', address);
  if (t.state !== 'live' || t.turn !== turn || t.status?.app !== 'pi' || t.status.state !== 'idle') return false;
  // hc cannot guard Done sessions at send time.
  await hc('send', '--if', 'idle', address, '/reload');
  return true;
}

function deployExtension(machine) {
  const options = { env, timeout: 15000 };
  if (!machine) return run('sh', [deploy, hash, source], options);

  const script = readFileSync(deploy, 'utf8');
  const args = ['exec', '--on', machine, '-i', '--', 'sh', '-c', script, 'herdr-task', hash];
  const task = run('hc', args, options);
  task.child.stdin.on('error', () => {}); // Early exits are reported by execFile.
  task.child.stdin.end(data);
  return task;
}

async function install(machine) {
  const { stdout } = await deployExtension(machine);
  const status = stdout.trim();
  if (!Object.hasOwn(statusText, status)) throw Error(`未知安装状态：${status}`);
  console.log(`${machine || '本机'}：${statusText[status]}`);
  if (status !== 'installed') return;

  const { terminals } = await hc('ls');
  const targets = terminals.filter(t => t.agent === 'pi' && t.state === 'live' &&
    (machine ? t.address.startsWith(`${machine}/`) : !t.address.includes('/')));
  await Promise.all(targets.map(async t => {
    try {
      if (t.address !== self && t.status === 'idle' && await reload(t)) {
        console.log(`${t.address}：已发送 /reload`);
        return;
      }
    } catch (e) { console.error(`${t.address}：${e.stderr || e.message}`); }
    console.log(`${t.address}：请在空闲时执行 /reload`);
  }));
}

async function main(args) {
  const help = '用法：./install.sh [herdr | --pi | --remote <机器名|all>]';
  if (args.length === 1 && ['-h', '--help'].includes(args[0])) return console.log(help);
  if (args.length === 1 && args[0] === '--pi') return install('');
  if (args.length && (args.length !== 2 || args[0] !== '--remote' || !args[1])) throw Error(help);
  const ui = args.length ? null : createInterface({ input: process.stdin, output: process.stdout });
  let targets;
  try {
    if (ui) {
      console.log('Pi 摘要向 Herdr 客户端显示消息首行。安装后仅自动重载处于 Idle 且无草稿的 Pi。');
      if (/^y(es)?$/i.test((await ui.question('安装本机 Pi 消息摘要？[y/N] ')).trim())) await install('');
    }
    const { machines } = await hc('machine', 'ls');
    const connected = machines.filter(m => m.state === 'connected').map(m => m.name);
    if (ui && !connected.length) return;
    const name = args[1] ?? (await ui.question(`同步 Pi 摘要到远端（${connected.join(', ')} / all，回车跳过）：`)).trim();
    if (!name) return;
    if (name !== 'all' && !connected.includes(name)) throw Error(`机器未连接：${name}`);
    targets = name === 'all' ? connected : [name];
  } finally { ui?.close(); }
  await Promise.all(targets.map(machine => install(machine).catch(e => {
    console.error(`${machine}：${e.stderr || e.message}`);
    process.exitCode = 1;
  })));
}

main(process.argv.slice(2)).catch(e => {
  console.error(e.stderr || e.message);
  process.exitCode = 1;
});
