// Measures the menu bar app's CPU and memory with Mote summoned (docs/DESKTOP.md), the way the spike did:
//   CPU    = CPU time of the app and the WebKit processes that appeared with it / wall time (% of one core)
//   memory = macOS `footprint` summary across those processes
// For each scenario and renderer it launches the app (MOTE_SUMMON=1, MOTE_QUERY for page options),
// lets it settle, measures, and quits it. Runs alternate, so slow drift in the machine's load is shared.
//
//   node desktop/measure.mjs [path to app binary] [runs]
//     default binary: the release Mote.app (run `pnpm desktop:build` first); the debug build
//     (desktop/src-tauri/target/debug/mote-desktop) needs `pnpm dev` running.
import { execFileSync, spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const BIN = process.argv[2] || join(here, 'src-tauri/target/release/bundle/macos/Mote.app/Contents/MacOS/mote-desktop');
const RUNS = Number(process.argv[3] ?? 2);
const SETTLE_S = Number(process.env.SETTLE_S || 20);
const MEASURE_S = Number(process.env.MEASURE_S || 30);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sh = (cmd, args) => {
  try {
    return execFileSync(cmd, args, { stdio: ['ignore', 'pipe', 'ignore'] }).toString();
  } catch {
    return '';
  }
};
const pgrep = (pattern) => sh('pgrep', ['-f', pattern]).split('\n').filter(Boolean).map(Number);
const cpuSeconds = (pid) => {
  const l = sh('ps', ['-o', 'time=', '-p', String(pid)]).trim();
  return l ? l.replace('-', ':').split(':').map(Number).reduce((acc, v) => acc * 60 + v, 0) : 0;
};
const footprintMB = (pids) => {
  const m = sh('footprint', pids.flatMap((p) => ['-p', String(p)])).match(/Summary Footprint:\s*([\d.]+)\s*(KB|MB|GB)/);
  return m ? Number(m[1]) * { KB: 1 / 1024, MB: 1, GB: 1024 }[m[2]] : NaN;
};
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

const SCENARIOS = [
  { name: 'summoned, idle', query: '&wander=0&awake' },
  { name: 'summoned, wandering', query: '&wander=quick' },
];
const RENDERERS = [
  { name: 'WebGL', query: '' },
  { name: 'Canvas 2D', query: '&renderer=canvas' },
];

const results = new Map();
for (let run = 1; run <= RUNS; run++) {
  for (const s of SCENARIOS) {
    for (const r of RENDERERS) {
      const before = new Set(pgrep('com.apple.WebKit'));
      const app = spawn(BIN, [], { env: { ...process.env, MOTE_SUMMON: '1', MOTE_QUERY: s.query + r.query }, stdio: 'ignore' });
      await sleep(SETTLE_S * 1000);
      const pids = [app.pid, ...pgrep('com.apple.WebKit').filter((p) => !before.has(p))];
      const t0 = pids.map(cpuSeconds);
      await sleep(MEASURE_S * 1000);
      const per = pids.map((p, i) => ((cpuSeconds(p) - t0[i]) / MEASURE_S) * 100);
      const cpu = per.reduce((a, b) => a + b, 0);
      const mem = footprintMB(pids);
      const key = `${s.name} · ${r.name}`;
      results.set(key, [...(results.get(key) ?? []), { cpu, mem }]);
      console.log(`run ${run}  ${key.padEnd(34)} cpu ${cpu.toFixed(1).padStart(5)}%  mem ${mem.toFixed(0)} MB  (load ${sh('sysctl', ['-n', 'vm.loadavg']).trim()})`);
      app.kill();
      await sleep(3000);
    }
  }
}
console.log('\nmedians');
for (const [key, rs] of results) console.log(`  ${key.padEnd(34)} cpu ${median(rs.map((x) => x.cpu)).toFixed(1).padStart(5)}%  mem ${median(rs.map((x) => x.mem)).toFixed(0)} MB`);
