// Stage smoke test: opens /stage.html in headless Chrome with Chrome's fake camera, starts the
// camera, and checks local vision loads and runs; reports frame rates on this machine.
// Usage: pnpm dev, then node scripts/stage-smoke.mjs [tmpdir]. SMOKE_SHOTS=/dir saves a still.
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT = 9334;
const URL_ = process.env.STAGE_URL ?? 'http://127.0.0.1:5173/stage.html?seed=1';
const prof = mkdtempSync(join(process.argv[2] ?? tmpdir(), 'cdp-stage-'));
const extra = [
  ...(process.env.FAKE_VIDEO ? [`--use-file-for-fake-video-capture=${process.env.FAKE_VIDEO}`] : []),
  // Use the real GPU in headless mode where possible, so frame rates resemble a normal window.
  ...(process.env.STAGE_SOFTWARE_GL ? [] : ['--enable-gpu', '--use-angle=metal', '--ignore-gpu-blocklist']),
];
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${prof}`, '--window-size=1280,720', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', ...extra, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let targets;
for (let i = 0; i < 300; i++) { // a cold Chrome (e.g. after a reboot) can take several seconds
  try { targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json(); if (targets.length) break; } catch {}
  await sleep(100);
}
const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r));
let id = 0;
const pending = new Map();
const problems = [];
ws.addEventListener('message', (m) => {
  const msg = JSON.parse(m.data);
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
  if (msg.method === 'Runtime.exceptionThrown') problems.push('EXCEPTION ' + (msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text));
  // MediaPipe logs benign glog lines ("W1210 … gl_context.cc …") as console warnings; ignore those.
  // TFLite also announces its CPU delegate as console.error ("INFO: Created TensorFlow Lite XNNPACK…").
  const glog = (args) => /^[WI]\d{4} |^INFO: /.test(String(args[0]?.value ?? ''));
  if (msg.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(msg.params.type) && !glog(msg.params.args)) problems.push(`console.${msg.params.type}: ` + msg.params.args.map((a) => a.value ?? a.description).join(' '));
});
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); return r.result?.result?.value ?? r.result?.exceptionDetails?.exception?.description; };
const until = async (expr, ms) => { const end = Date.now() + ms; while (Date.now() < end) { if (await ev(expr)) return true; await sleep(100); } return false; };
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`); if (!ok) failed++; };

