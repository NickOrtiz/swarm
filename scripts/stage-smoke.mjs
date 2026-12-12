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
// Draws three frame plans with both renderers in the page and compares pixels (premultiplied).
const PARITY = "(async () => {\n  const m = await import('/src/characters/mote/index.ts');\n  const rc = await import('/src/characters/mote/embodiment/render-canvas.ts');\n  const out = [];\n  for (const [name, intent, tune] of [['idle', { requestId: 'a', kind: 'idle', intensity: 0.3 }, {}], ['discover', { requestId: 'b', kind: 'discover', intensity: 0.9, alternates: 3 }, {}], ['no glow', { requestId: 'a', kind: 'idle', intensity: 0.3 }, { glow: 0 }]]) {\n    const S = 512;\n    const body = new m.MoteBody(1, { ...m.DEFAULT_TUNING, ...tune });\n    body.setViewport(S, S); body.perform(intent); for (let i = 0; i < 90; i++) body.step(16);\n    const plan = m.planMote(body, S, S, m.DEFAULT_PALETTE, { shadow: false });\n    const c2 = document.createElement('canvas'); c2.width = c2.height = S;\n    const ctx = c2.getContext('2d'); rc.drawPlan(ctx, plan);\n    const A = ctx.getImageData(0, 0, S, S).data; // unpremultiplied\n    const cg = document.createElement('canvas'); cg.width = cg.height = S;\n    const gl = cg.getContext('webgl2', { premultipliedAlpha: true, preserveDrawingBuffer: true, antialias: false });\n    const r = new m.MoteGlRenderer(gl);\n    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);\n    r.draw(plan, { ox: 0, oy: 0, k: 1, width: S, height: S });\n    const B = new Uint8Array(S * S * 4); gl.readPixels(0, 0, S, S, gl.RGBA, gl.UNSIGNED_BYTE, B); // premultiplied, bottom-up\n    let sumA = 0, sumB = 0, alphaA = 0, alphaB = 0, diff = 0, big = 0;\n    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {\n      const i = (y * S + x) * 4, j = ((S - 1 - y) * S + x) * 4;\n      const aA = A[i + 3] / 255, aB = B[j + 3] / 255;\n      alphaA += aA; alphaB += aB;\n      for (let k = 0; k < 3; k++) { const va = A[i + k] * aA, vb = B[j + k]; sumA += va; sumB += vb; const d = Math.abs(va - vb); diff += d; if (d > 24) big++; }\n    }\n    out.push({ name, ratio: sumB / sumA, big: big / (S * S * 3), text: `${name}: brightness GL/Canvas ${(sumB / sumA).toFixed(3)}, coverage GL/Canvas ${(alphaB / alphaA).toFixed(3)}, mean |\u0394| ${(diff / (S * S * 3)).toFixed(2)}/255, channels off by >24: ${(100 * big / (S * S * 3)).toFixed(2)}%, dots ${plan.dots.length}, links ${plan.links.buckets.reduce((a, b) => a + b.segs.length / 4, 0)}` });\n  }\n  return JSON.stringify(out);\n})()\n";
// Void's lensing (WebGL compositor): a grid "video" drawn with and without a lens at the centre.
// Numbers only: centre brightness (the shadow should be black) and how much of the area near the lens moved.
const LENS = "(async () => {\n  const { GlCompositor } = await import('/src/stage/compositor-gl.ts');\n  const g = document.createElement('canvas'); g.width = 640; g.height = 360;\n  const x = g.getContext('2d'); x.fillStyle = '#334'; x.fillRect(0, 0, 640, 360);\n  x.fillStyle = '#ccd'; for (let i = 0; i < 640; i += 20) x.fillRect(i, 0, 2, 360); for (let j = 0; j < 360; j += 20) x.fillRect(0, j, 640, 2);\n  const v = document.createElement('video'); v.muted = true; v.srcObject = g.captureStream(30); await v.play();\n  while (!v.videoWidth) await new Promise((r) => setTimeout(r, 50));\n  await new Promise((r) => setTimeout(r, 200));\n  const c = document.createElement('canvas'); c.style.cssText = 'position:fixed;left:0;top:0;width:640px;height:360px'; document.body.append(c);\n  const comp = new GlCompositor(c); comp.backing = false;\n  const read = (on) => { comp.lensing = on; comp.draw(v, false, { x: 0.5, y: 0.5, size: 0.2, behind: 0 }, 512, 512, () => {}, { x: 256, y: 256, shadow: 60, einstein: 81, amount: 1 }); const gl = comp.gl; const W = gl.drawingBufferWidth, H = gl.drawingBufferHeight; const px = new Uint8Array(W * H * 4); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px); return { px, W, H }; };\n  const on = read(true), off = read(false); c.remove();\n  const { W, H } = on, cx = W / 2, cy = H / 2, s = W / 640;\n  const at = (img, x, y) => { const i = (Math.round(y) * W + Math.round(x)) * 4; return (img.px[i] + img.px[i + 1] + img.px[i + 2]) / 3; };\n  let near = 0, nearN = 0, far = 0, farN = 0;\n  for (let y = 0; y < H; y += 2) for (let x = 0; x < W; x += 2) { const r = Math.hypot(x - cx, y - cy) / s; const d = Math.abs(at(on, x, y) - at(off, x, y)) > 30; if (r > 25 && r < 60) { near += d; nearN++; } else if (r > 200) { far += d; farN++; } }\n  return JSON.stringify({ centreOn: at(on, cx, cy), centreOff: at(off, cx, cy), near: near / nearN, far: far / farN });\n})()\n";
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`); if (!ok) failed++; };

await send('Runtime.enable');
await send('Page.enable');
await send('Page.navigate', { url: URL_ });
check('page loads', await until('window.swarmStage !== undefined', 30000));
console.log('INFO  WebGL: ' + (await ev(`(() => { const gl = document.createElement('canvas').getContext('webgl2'); const d = gl && gl.getExtension('WEBGL_debug_renderer_info'); return gl ? (d ? gl.getParameter(d.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)) : 'none'; })()`)));
// Renderer parity (before the camera, so vision can't disturb the GPU): the same frame plan drawn by
// Canvas 2D and by WebGL2 should look the same (within ~3%: see IMPLEMENTATION.md, link and disc parity).
const parity = JSON.parse((await ev(PARITY)) ?? '[]');
for (const p of parity) console.log('INFO  parity ' + p.text);
check('WebGL2 draws the same Mote as Canvas 2D', parity.length === 3 && parity.every((p) => p.ratio > 0.97 && p.ratio < 1.05 && p.big < 0.005), parity.map((p) => `${p.name} ${p.ratio.toFixed(3)}`).join(', '));
const lensed = JSON.parse((await ev(LENS)) ?? '{}');
check("Void's lensing bends the video near it, blacks out its shadow, and leaves the room far away alone", lensed.centreOn < 8 && lensed.centreOff > 40 && lensed.near > 0.2 && lensed.far < 0.01, `centre ${lensed.centreOn?.toFixed(0)} (unlensed ${lensed.centreOff?.toFixed(0)}), near moved ${(100 * lensed.near).toFixed(0)}%, far moved ${(100 * lensed.far).toFixed(1)}%`);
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
const wantGl = /[?&]renderer=webgl/.test(URL_);
// WebGL: a GPU reset (Chrome dropping the context) falls back to Canvas 2D until Chrome restores it.
const want = wantGl ? 'webgl' : 'canvas';
const back = await until(`swarmStage.state.renderer === '${want}'`, 8000);
const losses = await ev('swarmStage.state.glLosses');
const hudLine = await ev("document.querySelector('.hud').textContent.split('\\n')[1]");
if (wantGl && !back && /blocked WebGL/.test(hudLine)) {
  // Known on this Intel Mac (headless): MediaPipe's GPU pose model makes Chrome drop the page's GPU contexts,
  // after which Chrome refuses new WebGL contexts until a reload. The Stage falls back to Canvas 2D by design.
  console.log(`WARN  renderer: WebGL2 blocked by Chrome after a GPU reset; Canvas 2D fallback is drawing — ${hudLine}`);
} else check(`renderer: ${wantGl ? 'WebGL2' : 'Canvas 2D'} is drawing`, back, `${s.fps.toFixed(0)} fps, draw ${s.drawMs.toFixed(2)} ms CPU` + (wantGl ? `, GPU resets ${losses}` : ''));
check('vision runs every camera frame', s.visionFps > 5, `${s.visionFps.toFixed(1)} fps`);
// The hand model only runs when a hand is near the character; time it directly. The fake picture has no hands,
// so these are its palm search (the costly case). Crop mode (default) also gets a crop the size a hand would have.
console.log('INFO  hand model (' + (await ev('swarmStage.state.vision.handMode')) + ' mode, no hand in view, CPU): ' + (await ev(`(() => {
  const v = swarmStage.state.vision, cam = swarmStage.state.camera;
  const stat = (ms) => { ms.sort((a, b) => a - b); return 'median ' + ms[10].toFixed(1) + ' ms, worst ' + ms[19].toFixed(1) + ' ms'; };
  const full = [], crop = [];
  for (let i = 0; i < 20; i++) full.push(v.hands(v.prepare(cam.video), performance.now() + i * 40, true, 16 / 9).ms);
  if (v.handMode !== 'crop') return 'whole frame ' + stat(full);
  const rect = { x: 0.55, y: 0.35, w: 0.3 * 9 / 16, h: 0.3 };
  for (let i = 0; i < 20; i++) crop.push(v.handInCrop(cam.video, rect, performance.now() + 1000 + i * 40, true).ms);
  return 'whole frame ' + stat(full) + ' · crop ' + stat(crop);
})()`)));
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
// Touch check (J) and the recorder (N): numbers only, shown in the camera indicator, dropped by Esc.
await key('j');
await sleep(300);
check('J: touch check opens with a readout', await ev(`!document.querySelector('.touch-lab').hidden && /touch paused|no hand|palm on body/.test(document.querySelector('.touch-readout').textContent)`), await ev(`document.querySelector('.touch-readout').textContent.split('\\n')[0]`));
await key('n');
await sleep(300);
check('N: recording shows in the camera indicator', /recording hand points/.test(await ev(`document.querySelector('.cam-indicator').textContent`)));
await key('n');
await sleep(200);
check('N again: recording stops', !/recording/.test(await ev(`document.querySelector('.cam-indicator').textContent`)));
await key('j');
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
// The HUD line that says who is moving ("mote · …", "iris · …").
const moverLine = `(document.querySelector('.hud').textContent.split('\\n').find((l) => /^(mote|iris|void) · /.test(l)) ?? '')`;
check('I: Iris fronts, and moves as Iris', Boolean(await until(`swarmStage.state.pose && /^iris/.test(${moverLine})`, 4000)), await ev(moverLine));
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
