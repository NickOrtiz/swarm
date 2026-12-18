// M9.1's 8-hour stability check (docs/DESKTOP.md): the release Mote.app summoned and wandering for hours,
// with summon / dismiss / privacy stop cycles along the way (the app's MOTE_SOAK mode), sampled every
// minute. Writes a CSV of samples and a pass/fail summary to desktop/soak-results/.
//
//   caffeinate -dimsu node desktop/soak.mjs            (8 hours; caffeinate keeps the Mac and display awake)
//   SOAK_HOURS=0.1 node desktop/soak.mjs               (a 6-minute trial of the setup)
//
// Close Safari and Mail first: Mote's WebKit processes are told apart from others only by when they
// appeared, so another WebKit app starting during the soak could be miscounted (it is logged if so).
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const BIN = process.env.SOAK_BIN || join(here, 'src-tauri/target/release/bundle/macos/Mote.app/Contents/MacOS/mote-desktop');
const HOURS = Number(process.env.SOAK_HOURS || 8);
const SAMPLE_S = Number(process.env.SOAK_SAMPLE_S || 60);
const CYCLE_MIN = Number(process.env.SOAK_CYCLE_MIN || (HOURS < 0.5 ? 1 : 20));
const OUT = join(here, 'soak-results');
const d = new Date();
const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sh = (cmd, args) => {
  try {
    return execFileSync(cmd, args, { stdio: ['ignore', 'pipe', 'ignore'] }).toString();
  } catch {
    return '';
  }
};
const pgrep = (pattern) => sh('pgrep', ['-f', pattern]).split('\n').filter(Boolean).map(Number);
const alive = (pid) => sh('ps', ['-o', 'pid=', '-p', String(pid)]).trim() !== '';
const cpuSeconds = (pid) => {
  const l = sh('ps', ['-o', 'time=', '-p', String(pid)]).trim();
  return l ? l.replace('-', ':').split(':').map(Number).reduce((acc, v) => acc * 60 + v, 0) : 0;
};
const footprintMB = (pids) => {
  const m = sh('footprint', pids.flatMap((p) => ['-p', String(p)])).match(/Summary Footprint:\s*([\d.]+)\s*(KB|MB|GB)/);
  return m ? Number(m[1]) * { KB: 1 / 1024, MB: 1, GB: 1024 }[m[2]] : NaN;
};
const median = (xs) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] : NaN);
/** Least-squares slope of y over x. */
const slope = (xs, ys) => {
  const n = xs.length;
  if (n < 2) return NaN;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) (num += (xs[i] - mx) * (ys[i] - my)), (den += (xs[i] - mx) ** 2);
  return den ? num / den : NaN;
};

mkdirSync(OUT, { recursive: true });
const before = new Set(pgrep('com.apple.WebKit'));
const app = spawn(BIN, [], { env: { ...process.env, MOTE_SUMMON: '1', MOTE_QUERY: '&wander=quick', MOTE_SOAK: String(CYCLE_MIN) }, stdio: ['ignore', 'pipe', 'pipe'] });
const cycles = [];
const events = [];
let exited = null;
app.stdout.on('data', (d) => {
  for (const line of d.toString().split('\n')) {
    const m = line.match(/^SOAK cycle=(\d+) windows_ok=(\w+) status=(.*)$/);
    if (!m) continue;
    let status = null;
    try {
      status = JSON.parse(JSON.parse(m[3]));
    } catch {}
    cycles.push({ cycle: Number(m[1]), ok: m[2] === 'true' && status?.summoned === true && status?.stopped === false, status });
    console.log(`cycle ${m[1]}: ${cycles.at(-1).ok ? 'ok' : 'PROBLEM'} ${m[3]}`);
  }
});
app.on('exit', (code, signal) => (exited = { code, signal, atMin: (Date.now() - t0) / 60000 }));

