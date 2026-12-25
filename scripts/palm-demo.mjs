// Palm landing on the real Stage page, with a made-up hand instead of the vision models: Chrome's fake
// camera, numbers for the person and the hand. Mote notices, hops, lands, rides down, slides off.
// Usage: pnpm dev, then node scripts/palm-demo.mjs. STAGE_URL=…&renderer=webgl; SMOKE_SHOTS=/dir saves stills.
// It doesn't test whether the hand model reads a real palm correctly: that needs a camera.
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT = Number(process.env.CDP_PORT ?? 9341);
const URL_ = process.env.STAGE_URL ?? 'http://127.0.0.1:5173/stage.html?seed=1';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), 'palm-'))}`, '--window-size=1280,720', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--enable-gpu', '--use-angle=metal', '--ignore-gpu-blocklist', 'about:blank'], { stdio: 'ignore' });
process.on('exit', () => chrome.kill());
let page;
for (let i = 0; i < 300 && !page; i++) {
  try { page = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find((t) => t.type === 'page'); } catch {}
  if (!page) await sleep(100);
}
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r));
let id = 0;
const pending = new Map();
const problems = [];
ws.addEventListener('message', (m) => {
  const d = JSON.parse(m.data);
  pending.get(d.id)?.(d);
  if (d.method === 'Runtime.exceptionThrown') problems.push(d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text);
});
const send = (method, params = {}) => new Promise((r) => { pending.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
const ev = async (expression) => { const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); return r.result?.result?.value ?? r.result?.exceptionDetails?.exception?.description; };
const until = async (expr, ms) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(30)) if ((await ev(expr)) === true) return true; return false; };
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`); if (!ok) failed++; };
const shot = async (name) => { if (process.env.SMOKE_SHOTS) writeFileSync(join(process.env.SMOKE_SHOTS, `palm-${name}.png`), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).result.data, 'base64')); };

