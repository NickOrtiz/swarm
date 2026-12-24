// Iris's and Void's natural voices in the real app, silently (docs/DESKTOP.md, "Natural voices"). Development
// build only; needs the dev server (pnpm dev) and `pnpm voice:setup`. Under a minute; throwaway settings.
//   (cd desktop/src-tauri && cargo build) && node desktop/voice-check.mjs
import { execSync, spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const BIN = join(dirname(fileURLToPath(import.meta.url)), 'src-tauri/target/debug/mote-desktop');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (name, ok, detail = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
};
if (process.platform === 'darwin') spawn('caffeinate', ['-d', '-u', '-w', String(process.pid)], { stdio: 'ignore' });
const dir = mkdtempSync(join(tmpdir(), 'mote-voice-'));
const app = spawn(BIN, [], { env: { ...process.env, MOTE_DRIVE: '1', MOTE_QUERY: '&awake&wander=0&ears=0&silent', MOTE_VAULT_CONFIG: join(dir, 'vault') }, stdio: ['pipe', 'pipe', 'ignore'] });
const answers = new Map();
let asked = 0;
createInterface({ input: app.stdout }).on('line', (l) => {
  const m = /^DRIVE (\d+) (.*)$/.exec(l);
  if (m) answers.get(Number(m[1]))?.(m[2]);
});
async function ev(js) {
  const out = await Promise.race([new Promise((r) => { const n = ++asked; answers.set(n, r); app.stdin.write(`${n} mote ${js}\n`); }), sleep(1500).then(() => 'null')]);
  try { return JSON.parse(out); } catch { return out; }
}
async function until(js, ms = 9000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) if ((await ev(js)) === true) return true;
  return false;
}
/** The helper this app started: its process id and memory. */
const helper = () => {
  const row = execSync('ps -axo pid=,ppid=,rss=').toString().split('\n').map((l) => l.trim().split(/\s+/).map(Number)).filter(([, parent]) => parent === app.pid).sort((a, b) => b[2] - a[2])[0];
  return row && row[2] > 150_000 ? { pid: row[0], mb: Math.round(row[2] / 1024) } : null;
};
const command = (c) => ev(`(window.__swarmDesktop.command('${c}'), 1)`);
const FRONT = (who) => `window.swarm.snapshot().guest === '${who}'`;
let before = null;
try {
  if (!(await until('!!window.__swarmDesktop', 20_000))) throw new Error("the app didn't start");
  // Watches what reaches the speakers: natural clips are the only 24 kHz sound; the system's voice is counted too.
  await ev(`(window.__clips = [], window.__system = 0, (() => { const make = AudioContext.prototype.createBufferSource; AudioContext.prototype.createBufferSource = function () { const s = make.call(this), start = s.start; s.start = function (...a) { if (s.buffer?.sampleRate === 24000) window.__clips.push([Date.now(), s.buffer.duration]); return start.apply(s, a); }; return s; }; const speak = speechSynthesis.speak; speechSynthesis.speak = function (u) { window.__system++; u.volume = 0; return speak.call(speechSynthesis, u); }; })(), 1)`);
  before = await ev('[window.swarmCompanion.status().voice, window.swarmCompanion.status().natural]');
  await command('voice-on');
  await command('natural-on');
  await command('summon');
  await until("['idle', 'curious'].includes(window.swarm.snapshot().state)", 12_000);
  check('the natural voices are on', (await ev('window.swarmCompanion.status().natural')) === true);

  await command('ask');
  await sleep(5000); // about as long as typing a question
  await ev("(window.swarmCompanion.ask('talk to void'), 1)");
  check('Void comes forward', await until(FRONT('void'), 12_000));
  const front = Date.now();
  check('and speaks in the natural voice', await until('window.__clips.length > 0', 25_000), `${(((await ev('window.__clips'))[0]?.[0] - front) / 1000).toFixed(1)} s after the dots start to gather`);
  console.log(`      helper: ${helper()?.mb} MB while speaking`);
  check('to the end, then steps back', await until(`!(${FRONT('void')})`, 30_000));
  const clips = await ev('window.__clips');
  check('every sentence, none from the system voice', clips.length === 4 && (await ev('window.__system')) === 0, `${clips.length} sentences, gaps ${clips.slice(1).map((c, i) => ((c[0] - clips[i][0]) / 1000 - clips[i][1]).toFixed(2)).join(' ')} s`);

  await until("['idle', 'curious'].includes(window.swarm.snapshot().state)", 8000);
  await ev("(window.__clips = [], window.swarmCompanion.ask('talk to void'), 1)");
  await until('window.__clips.length > 0', 25_000);
  await command('privacy-stop');
  await sleep(700);
  const n = (await ev('window.__clips')).length;
  await sleep(2500);
  check('privacy stop: silence', (await ev('window.__clips')).length === n);

  await command('summon');
  await command('natural-off');
  await until("['idle', 'curious'].includes(window.swarm.snapshot().state)", 12_000);
  await ev("(window.__clips = [], window.swarmCompanion.ask('talk to void'), 1)");
  check("turned off: the system's voice", (await until('window.__system > 0', 20_000)) && (await ev('window.__clips.length')) === 0);
} catch (e) {
  check('ran through', false, String(e));
} finally {
  if (Array.isArray(before)) {
    await command(before[0] ? 'voice-on' : 'voice-off');
    await command(before[1] ? 'natural-on' : 'natural-off');
  }
  const h = helper();
  app.kill();
  await sleep(1500);
  let alive = false;
  try { if (h) alive = Boolean(process.kill(h.pid, 0)); } catch { /* gone */ }
  check('no helper left behind', !alive);
  rmSync(dir, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