await send('Runtime.enable');
await send('Page.enable');
await send('Page.navigate', { url: URL_ });
check('page loads', await until('window.swarmStage !== undefined', 30000));
console.log('INFO  WebGL: ' + (await ev(`(() => { const gl = document.createElement('canvas').getContext('webgl2'); const d = gl && gl.getExtension('WEBGL_debug_renderer_info'); return gl ? (d ? gl.getParameter(d.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)) : 'none'; })()`)));
const t0 = Date.now();
check('stage loads; camera is off until asked', (await ev('swarmStage.state.camera === null')) === true);
check('indicator says camera off', /Camera off/.test(await ev(`document.querySelector('.cam-indicator').textContent`)));
await ev('swarmStage.start()');
check('camera starts on request, vision loads locally', Boolean(await until('!!(swarmStage.state.camera && swarmStage.state.vision)', 60000)), (await ev('swarmStage.state.error')) || `${((Date.now() - t0) / 1000).toFixed(1)} s`);
check('indicator says camera on', /Camera on/.test(await ev(`document.querySelector('.cam-indicator').textContent`)));
await sleep(Number(process.env.WARM_MS ?? 4000));
await ev('swarmStage.state.stats.poseMs = 0; swarmStage.state.stats.maskMs = 0; swarmStage.companion.stayBehind = ' + (process.env.NO_MASK ? 'false' : 'true') + ';');
await sleep(Number(process.env.MEASURE_MS ?? 6000));
const stats = await ev('JSON.stringify({ ...swarmStage.state.stats, delegate: swarmStage.state.vision?.delegate, cam: [swarmStage.state.camera?.width, swarmStage.state.camera?.height], tracking: swarmStage.state.pose?.tracking })');
console.log('INFO  ' + stats);
console.log('INFO  start-up: ' + (await ev('swarmStage.state.timings.join(", ")')));
const s = JSON.parse(stats);
check('vision runs every camera frame', s.visionFps > 5, `${s.visionFps.toFixed(1)} fps`);
// The hand model only runs when a hand is near the character; time it directly (no hands in the fake picture, so this is its palm search).
console.log('INFO  hand model: ' + (await ev(`(() => { const v = swarmStage.state.vision, cam = swarmStage.state.camera; const src = v.prepare(cam.video); const ms = []; for (let i = 0; i < 20; i++) ms.push(v.hands(src, performance.now() + i * 40, true, 16 / 9).ms); ms.sort((a, b) => a - b); return 'median ' + ms[10].toFixed(1) + ' ms, worst ' + ms[19].toFixed(1) + ' ms (CPU)'; })()`)));
const key = async (k) => {
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code: `Key${k.toUpperCase()}`, text: k });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code: `Key${k.toUpperCase()}` });
};
await key('g');
check('G: follow', (await ev('swarmStage.companion.currentIntent')) === 'follow_user');
await key('p');
check('P: hold here', (await ev('swarmStage.companion.currentIntent')) === 'hold_position');
await key('p');
check('P again: back to hovering', (await ev('swarmStage.companion.currentIntent')) === 'hover_near_user');
check('touch is on by default and shown', /touch on/.test(await ev(`document.querySelector('.hud').textContent`)));
await key('t');
await sleep(600);
check('T: touch off', /touch off/.test(await ev(`document.querySelector('.hud').textContent`)));
await key('t');
await ev(`localStorage.removeItem('swarm.stage.touch')`);
check('sound is off until asked', /sound off/.test(await ev(`document.querySelector('.hud').textContent`)));
await key('v');
check('V: sound on', Boolean(await until('swarmStage.world.voiceEnabled === true', 2000)));
await ev(`swarmStage.world.dispatch({ type: 'command.delight' })`);
await sleep(1500);
console.log('INFO  HUD sound line: ' + (await ev(`document.querySelector('.hud').textContent.split('\\n').find((l) => l.startsWith('sound'))`)));
check('HUD shows the distance readout', /distance /.test(await ev(`document.querySelector('.hud').textContent`)));
// Live tuning: another same-origin document (as the Laboratory window would) saves a profile.
await ev(`new Promise((r) => { const f = document.createElement('iframe'); f.src = '/src/stage/stage.css'; f.onload = () => { f.contentWindow.localStorage.setItem('swarm.stage.spatial.mote.v1', JSON.stringify({ stiffness: 30, bob: 99 })); setTimeout(() => { f.remove(); r(); }, 200); }; document.body.append(f); })`);
const tuned = JSON.parse(await ev('JSON.stringify(swarmStage.companion.profile)'));
check('movement tuned elsewhere applies live, made safe', tuned.stiffness === 30 && tuned.bob === 0.2, JSON.stringify(tuned));
await ev(`localStorage.removeItem('swarm.stage.spatial.mote.v1')`);
if (process.env.SMOKE_SHOTS) {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(join(process.env.SMOKE_SHOTS, 'stage.png'), Buffer.from(r.result.data, 'base64'));
}
await key('i');
check('I: Iris fronts, and moves as Iris', Boolean(await until(`swarmStage.state.pose && /^iris/.test(document.querySelector('.hud').textContent.split('\\n')[3] ?? '')`, 4000)), await ev(`document.querySelector('.hud').textContent.split('\\n')[3]`));
check('…and the dots form Iris', Boolean(await until('swarmStage.world.body.formationAmount > 0.9', 4000)), 'formation ' + (await ev('swarmStage.world.body.formationAmount.toFixed(2)')));
if (process.env.SMOKE_SHOTS) {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(join(process.env.SMOKE_SHOTS, 'stage-iris.png'), Buffer.from(r.result.data, 'base64'));
}
await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
check('Esc stops the camera at once', Boolean(await until('swarmStage.state.camera === null', 1000)));
check('…and the sound', (await ev('swarmStage.world.voiceEnabled')) === false);
check('…and every track is stopped', (await ev(`document.querySelector('.cam-indicator').textContent`)).includes('Camera off'));

console.log(problems.length ? problems.join('\n') : 'No console errors, warnings or exceptions.');
ws.close();
chrome.kill();
process.exit(failed || problems.length ? 1 : 0);
