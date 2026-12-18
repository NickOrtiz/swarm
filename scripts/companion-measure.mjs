// Baseline cost of the Habitat vs the companion view, and a smoke check of the companion's shell surface.
// Usage: pnpm dev (in another terminal), then: pnpm measure
//   MEASURE_S=30 sets the sampling window per page (default 20 s). HEADFUL=1 shows the window.
// Measures main-thread busy time (DevTools TaskDuration) and JS heap once Mote has settled into idle.
// Headless Chrome draws without the real display pipeline, so treat the numbers as relative (page vs page),
// not as Activity Monitor CPU. The real number comes from the desktop spike on this Mac.
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT = 9334;
const BASE = process.env.MEASURE_BASE ?? 'http://127.0.0.1:5173';
const WINDOW_S = Number(process.env.MEASURE_S ?? 20);
const prof = mkdtempSync(join(tmpdir(), 'cdp-measure-'));
const flags = [`--remote-debugging-port=${PORT}`, `--user-data-dir=${prof}`, '--window-size=1400,850', '--autoplay-policy=no-user-gesture-required', 'about:blank'];
if (!process.env.HEADFUL) flags.unshift('--headless=new');
const chrome = spawn(CHROME, flags, { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let targets;
for (let i = 0; i < 50; i++) {
  try { targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json(); if (targets.length) break; } catch {}
  await sleep(100);
}
const page = targets.find((t) => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r));
let id = 0;
const pending = new Map();
const problems = [];
ws.addEventListener('message', (m) => {
  const msg = JSON.parse(m.data);
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
  if (msg.method === 'Runtime.exceptionThrown') problems.push('EXCEPTION ' + (msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text));
});
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); return r.result?.result?.value ?? r.result?.exceptionDetails?.exception?.description; };
const metrics = async () => Object.fromEntries((await send('Performance.getMetrics')).result.metrics.map((m) => [m.name, m.value]));
await send('Runtime.enable');
await send('Performance.enable', { timeDomain: 'timeTicks' });

/** Count frames actually drawn: every canvas draw call in a frame marks it (Canvas 2D or WebGL2). */
const COUNT_FRAMES = `(() => {
  window.__drawn = 0; let marked = false;
  const mark = () => { if (!marked) { marked = true; window.__drawn++; requestAnimationFrame(() => (marked = false)); } };
  const hook = (proto, fns) => {
    for (const fn of fns) {
      const orig = proto[fn];
      proto[fn] = function (...a) { mark(); return orig.apply(this, a); };
    }
  };
  hook(CanvasRenderingContext2D.prototype, ['clearRect', 'drawImage', 'fillRect']);
  hook(WebGL2RenderingContext.prototype, ['clear', 'drawArrays', 'drawArraysInstanced']);
})()`;

async function measure(label, path, settleMs = 9000) {
  await send('Page.navigate', { url: BASE + path });
  await sleep(1500);
  await ev(COUNT_FRAMES);
  await sleep(settleMs);
  const state = await ev('window.swarm?.snapshot().state');
  const a = await metrics();
  const d0 = await ev('window.__drawn');
  await sleep(WINDOW_S * 1000);
  const b = await metrics();
  const d1 = await ev('window.__drawn');
  const wall = b.Timestamp - a.Timestamp;
  return {
    label,
    state,
    busy: ((b.TaskDuration - a.TaskDuration) / wall) * 100,
    script: ((b.ScriptDuration - a.ScriptDuration) / wall) * 100,
    fps: (d1 - d0) / wall,
    heapMB: b.JSHeapUsedSize / 1048576,
  };
}

const results = [];
results.push(await measure('Habitat (full page)', '/?seed=1'));
results.push(await measure('Companion, summoned', '/companion.html?seed=1&transparent'));