await send('Runtime.enable');
await send('Page.enable');
await send('Page.navigate', { url: URL_ });
check('page loads', await until('window.swarmStage !== undefined', 30000));
// The same shadow in both renderers, away from the character: how dark the same grey gets.
// Before the camera: MediaPipe's GPU model can make Chrome drop WebGL (docs/SPATIAL.md).
const shadows = JSON.parse(await ev(`(async () => {
  const { Compositor } = await import('/src/stage/compositor.ts');
  const { GlCompositor } = await import('/src/stage/compositor-gl.ts');
  const g = Object.assign(document.createElement('canvas'), { width: 640, height: 360 });
  const x = g.getContext('2d'); x.fillStyle = '#aaa'; x.fillRect(0, 0, 640, 360);
  const v = document.createElement('video'); v.muted = true; v.srcObject = g.captureStream(30); await v.play();
  while (!v.videoWidth) await new Promise((r) => setTimeout(r, 30));
  const pose = { x: 0.5, y: 0.3, size: 0.2, behind: 0 }, contact = { x: 0.5, y: 0.7, amount: 1 };
  const a = Object.assign(document.createElement('canvas'), { width: 640, height: 360 });
  const c = new Compositor(); c.backing = false; c.contact = contact;
  const blank = Object.assign(document.createElement('canvas'), { width: 64, height: 64 });
  c.draw(a.getContext('2d'), 640, 360, v, false, pose, blank, 32);
  const b = document.createElement('canvas'); b.style.cssText = 'position:fixed;left:0;top:0;width:640px;height:360px'; document.body.append(b);
  const w = new GlCompositor(b); w.backing = false; w.contact = contact;
  w.draw(v, false, pose, 64, 32, () => {});
  const W = b.width, H = b.height, px = new Uint8Array(W * H * 4); w.gl.readPixels(0, 0, W, H, w.gl.RGBA, w.gl.UNSIGNED_BYTE, px); b.remove();
  const at = (u, v) => [a.getContext('2d').getImageData(u * 640, v * 360, 1, 1).data[0], px[((H - 1 - Math.floor(v * H)) * W + Math.floor(u * W)) * 4]];
  return JSON.stringify({ centre: at(0.5, 0.7), half: at(0.542, 0.7), above: at(0.5, 0.5) });
})().catch((e) => JSON.stringify({ error: String(e) }))`));
const close = ([p, q]) => Math.abs(p - q) < 10;
check('the shadow is the same in Canvas 2D and WebGL', !shadows.error && close(shadows.centre) && close(shadows.half) && close(shadows.above) && shadows.above[0] - shadows.centre[0] > 40, JSON.stringify(shadows));
await ev('swarmStage.start()');
check('camera (fake) and vision start', await until('!!(swarmStage.state.camera && swarmStage.state.vision)', 45000), await ev('swarmStage.state.error'));
await ev(`(() => {
  const s = swarmStage, v = s.state.vision;
  window.hand = null; // { x, y, up, lean }
  const point = (h) => ({ palm: { x: h.x, y: h.y }, wrist: { x: h.x - 0.06, y: h.y + 0.01 }, confidence: 0.9 });
  v.pose = () => ({ ms: 0, person: { nose: { x: 0.36, y: 0.35 }, shoulderL: { x: 0.25, y: 0.6 }, shoulderR: { x: 0.47, y: 0.6 }, confidence: 0.95, hands: hand ? [{ id: 0, tip: { x: hand.x + 0.03, y: hand.y }, ...point(hand) }] : [] } });
  v.handInCrop = () => ({ ms: 0, hands: hand ? [{ ...point(hand), openness: 1.7, facing: { up: hand.up, lean: hand.lean, flat: 1.8 } }] : [] });
})()`);
await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'h', code: 'KeyH', text: 'h' }); // clean output, for the stills
await sleep(2500);
console.log('INFO  Mote rests at ' + (await ev('JSON.stringify([swarmStage.state.pose.x, swarmStage.state.pose.y, swarmStage.state.pose.size].map((n) => +n.toFixed(3)))')));
const above = '((hand.y - swarmStage.state.pose.y) / (swarmStage.state.pose.size * 16 / 9))';
let landed = false;
let saidNo = 0;
for (let i = 0; i < 2 && !landed; i++) { // it may decline once, never twice running
  await ev('hand = { x: 0.66, y: 0.72, up: 0.9, lean: 0 }');
  check('it looks at the hand first', await until("swarmStage.palm.state === 'notice'", 4000));
  await until("swarmStage.palm.state !== 'notice'", 3000);
  if ((await ev('swarmStage.palm.state')) === 'hop') {
    await sleep(250);
    await shot('hop');
    landed = await until("swarmStage.palm.state === 'on'", 2000);
  } else {
    saidNo++;
    await ev('hand = null');
    await sleep(3500);
  }
}
check('it hops over and lands', landed, saidNo ? 'declined once first' : '');
check('Mote performs the landing', (await ev('swarmStage.world.snapshot().current?.variant')) === 'perch');
await sleep(1200);
const sits = await ev(above);
check('it sits just above the palm', sits > 0.5 && sits < 0.7, `${sits?.toFixed?.(2)} of its height`);
await shot('on');
// Lower the hand slowly over 2 s.
await ev('new Promise((r) => { const t0 = performance.now(); const go = () => { const p = Math.min(1, (performance.now() - t0) / 2000); hand.y = 0.72 + 0.12 * p; p < 1 ? setTimeout(go, 16) : r(); }; go(); })');
await sleep(400);
const rode = await ev(above);
check('it rides the hand down', (await ev('swarmStage.palm.state')) === 'on' && rode > 0.45 && rode < 0.75, `${rode?.toFixed?.(2)}`);
await ev('hand.up = 0.05; hand.lean = 0.9');
check('tip the hand: it slides off with a wobble', await until("swarmStage.world.snapshot().current?.variant === 'slipped'", 2000), await ev('swarmStage.state.lastTouch'));
await sleep(250);
await shot('slide');
await ev('hand = null');
await sleep(2500);
check('and hovers back by the shoulder', (await ev('swarmStage.state.pose.y')) < 0.6 && (await ev('swarmStage.companion.carried')) === false);
check('no exceptions', problems.length === 0, problems.join(' | '));
ws.close();
chrome.kill();
process.exit(failed ? 1 : 0);
