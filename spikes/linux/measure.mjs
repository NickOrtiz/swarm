// L1 measurement on Linux (docs/spikes/LINUX.md): Mote's CPU, memory and battery draw, the way
// desktop/measure.mjs does it on macOS, from /proc and /sys instead of ps and footprint.
//
//   CPU     = CPU time of the app and every process under it (WebKitGTK's web and network processes)
//             / wall time, as % of one core
//   memory  = sum of PSS (/proc/<pid>/smaps_rollup): each shared page counted once
//   battery = average power_now (or current_now × voltage_now) while discharging, in watts, against a
//             baseline with Mote not running. Unplug the charger for these numbers to mean anything.
//
//   node spikes/linux/measure.mjs <app binary> [runs]      (prints a markdown table)
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';

const BIN = process.argv[2];
const RUNS = Number(process.argv[3] ?? 1);
const SETTLE_S = Number(process.env.SETTLE_S || 20);
const MEASURE_S = Number(process.env.MEASURE_S || 30);
if (!BIN || !existsSync(BIN)) {
  console.error('usage: node spikes/linux/measure.mjs <app binary> [runs]');
  process.exit(2);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TICK = Number(execFileSync('getconf', ['CLK_TCK']).toString().trim()) || 100;
const read = (p) => {
  try {
    return readFileSync(p, 'utf8');
  } catch {
    return '';
  }
};

/** pid → { ppid, ticks } for every process we can read. */
function processes() {
  const out = new Map();
  for (const d of readdirSync('/proc')) {
    if (!/^\d+$/.test(d)) continue;
    const stat = read(`/proc/${d}/stat`);
    const close = stat.lastIndexOf(')');
    if (close < 0) continue;
    const f = stat.slice(close + 2).split(' '); // fields from 3 (state) on
    out.set(Number(d), { ppid: Number(f[1]), ticks: Number(f[11]) + Number(f[12]) });
  }
  return out;
}
/** The app and everything under it. */
function tree(root) {
  const all = processes();
  const pids = new Set([root]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const [pid, p] of all) if (!pids.has(pid) && pids.has(p.ppid)) pids.add(pid), (grew = true);
  }
  return [...pids];
}
const ticks = (pids) => {
  const all = processes();
  return pids.reduce((sum, p) => sum + (all.get(p)?.ticks ?? 0), 0);
};
const pssMB = (pids) => pids.reduce((sum, p) => sum + Number(read(`/proc/${p}/smaps_rollup`).match(/^Pss:\s+(\d+)/m)?.[1] ?? 0), 0) / 1024;

const battery = readdirSync('/sys/class/power_supply').find((d) => d.startsWith('BAT'));
const bat = (f) => read(`/sys/class/power_supply/${battery}/${f}`).trim();
const watts = () => {
  if (!battery || bat('status') !== 'Discharging') return null;
  if (bat('power_now')) return Number(bat('power_now')) / 1e6;
  if (bat('current_now') && bat('voltage_now')) return (Number(bat('current_now')) * Number(bat('voltage_now'))) / 1e12;
  return null;
};
async function averageWatts(seconds) {
  const xs = [];
  for (let i = 0; i < seconds; i++) {
    const w = watts();
    if (w !== null) xs.push(w);
    await sleep(1000);
  }
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
}

const SCENARIOS = [
  { name: 'summoned, idle (WebGL)', query: '&wander=0&awake' },
  { name: 'summoned, idle (Canvas 2D)', query: '&wander=0&awake&renderer=canvas' },
  { name: 'summoned, wandering (WebGL)', query: '&wander=quick' },
  { name: 'dismissed', query: '&wander=0', dismissed: true },
];

const rows = [];
for (let run = 1; run <= RUNS; run++) {
  // Baseline: the machine without Mote, for the battery comparison.
  await sleep(5000);
  rows.push({ run, name: 'baseline (Mote not running)', cpu: null, mem: null, w: await averageWatts(MEASURE_S) });
  for (const s of SCENARIOS) {
    const env = { ...process.env, MOTE_QUERY: s.query };
    if (!s.dismissed) env.MOTE_SUMMON = '1';
    const app = spawn(BIN, [], { env, stdio: 'ignore' });
    await sleep(SETTLE_S * 1000);
    const pids = tree(app.pid);
    const t0 = ticks(pids);
    const w = await averageWatts(MEASURE_S);
    const cpu = (((ticks(pids) - t0) / TICK) / MEASURE_S) * 100;
    rows.push({ run, name: s.name, cpu, mem: pssMB(pids), w, procs: pids.length });
    app.kill();
    await sleep(3000);
    console.error(`run ${run}: ${s.name} done`);
  }
}

const fmt = (v, d = 1, unit = '') => (v === null || v === undefined || Number.isNaN(v) ? '—' : `${v.toFixed(d)}${unit}`);
console.log(`Settle ${SETTLE_S} s, measure ${MEASURE_S} s, ${RUNS} run(s). Battery: ${battery ? `${battery}, ${bat('status')}` : 'none found'}.\n`);
console.log('| Run | Scenario | CPU (% of a core) | Memory (PSS) | Power | Processes |');
console.log('|---|---|---|---|---|---|');
for (const r of rows) console.log(`| ${r.run} | ${r.name} | ${fmt(r.cpu, 1, '%')} | ${fmt(r.mem, 0, ' MB')} | ${fmt(r.w, 2, ' W')} | ${r.procs ?? '—'} |`);
