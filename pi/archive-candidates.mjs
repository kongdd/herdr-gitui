import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { archiveSuggestions } from '../mods/gitui/agents/archive.js';
import { piChildren, piSnapshot } from '../mods/gitui/agents/pi-children.js';

const owner = process.argv[2] || process.env.HC_TERMINAL_ID;
const home = process.env.HERDR_APP_HOME || join(homedir(), '.config', 'herdr-app');
try {
  if (!owner || owner.startsWith('-')) throw new Error('请指定 Pi 终端：npm run -s archive:list -- t10q');
  const terminal = JSON.parse(execFileSync('hc', ['get', owner, '--json'], { encoding: 'utf8' }));
  const snapshot = piSnapshot(terminal);
  const tasks = piChildren(terminal, new Map(), snapshot);
  const state = JSON.parse(readFileSync(join(home, 'shared.json'), 'utf8'));
  const rows = archiveSuggestions(snapshot, tasks, key => state[key]);
  if (!rows) throw new Error('没有完整的 Pi 成员快照，无法判断。');
  console.log(`${terminal.address} · 建议归档 ${rows.length} 人`);
  for (const row of rows) console.log(`#${row.n} ${row.member || row.agent}`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