// Shell surface checks, on the companion page just measured.
const checks = [];
const check = (name, ok, detail = '') => checks.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
const hits = await ev(`(() => {
  const b = swarmCompanion.bounds();
  if (!b) return null;
  return { centre: swarmCompanion.hitTest(b.x + b.w / 2, b.y + b.h / 2), corner: swarmCompanion.hitTest(5, 5), bounds: b };
})()`);
check('hit test: Mote\'s middle takes the click', hits?.centre === true, JSON.stringify(hits?.bounds));
check('hit test: empty screen lets it through', hits?.corner === false);
await ev('swarmCompanion.dismiss()');
await sleep(1500);
check('dismiss puts Mote to sleep', (await ev('swarm.snapshot().state')) === 'dormant');
const dA = await ev('window.__drawn');
await sleep(2000);
check('dismissed: nothing is drawn', (await ev('window.__drawn')) === dA);
check('dismissed: Mote no longer takes clicks', (await ev(`swarmCompanion.hitTest(${hits.bounds.x + hits.bounds.w / 2}, ${hits.bounds.y + hits.bounds.h / 2})`)) === false);
const dismissed = await (async () => {
  const a = await metrics();
  await sleep(10_000);
  const b = await metrics();
  return { label: 'Companion, dismissed', state: 'dormant', busy: ((b.TaskDuration - a.TaskDuration) / (b.Timestamp - a.Timestamp)) * 100, script: ((b.ScriptDuration - a.ScriptDuration) / (b.Timestamp - a.Timestamp)) * 100, fps: 0, heapMB: b.JSHeapUsedSize / 1048576 };
})();
results.push(dismissed);
await ev('swarmCompanion.summon()');
await sleep(2500);
const st = await ev('swarm.snapshot().state');
const STATES = new Set(['waking', 'idle', 'curious', 'attentive', 'celebrating', 'playing']);
check('summon wakes Mote again', STATES.has(st), st);
await ev('swarmCompanion.privacyStop()');
await sleep(300);
check('privacy stop: stopped and tucked away at once', (await ev('swarm.snapshot().state')) === 'stopped' && (await ev('swarmCompanion.isSummoned()')) === false);
await ev('swarmCompanion.summon()');
await sleep(800);
const st2 = await ev('swarm.snapshot().state');
check('summon after privacy stop resumes', STATES.has(st2), st2);

// Renderer: WebGL2 (far cheaper in the desktop app's WebKit), Canvas 2D if the GPU context is lost.
check('draws with WebGL', (await ev(`document.getElementById('mote').getContext('webgl2') !== null`)) === true);
await ev(`document.getElementById('mote').getContext('webgl2').getExtension('WEBGL_lose_context').loseContext()`);
await sleep(1500);
const lostA = await ev('window.__drawn');
await sleep(1500);
const after = await ev(`(() => {
  const c = document.getElementById('mote');
  const b = swarmCompanion.bounds();
  return { twoD: c.getContext('2d') !== null, hit: b ? swarmCompanion.hitTest(b.x + b.w / 2, b.y + b.h / 2) : false };
})()`);
check('lost GPU context: keeps drawing with Canvas 2D and still takes clicks', after.twoD && after.hit && (await ev('window.__drawn')) > lostA, JSON.stringify(after));

console.log(`\nIdle cost, ${WINDOW_S} s window after settling (headless Chrome: compare pages, not absolute CPU)\n`);
console.log('page                       state      fps   main thread busy   of which script   JS heap');
for (const r of results) console.log(`${r.label.padEnd(26)} ${String(r.state).padEnd(10)} ${r.fps.toFixed(0).padStart(3)}   ${r.busy.toFixed(1).padStart(6)} %           ${r.script.toFixed(1).padStart(6)} %        ${r.heapMB.toFixed(1)} MB`);
console.log('\n' + checks.join('\n'));
if (problems.length) console.log('\nProblems:\n' + problems.join('\n'));
ws.close();
chrome.kill();
process.exit(checks.some((c) => c.startsWith('FAIL')) || problems.length ? 1 : 0);
