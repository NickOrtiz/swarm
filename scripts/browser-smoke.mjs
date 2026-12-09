// Browser smoke test: drives the running dev app (pnpm dev) in headless Chrome via the DevTools protocol.
// Usage: pnpm smoke   (macOS Chrome path; set CHROME=/path/to/chrome to override). Uses a throwaway profile.
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT = 9333;
const URL_ = process.env.SMOKE_URL ?? 'http://127.0.0.1:5173/?seed=1';
const prof = mkdtempSync(join(process.argv[2] ?? tmpdir(), 'cdp-'));
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${prof}`, '--window-size=1400,850', 'about:blank'], { stdio: 'ignore' });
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
  if (msg.method === 'Runtime.exceptionThrown') problems.push('EXCEPTION ' + JSON.stringify(msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text));
  if (msg.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(msg.params.type)) problems.push(`console.${msg.params.type}: ` + msg.params.args.map((a) => a.value ?? a.description).join(' '));
  if (msg.method === 'Log.entryAdded' && ['error', 'warning'].includes(msg.params.entry.level)) problems.push(`log.${msg.params.entry.level}: ${msg.params.entry.text}`);
});
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); return r.result?.result?.value ?? r.result?.exceptionDetails?.exception?.description; };
const state = () => ev('swarm.snapshot().state');
const key = async (k, code, type = 'both') => {
  const base = { key: k, code, windowsVirtualKeyCode: code === 'Space' ? 32 : code === 'Escape' ? 27 : k.toUpperCase().charCodeAt(0) };
  if (type !== 'up') await send('Input.dispatchKeyEvent', { type: 'keyDown', ...base, text: k.length === 1 ? k : undefined });
  if (type !== 'down') await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
};
const mouse = (type, x, y, extra = {}) => send('Input.dispatchMouseEvent', { type, x, y, button: 'none', ...extra });
const results = [];
const check = (name, ok, detail = '') => results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);

await send('Runtime.enable'); await send('Log.enable'); await send('Page.enable');
await send('Page.navigate', { url: URL_ });
await sleep(1200);
check('boot wakes automatically', ['waking', 'idle'].includes(await state()), await state());
await sleep(3000);
check('settles to idle after stretch', (await state()) === 'idle', await state());

// Cursor curiosity: sweep across the stage
for (let i = 0; i < 15; i++) { await mouse('mouseMoved', 300 + i * 20, 300 + i * 5); await sleep(40); }
check('cursor sweep → curious', (await state()) === 'curious', await state());
await mouse('mouseMoved', 1300, 300); // over the lab: stage gets pointerleave
await sleep(200);
check('pointer leaves stage → idle', (await state()) === 'idle', await state());

await key('d', 'KeyD');
check('D key → celebrating', (await state()) === 'celebrating', await state());
await sleep(2000);
await key(' ', 'Space', 'down'); await sleep(100);
check('hold Space → attentive', (await state()) === 'attentive', await state());
await key(' ', 'Space', 'up'); await sleep(100);
check('release Space → idle', (await state()) === 'idle', await state());

await mouse('mousePressed', 500, 350, { button: 'left', clickCount: 1 });
await mouse('mouseReleased', 500, 350, { button: 'left', clickCount: 1 });
check('click stage → poke → celebrating', (await state()) === 'celebrating', await state());
await sleep(2000);

await key('g', 'KeyG'); await sleep(100);
check('G → REALLY? gag (mock)', (await ev('JSON.stringify([swarm.snapshot().state, swarm.snapshot().current.caption, swarm.snapshot().current.mock])')) === '["playing","REALLY?",true]', await ev('document.querySelector(".readable").textContent'));
await key('x', 'KeyX'); await sleep(100);
check('X dismisses gag → idle', (await state()) === 'idle', await state());

// Escape works even while focused in a text field
await ev('document.querySelector("input[type=text]").focus()');
await key('Escape', 'Escape'); await sleep(100);
check('Esc from text field → privacy stop', (await state()) === 'stopped', await state());
check('privacy indicator shown', await ev('document.body.classList.contains("privacy-stopped") && document.querySelector("button.privacy").textContent'), await ev('document.querySelector("button.privacy").textContent'));
await ev('document.activeElement.blur()');
await key('d', 'KeyD'); await sleep(50);
check('input ignored while stopped', (await state()) === 'stopped');
await key('p', 'KeyP'); await sleep(100);
check('P resumes → waking', (await state()) === 'waking', await state());
await sleep(3000);

// Lab buttons
const clickBtn = (label) => ev(`(() => { const b = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(label)}); if (!b) return 'missing'; b.click(); return 'ok'; })()`);
await clickBtn('Delight (D)'); await sleep(50);
check('Lab Delight button', (await state()) === 'celebrating', await state());
await sleep(2000);
await clickBtn('Warning'); await sleep(50);
check('Lab Warning → warning (no comedy)', (await state()) === 'warning', await ev('document.querySelector(".readable").textContent'));
await clickBtn('REALLY? (G)'); await sleep(50);
check('gag suppressed during warning', (await state()) === 'warning');
await clickBtn('Dismiss warning'); await sleep(50);

// Tuning slider + reduced motion + persistence
await ev(`(() => { const s = document.getElementById('tune-elasticity'); s.value = '0.8'; s.dispatchEvent(new Event('input')); })()`);
check('slider updates tuning', (await ev('swarm.getTuning().elasticity')) === 0.8);
await key('m', 'KeyM'); await sleep(50);
check('M toggles reduced motion', (await ev('swarm.getTuning().reducedMotion')) === true);
check('tuning persisted', (await ev('JSON.parse(localStorage.getItem("swarm.mote.tuning.current.v2")).elasticity')) === 0.8);
await key('m', 'KeyM');

// Presets
await ev(`(() => { const i = document.querySelector('input[placeholder="New preset name"]'); i.value = 'Review test'; })()`);
await clickBtn('Save'); await sleep(50);
check('save preset', (await ev('localStorage.getItem("swarm.mote.presets.v1")'))?.includes('Review test'), await ev('[...document.querySelectorAll(".msg")].map(m=>m.textContent).join(" | ")'));
await ev(`(() => { const s = document.getElementById('tune-elasticity'); s.value = '0.1'; s.dispatchEvent(new Event('input')); })()`);
await ev(`document.querySelector('select[aria-label=Preset]').value = 'Review test'`);
await clickBtn('Load'); await sleep(50);
check('load preset restores tuning', (await ev('swarm.getTuning().elasticity')) === 0.8);
await ev(`document.querySelector('select[aria-label=Preset]').value = 'Mote default v2 (proposed)'`);
await clickBtn('Delete'); await sleep(50);
check('approved preset cannot be deleted', (await ev('[...document.querySelectorAll(".msg")].map(m=>m.textContent).join("|")')).includes('read-only'));
await clickBtn('Load');

// Record & replay
await clickBtn('● Record'); await sleep(100);
await key('w', 'KeyW'); await sleep(3000);
await key('d', 'KeyD'); await sleep(2000);
await clickBtn('■ Stop recording'); await sleep(50);
const recMsg = await ev('[...document.querySelectorAll(".msg")].map(m=>m.textContent).filter(Boolean).pop()');
check('recording captured', /Recorded \d+ events/.test(recMsg), recMsg);
await clickBtn('▶ Replay recording'); await sleep(200);
check('replay plays', (await ev('swarm.scenario?.scenario.id')) === 'recording', await ev('swarm.scenario?.scenario.title'));
await key('d', 'KeyD'); await sleep(50);
check('live input ignored during replay', (await ev('swarm.scenario !== null')) === true);
await key('Escape', 'Escape'); await sleep(50);
check('Esc stops replay and pauses privacy', (await ev('swarm.scenario === null')) && (await state()) === 'stopped');
await key('p', 'KeyP');

// Fixture scenario via Lab
await ev(`document.querySelector('select[aria-label=Scenario]').value = 'first-contact'`);
await clickBtn('▶ Play'); await sleep(300);
check('Lab plays fixture scenario', (await ev('swarm.scenario?.scenario.id')) === 'first-contact');
await clickBtn('■ Stop');

// Timeline & test double populated
check('timeline populated', (await ev('document.querySelector("ol[aria-label=\'Runtime timeline\']").children.length')) > 5);
check('text double populated', (await ev('document.querySelector("ol[aria-label^=\'Test double\']").children.length')) > 5);

// Frame cost: physics step + render, measured in-page
const cost = await ev(`(async () => {
  const m = await import('/src/characters/mote/index.ts');
  const c = document.createElement('canvas'); c.width = 1020; c.height = 740; const ctx = c.getContext('2d');
  const out = {};
  for (const density of [220, 400]) {
    const body = new m.MoteBody(1, { ...m.DEFAULT_TUNING, density });
    body.setViewport(1020, 740);
    body.perform({ requestId: 'c', kind: 'celebrate', intensity: 1, durationMs: 1700 });
    for (let i = 0; i < 30; i++) { body.step(16); m.renderMote(ctx, body, 1020, 740); }
    const t0 = performance.now(); for (let i = 0; i < 300; i++) body.step(16.7); const t1 = performance.now();
    for (let i = 0; i < 300; i++) m.renderMote(ctx, body, 1020, 740); const t2 = performance.now();
    out[density] = { stepMs: +((t1 - t0) / 300).toFixed(3), renderMs: +((t2 - t1) / 300).toFixed(3) };
  }
  return JSON.stringify(out);
})()`);
results.push('INFO  frame cost per frame (headless, CPU canvas): ' + cost);
results.push('INFO  live fps reading: ' + (await ev('swarm.fps().toFixed(0)')));

console.log(results.join('\n'));
console.log(problems.length ? 'CONSOLE PROBLEMS:\n' + problems.join('\n') : 'No console errors, warnings or exceptions.');
ws.close(); chrome.kill();
process.exitCode = results.some((r) => r.startsWith('FAIL')) || problems.length ? 1 : 0;
