// Measures the Electron and Tauri spike shells the same way (docs/spikes/DESKTOP.md):
// for each scenario, launch the shell on a companion URL, let it settle, then over 30 s take
//   CPU    = CPU time used by every process of the shell / wall time (% of one core)
//   memory = macOS `footprint` summary across those processes (what Activity Monitor shows)
// Tauri draws with the system WebKit, whose helper processes (WebContent, GPU, Networking) are not
// children of the app; the WebKit processes that appear after launch are counted as the shell's.
//
//   node spikes/measure-shells.mjs [electron|tauri ...]    (needs `pnpm dev` running)
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const BASE = process.env.SWARM_URL || 'http://127.0.0.1:5173';
const SETTLE_S = Number(process.env.SETTLE_S || 15);
const MEASURE_S = Number(process.env.MEASURE_S || 30);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sh = (cmd, args) => {
  try {
    return execFileSync(cmd, args, { stdio: ['ignore', 'pipe', 'ignore'] }).toString();
  } catch {
    return '';
  }
};

const SCENARIOS = [
  { name: 'summoned, idle', query: '?transparent&wander=0' },
  { name: 'summoned, wandering', query: '?transparent&wander=quick' },
  { name: 'dismissed', query: '?transparent&wander=0&dismissed' },
];

const SHELLS = {
  electron: {
    launch: (url) =>
      spawn(join(here, 'desktop-electron/node_modules/.bin/electron'), ['.'], {
        cwd: join(here, 'desktop-electron'),
        env: { ...process.env, SWARM_START: url },
        stdio: 'ignore',
      }),
    pids: () => pgrep('desktop-electron/node_modules/electron/dist'),
  },
  tauri: {
    launch: (url) =>
      spawn(join(here, 'desktop-tauri/src-tauri/target/debug/swarm-desktop-spike-tauri'), [], {
        env: { ...process.env, SWARM_START: url },
        stdio: ['ignore', 'pipe', 'ignore'],
      }),
    pids: (webkitBefore) => [
      ...pgrep('desktop-tauri/src-tauri/target/debug/swarm-desktop-spike-tauri'),
      ...webkit().filter((p) => !webkitBefore.includes(p)),
    ],
  },
};

function pgrep(pattern) {
  return sh('pgrep', ['-f', pattern]).split('\n').filter(Boolean).map(Number);
}

function webkit() {
  return sh('pgrep', ['-f', 'com.apple.WebKit']).split('\n').filter(Boolean).map(Number);
}

/** Total CPU seconds used so far by these processes (ps TIME: [[dd-]hh:]mm:ss.ss). */
function cpuSeconds(pids) {
  if (!pids.length) return 0;
  return sh('ps', ['-o', 'time=', '-p', pids.join(',')])
    .split('\n')
    .filter((l) => l.trim())
    .map((t) => {
      const parts = t.trim().split(':').map(Number);
      return parts.reduce((a, v) => a * 60 + v, 0);
    })
    .reduce((a, b) => a + b, 0);
}

function footprintMB(pids) {
  if (!pids.length) return null;
  const out = sh('footprint', pids.flatMap((p) => ['-p', String(p)]));
  const m = out.match(/Summary Footprint:\s*([\d.]+)\s*(KB|MB|GB)/) || out.match(/^\s*([\d.]+)\s*(KB|MB|GB)\s.*TOTAL/m);
  if (!m) return null;
  const v = Number(m[1]);
  return Math.round(m[2] === 'GB' ? v * 1024 : m[2] === 'KB' ? v / 1024 : v);
}

async function measure(shellName, scenario) {
  const shell = SHELLS[shellName];
  const before = webkit();
  const child = shell.launch(`${BASE}/companion.html${scenario.query}`);
  let probe = null;
  child.stdout?.on('data', (d) => {
    const line = String(d).split('\n').find((l) => l.startsWith('PROBE '));
    if (line) probe = JSON.parse(line.slice(6));
  });
  await sleep(SETTLE_S * 1000);
  const pids = shell.pids(before);
  const cpu0 = cpuSeconds(pids);
  const t0 = Date.now();
  const mem = [];
  for (let i = 0; i < MEASURE_S / 10; i++) {
    await sleep(10_000);
    mem.push(footprintMB(pids));
  }
  const cpu = ((cpuSeconds(pids) - cpu0) / ((Date.now() - t0) / 1000)) * 100;
  child.kill();
  for (const p of pids) {
    try {
      process.kill(p);
    } catch {}
  }
  await sleep(3000);
  const ok = mem.filter((v) => v !== null);
  return {
    shell: shellName,
    scenario: scenario.name,
    processes: pids.length,
    cpuPercent: Math.round(cpu * 10) / 10,
    memoryMB: ok.length ? Math.round(ok.reduce((a, b) => a + b, 0) / ok.length) : null,
    ...(probe ? { probe } : {}),
  };
}

const which = process.argv.slice(2).length ? process.argv.slice(2) : ['electron', 'tauri'];
const results = [];
for (const shellName of which) {
  for (const scenario of SCENARIOS) {
    const r = await measure(shellName, scenario);
    console.log(JSON.stringify(r));
    results.push(r);
  }
}
const load = sh('sysctl', ['-n', 'vm.loadavg']).trim();
mkdirSync(join(here, 'reports'), { recursive: true });
const file = join(here, 'reports', `shells-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
writeFileSync(file, JSON.stringify({ when: new Date().toISOString(), loadavg: load, settleS: SETTLE_S, measureS: MEASURE_S, results }, null, 2));
console.log('load average', load, '\nwritten', file);