const t0 = Date.now();
await sleep(30_000);
let web = pgrep('com.apple.WebKit').filter((p) => !before.has(p));
events.push(`start: app pid ${app.pid}, ${web.length} WebKit processes`);
const samples = [];
let last = { t: Date.now(), cpu: [app.pid, ...web].reduce((s, p) => s + cpuSeconds(p), 0) };
const end = t0 + HOURS * 3600_000;
while (Date.now() < end && !exited) {
  await sleep(SAMPLE_S * 1000);
  if (exited) break;
  // A WebKit process gone means the page's process restarted: note it, and adopt any new ones.
  const gone = web.filter((p) => !alive(p));
  if (gone.length) {
    const known = new Set([...before, ...web]);
    const fresh = pgrep('com.apple.WebKit').filter((p) => !known.has(p));
    events.push(`${((Date.now() - t0) / 60000).toFixed(0)} min: WebKit process(es) ${gone.join(',')} gone; adopted ${fresh.join(',') || 'none'}`);
    web = [...web.filter((p) => !gone.includes(p)), ...fresh];
  }
  const pids = [app.pid, ...web];
  const now = Date.now();
  const cpu = pids.reduce((s, p) => s + cpuSeconds(p), 0);
  const sample = { min: (now - t0) / 60000, cpu: ((cpu - last.cpu) / ((now - last.t) / 1000)) * 100, mem: footprintMB(pids), procs: pids.length };
  last = { t: now, cpu };
  samples.push(sample);
  if (samples.length % 10 === 1) console.log(`${sample.min.toFixed(0)} min: cpu ${sample.cpu.toFixed(1)}%  mem ${sample.mem.toFixed(0)} MB  procs ${sample.procs}`);
}
if (!exited) app.kill();

// Summary: skip the first hour (caches warm up) when there is more than that, then look for growth.
const warm = HOURS >= 2 ? 60 : 0;
const steady = samples.filter((s) => s.min >= warm);
const memSlope = slope(steady.map((s) => s.min / 60), steady.map((s) => s.mem)); // MB per hour
const firstHour = steady.filter((s) => s.min < warm + 60);
const lastHour = steady.filter((s) => s.min >= (steady.at(-1)?.min ?? 0) - 60);
const memStart = median(firstHour.map((s) => s.mem));
const memEnd = median(lastHour.map((s) => s.mem));
const cpuStart = median(firstHour.map((s) => s.cpu));
const cpuEnd = median(lastHour.map((s) => s.cpu));
const checks = [
  ['App ran the whole time', !exited, exited ? `exited at ${exited.atMin.toFixed(0)} min (code ${exited.code}, signal ${exited.signal})` : ''],
  ['Every summon / dismiss / privacy stop cycle worked, and the page answered', cycles.length > 0 && cycles.every((c) => c.ok), `${cycles.filter((c) => c.ok).length}/${cycles.length} cycles`],
  ['Memory does not keep growing (fails at over 10 MB an hour and 20 MB more by the end, steady state)', !(memSlope > 10 && memEnd - memStart > 20), `${memSlope.toFixed(1)} MB/h; ${memStart.toFixed(0)} → ${memEnd.toFixed(0)} MB`],
  ['CPU does not drift up (last hour within 1.5× the first)', !(cpuEnd > cpuStart * 1.5), `${cpuStart.toFixed(1)}% → ${cpuEnd.toFixed(1)}%`],
  ['No web process restarts', !events.some((e) => e.includes('gone')), ''],
  ['Still wandering after every cycle', cycles.length > 0 && cycles.every((c) => c.status?.wander === true), `${cycles.filter((c) => c.status?.wander === true).length}/${cycles.length}`],
];
const summary = [
  `# Mote soak: ${HOURS} h (${stamp})`,
  '',
  `Release app, summoned, \`?wander=quick\` (stays awake, wanders often), a cycle every ${CYCLE_MIN} min, sampled every ${SAMPLE_S} s.`,
  '',
  ...checks.map(([name, ok, detail]) => `- ${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` (${detail})` : ''}`),
  '',
  `Samples: ${samples.length}. Median CPU ${median(samples.map((s) => s.cpu)).toFixed(1)}%, memory ${median(samples.map((s) => s.mem)).toFixed(0)} MB (max ${Math.max(...samples.map((s) => s.mem)).toFixed(0)}).`,
  '',
  'Events:',
  ...events.map((e) => `- ${e}`),
].join('\n');
writeFileSync(join(OUT, `soak-${stamp}.csv`), ['minute,cpu_percent,memory_mb,processes', ...samples.map((s) => `${s.min.toFixed(1)},${s.cpu.toFixed(2)},${s.mem.toFixed(1)},${s.procs}`)].join('\n') + '\n');
writeFileSync(join(OUT, `soak-${stamp}.md`), summary + '\n');
console.log('\n' + summary + `\n\nWritten to ${join(OUT, `soak-${stamp}.md`)} and .csv`);
process.exit(checks.every(([, ok]) => ok) ? 0 : 1);
