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
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${prof}`, '--window-size=1400,850', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required', 'about:blank'], { stdio: 'ignore' });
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
// Optional still frames for review: SMOKE_SHOTS=/some/dir pnpm smoke
const shot = async (name) => {
  if (!process.env.SMOKE_SHOTS) return;
  const r = await send('Page.captureScreenshot', { format: 'png' });
  (await import('node:fs')).writeFileSync(join(process.env.SMOKE_SHOTS, `${name}.png`), Buffer.from(r.result.data, 'base64'));
};
const state = () => ev('swarm.snapshot().state');
/** Poll an expression until truthy (or timeout); returns its last value. */
const until = async (expr, ms = 5000) => {
  const end = Date.now() + ms;
  let v;
  while (Date.now() < end) {
    v = await ev(expr);
    if (v) return v;
    await sleep(100);
  }
  return v;
};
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
await until('typeof swarm !== "undefined"', 15000);
check('boot wakes automatically', Boolean(await until('["waking", "idle"].includes(swarm.snapshot().state)', 3000)), await state());
check('settles to idle after stretch', Boolean(await until('swarm.snapshot().state === "idle"', 5000)), await state());

// Cursor curiosity: sweep across the stage
// Within the stage, wherever the layout puts it (leaving it would end the curiosity).
const sweep = JSON.parse(await ev('JSON.stringify(document.querySelector(".stage").getBoundingClientRect())'));
for (let i = 0; i < 15; i++) { await mouse('mouseMoved', sweep.x + sweep.width * (0.3 + i * 0.02), sweep.y + sweep.height * (0.55 + i * 0.01)); await sleep(40); }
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

// ── Audio (Chrome fake microphone) ───────────────────────────────────────
// Capture every stream the page opens, to verify tracks really end.
await ev(`(() => { const orig = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  window.__streams = []; navigator.mediaDevices.getUserMedia = async (c) => { const s = await orig(c); window.__streams.push(s); return s; }; return true; })()`);
const micButton = () => ev(`(() => { const b = document.querySelector('button.mic'); if (!b || b.hidden) return 'missing'; b.click(); return 'ok'; })()`);
check('mic button present', (await micButton()) === 'ok');
await until('swarm.audioStatus.source === "microphone" || swarm.audioStatus.error', 8000);
check('mic opens → microphone source + music mode', (await ev('swarm.audioStatus.source')) === 'microphone' && (await ev('swarm.snapshot().musicMode')) === true, await ev('swarm.audioStatus.error ?? swarm.audioStatus.label'));
check('live mic indicator shown', /MIC LIVE/.test(await ev('document.querySelector(".mic-chip").textContent')), await ev('document.querySelector(".mic-chip").textContent'));
check('track is live while capturing', (await ev('window.__streams.at(-1).getAudioTracks().every(t => t.readyState === "live")')) === true);
await key('Escape', 'Escape'); await sleep(50);
check('Esc → mic tracks ended immediately', (await ev('window.__streams.length > 0 && window.__streams.every(s => s.getTracks().every(t => t.readyState === "ended"))')) === true);
check('Esc → no audio source, music mode off', (await ev('swarm.audioStatus.source === null && swarm.snapshot().musicMode === false')) === true);
check('mic refused while privacy-stopped', (await micButton(), await sleep(300), await ev('swarm.audioStatus.source === null')) === true, await ev('swarm.audioStatus.error'));
await key('p', 'KeyP'); await until('swarm.snapshot().state === "idle"', 5000);
await micButton(); await until('swarm.audioStatus.source === "microphone" || swarm.audioStatus.error', 8000);
check('mic reopens after resume', (await ev('swarm.audioStatus.source')) === 'microphone');
await key('s', 'KeyS'); await sleep(50);
check('sleep → mic tracks ended', (await ev('window.__streams.length > 1 && window.__streams.every(s => s.getTracks().every(t => t.readyState === "ended"))')) === true);
await key('w', 'KeyW'); await sleep(2900);
// Synthetic band from the Lab
await clickBtn('♪ Synthetic band (mock)'); await sleep(2500);
check('synthetic band → music state', (await state()) === 'music', await state());
check('features flowing', (await ev('swarm.audioStatus.features && swarm.audioStatus.features.bass > 0')) === true);
check('gag suppressed while dancing', ((await key('g', 'KeyG')), await sleep(50), await state()) === 'music');
await key(' ', 'Space', 'down'); await sleep(100);
check('Space interrupts music → attentive', (await state()) === 'attentive');
await key(' ', 'Space', 'up'); await sleep(100);
check('release → back to music', (await state()) === 'music', await state());
await clickBtn('■ Stop synthetic band'); await sleep(100);
check('stop synthetic → idle', (await state()) === 'idle', await state());

// ── Communication (M4) ───────────────────────────────────────────────────
await until('swarm.snapshot().state === "idle"', 6000);
await key('/', 'Slash'); await sleep(50);
check('/ focuses the prompt', (await ev('document.activeElement && document.activeElement.id')) === 'prompt');
const send_ = (text) => ev(`(() => { const i = document.getElementById('prompt'); i.value = ${JSON.stringify(text)}; i.form.requestSubmit(); return true; })()`);
await send_('hello Mote');
check('typed prompt → thinking', (await state()) === 'thinking', await state());
check('reply presented (HI!)', Boolean(await until('swarm.snapshot().current && swarm.snapshot().current.caption === "HI!"', 3000)), await ev('JSON.stringify(swarm.snapshot().current)'));
check('conversation panel shows both turns, labeled scripted', (await ev('(() => { const p = document.querySelector(".convo"); return !p.hidden && p.querySelectorAll("li").length === 2 && /SCRIPTED/.test(p.textContent); })()')) === true);
await until('swarm.snapshot().state === "idle"', 8000);
// ── Knowledge (M5): real local search over the labeled fixture vault ──
check('fixture vault labeled in the Habitat', (await ev('[...document.querySelectorAll(".chip, .chip-btn")].some((c) => /fixture vault \\(13\\)/.test(c.textContent))')) === true);
// The stage must not change size when a long reply appears (resizing clears the canvas: a flash).
await ev(`(() => { const c = document.querySelector('.stage canvas'); window.__stageResizes = 0; window.__stageObs = new ResizeObserver(() => window.__stageResizes++); window.__stageObs.observe(c); return true; })()`);
await sleep(100);
await ev('window.__stageResizes = 0');
await send_('What does array_merge do with numeric keys?');
check('missing topic → search spin', Boolean(await until('swarm.snapshot().current && swarm.snapshot().current.kind === "search"', 2000)));
check('missing topic → shrug, nothing faked', Boolean(await until('swarm.snapshot().current && swarm.snapshot().current.kind === "discover" && swarm.snapshot().current.variant === "none"', 4000)));
check('missing topic → honest reply, no sources', Boolean(await until('(() => { const l = [...document.querySelectorAll(".convo li")].at(-1); return l && /found (nothing|only loose matches)/.test(l.textContent) && !l.querySelector(".citations"); })()', 4000)));
await until('swarm.snapshot().state === "idle"', 12000);
check('stage keeps its size through a long reply (no canvas clear)', (await ev('window.__stageResizes')) === 0, `${await ev('window.__stageResizes')} resize(s)`);
await ev('window.__stageObs.disconnect()');
const t0 = Date.now();
await send_('How do I fix a blurry canvas');
check('known question → zooms on the real note id', Boolean(await until('swarm.snapshot().current && swarm.snapshot().current.kind === "discover" && swarm.snapshot().current.referenceId === "kb-canvas-hidpi"', 5000)));
await shot('m5-discover');
check('search spin lasted ≥ 2 s', Date.now() - t0 >= 1900, `${Date.now() - t0} ms`);
check('answer cites the note in the panel', Boolean(await until('(() => { const l = [...document.querySelectorAll(".convo li")].at(-1); return l && /kb-canvas-hidpi\\]/.test(l.textContent) && l.querySelector(".citations"); })()', 5000)));
await ev('(() => { const d = document.querySelector(".convo li:last-child details.cite"); d.open = true; d.dispatchEvent(new Event("toggle")); return true; })()');
check('open note shows its text (plain)', Boolean(await until('/devicePixelRatio/.test(document.querySelector(".convo li:last-child .note-text").textContent)', 2000)));
await shot('m5-cited-answer');
await ev('document.querySelector(".next-result").click()');
check('next result → zooms on the next retrieved note', Boolean(await until('swarm.snapshot().current && swarm.snapshot().current.kind === "discover" && swarm.snapshot().current.referenceId === "kb-canvas-hidpi-old"', 4000)));
check('next result answer is ranked', Boolean(await until('/Result 2 of 2/.test([...document.querySelectorAll(".convo li")].at(-1).textContent)', 4000)));
await until('swarm.snapshot().state === "idle"', 12000);
await send_('tell me a joke');
check('joke → joke flourish', Boolean(await until('swarm.snapshot().current && swarm.snapshot().current.variant === "joke"', 3000)));
await until('swarm.snapshot().state === "idle"', 12000);
await send_('juggle');
check('"juggle" → juggling habit', Boolean(await until('swarm.snapshot().current && swarm.snapshot().current.variant === "juggle"', 3000)));
await ev('document.activeElement.blur()');
await key('Escape', 'Escape'); await sleep(50);
await key('p', 'KeyP');
results.push('INFO  push-to-talk: ' + (await ev('document.querySelector(".speech").nextElementSibling.nextElementSibling.textContent')));

// ── Weather (opt-in network check: SMOKE_NETWORK=1; uses the generic city "Berlin") ──
check('weather is off by default', (await ev('document.querySelector(".habitat-bar .chip:not([hidden])") && [...document.querySelectorAll(".chip")].some((c) => c.textContent === "offline")')) === true);
if (process.env.SMOKE_NETWORK === '1') {
  await ev(`(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent.startsWith('Weather')); b.click(); const i = document.querySelector('input[aria-label="City for weather"]'); i.value = 'Berlin'; i.form.requestSubmit(); return true; })()`);
  check('city search returns places', Boolean(await until(`[...document.querySelectorAll('#weather-panel .grid-buttons button')].length > 0`, 8000)));
  await ev(`document.querySelector('#weather-panel .grid-buttons button').click()`);
  check('live weather chip with Open-Meteo credit', Boolean(await until(`[...document.querySelectorAll('.chip')].some((c) => !c.hidden && /°C/.test(c.textContent)) && /Open-Meteo/.test(document.querySelector('.credits').textContent)`, 8000)));
  check('runtime got live (non-mock) weather', (await ev('(() => { const w = swarm.snapshot().context.weather; return !!w && w.mock === false; })()')) === true);
  results.push('INFO  weather: ' + (await ev(`[...document.querySelectorAll('.chip')].find((c) => /°C/.test(c.textContent)).textContent`)));
  check('forecast details arrived (today, sunset)', (await ev(`!!swarm.liveReadingForSmoke?.today?.sunset`)) === true);
  await until('swarm.snapshot().state === "idle"', 12000);
  await send_('when is sunset?');
  check('"when is sunset?" answers from the live forecast', Boolean(await until(`/sunset \\d\\d:\\d\\d/.test([...document.querySelectorAll('.convo li')].at(-1)?.textContent ?? '')`, 5000)));
  results.push('INFO  air: ' + (await ev(`swarm.liveReadingForSmoke?.air ? 'AQI ' + swarm.liveReadingForSmoke.air.usAqi : 'no air data'`)));
  await ev(`[...document.querySelectorAll('button')].find((x) => x.textContent === 'Turn off').click()`);
  check('turn off clears weather and forgets the city', (await ev(`swarm.snapshot().context.weather === null && JSON.parse(localStorage.getItem('swarm.weather.v1')).mode === 'off'`)) === true);
}

// ── Creative partner (M7) ──
await until('swarm.snapshot().state === "idle"', 12000);
await send_('Give me an experiment involving guitar, AI and video');
check('ideas → three idea cards citing project notes', Boolean(await until(`(() => { const l = [...document.querySelectorAll('.convo li')].at(-1); return l && l.querySelectorAll('.idea').length === 3 && /proj-riff-videos/.test(l.textContent); })()`, 7000)));
await ev(`[...document.querySelectorAll('.convo li:last-child .idea button')].find((b) => b.textContent === 'Accept').click()`);
check('accept → brief actions', Boolean(await until(`[...document.querySelectorAll('.convo li:last-child .idea.accepted button')].some((b) => /Download brief/.test(b.textContent))`, 2000)));
await shot('m7-ideas');
await ev(`[...document.querySelectorAll('.convo li:last-child .idea.accepted button')].find((b) => /Save brief/.test(b.textContent)).click()`);
check('save brief → local inbox', Boolean(await until(`JSON.parse(localStorage.getItem('swarm.inbox.v1') || '[]').some((f) => f.path.startsWith('Inbox/brief-'))`, 3000)));
await ev(`localStorage.removeItem('swarm.inbox.v1'); localStorage.removeItem('swarm.ideas.v1'); true`);

// ── Learning loop (M6) ──
check('notes panel: research off by default', (await ev(`(() => { const c = document.querySelector('[aria-controls="notes-panel"]'); return !!c && /fixture vault/.test(c.textContent) && !/research on/.test(c.textContent) && swarm.researchEnabled === false; })()`)) === true);
if (process.env.SMOKE_NETWORK === '1') {
  await until('swarm.snapshot().state === "idle" || swarm.snapshot().state === "presenting"', 9000);
  await ev('swarm.setResearchEnabled(true)');
  await send_('What is a theremin?');
  check('research → external search pose', Boolean(await until('swarm.snapshot().current && swarm.snapshot().current.variant === "external"', 6000)));
  check('research → sourced answer with link and draft', Boolean(await until(`(() => { const l = [...document.querySelectorAll('.convo li')].at(-1); return l && /From Wikipedia/.test(l.textContent) && l.querySelector('a[href^="https://en.wikipedia.org/wiki/"]') && /Draft provisional note/.test(l.textContent); })()`, 20000)));
  await ev(`[...document.querySelectorAll('.proposal button')].find((b) => b.textContent === 'Save to Inbox').click()`);
  check('save → confirmed in local inbox', Boolean(await until(`JSON.parse(localStorage.getItem('swarm.inbox.v1') || '[]').length === 1 && /Saved “/.test(document.querySelector('.convo').textContent)`, 4000)));
  results.push('INFO  research: ' + (await ev(`[...document.querySelectorAll('.convo li')].filter((l) => /From Wikipedia/.test(l.textContent)).at(-1).querySelector('a').textContent`)));
  await ev(`[...document.querySelectorAll('.proposal button')].find((b) => b.textContent === 'Undo save').click()`);
  check('undo save removes it', Boolean(await until(`JSON.parse(localStorage.getItem('swarm.inbox.v1') || '[]').length === 0`, 4000)));
  await ev('swarm.setResearchEnabled(false)');
}

// ── Cultural awareness (M8) ──
check('what’s new + suggestions off by default', (await ev('swarm.topicalEnabled === false && swarm.proactive === false && swarm.publicMode === false')) === true);
await ev('swarm.setPublicMode(true)');
check('public mode hides vault name', Boolean(await until(`document.querySelector('[aria-controls="notes-panel"]').textContent.includes('hidden (public mode)')`, 2000)));
await ev('swarm.setPublicMode(false)');
if (process.env.SMOKE_NETWORK === '1') {
  await until('swarm.snapshot().state === "idle"', 12000);
  await ev('swarm.setTopicalEnabled(true)');
  await send_("what's new?");
  check('what’s new → real check, dated reply (or honest nothing)', Boolean(await until(`(() => { const l = [...document.querySelectorAll('.convo li')].at(-1); return l && (/official GitHub release/.test(l.textContent) && l.querySelector('a[href^="https://github.com/"]') || /Nothing new in the last 30 days/.test(l.textContent)); })()`, 20000)));
  results.push('INFO  what’s new: ' + (await ev(`[...document.querySelectorAll('.convo li')].at(-1).querySelector('.text').textContent.slice(0, 160)`)));
  await ev('swarm.setTopicalEnabled(false)');
}

// Voice Lab (proposal): off by default, captioned, silent under privacy stop
{
  const vq = (js) => ev(`(() => { const v = document.querySelector('.voice-lab'); if (!v) return 'missing'; ${js} })()`);
  const vbtn = (label) => vq(`const b = [...v.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(label)}); if (!b) return 'missing'; b.click(); return 'ok';`);
  const vcap = () => vq(`return v.querySelector('.voice-caption').textContent;`);
  await until('!["stopped", "dormant"].includes(swarm.snapshot().state)', 5000);
  check('Voice Lab present, sound off by default', (await vq(`return v.querySelector('input[type=checkbox]').checked;`)) === false);
  await vbtn('celebrate');
  check('intent with sound off → caption only', /delighted.*\(sound is off\)/.test(await vcap()), await vcap());
  await vq(`v.querySelector('input[type=checkbox]').click(); return 'ok';`);
  await sleep(300);
  await vbtn('discover');
  const cap = await vcap();
  check('sound on → plays with caption', /climbing run/.test(cap) && !/\(sound is off|\(silent/.test(cap), cap);
  check('grain stats shown', /\d+ grains/.test(await vq(`return v.querySelector('.msg').textContent;`)));
  await vbtn('wow');
  check('word plays (formant voice)', /says “wow”/.test(await vcap()) && !/\(silent|sound is off/.test(await vcap()), await vcap());
  await sleep(700);
  await vbtn('burp');
  check('burp plays', /Mote (burps|lets out a little burp|does a big, rumbly burp)\.$/.test(await vcap()), await vcap());
  await sleep(900);
  await vbtn('purr');
  check('purr plays, body hums along', /Mote purrs/.test(await vcap()) && Boolean(await until('swarm.body.vocalFrame.level > 0.1', 800)), await vcap());
  await sleep(2500);
  await shot('voice-lab');
  await key('Escape', 'Escape');
  await vbtn('notice');
  check('privacy stop → Mote stays silent', /silent: privacy stop/.test(await vcap()), await vcap());
  await key('p', 'KeyP');
  await vq(`v.querySelector('input[type=checkbox]').click(); return 'ok';`);
  check('voice off again', (await ev('swarm.voiceEnabled')) === false);
  // Voice in responses: V toggles; delight sounds, the body moves, a caption shows.
  await until('swarm.snapshot().state === "idle"', 8000);
  await key('v', 'KeyV');
  check('V turns the voice on', Boolean(await until('swarm.voiceEnabled', 2000)));
  await key('d', 'KeyD');
  check('delight → body moves with the sound', Boolean(await until('swarm.body.vocalFrame.level > 0.2', 1500)), String(await ev('swarm.body.vocalFrame.level')));
  check('habitat captions the sound', /♪ Mote makes a bouncing arpeggio/.test(await ev(`document.querySelector('.voice-line').textContent`)), await ev(`document.querySelector('.voice-line').textContent`));
  check('Lab logs the runtime decision', /celebrate → celebrate/.test(await vq(`return v.querySelector('ol').textContent;`)));
  await shot('voice-response');
  await key('v', 'KeyV');
  check('V turns it off', (await until('!swarm.voiceEnabled', 2000)) !== undefined && (await ev('swarm.voiceEnabled')) === false);
}

// ── Play and utilities: focus timer, touch gestures, catch ──
await ev('document.activeElement && document.activeElement.blur()');
await until('["idle","curious"].includes(swarm.snapshot().state)', 12000);
await key('f', 'KeyF');
check('F starts a focus session → hourglass', Boolean(await until('swarm.snapshot().state === "focus"', 2000)), await state());
check('timer chip and tab title count down', Boolean(await until(`[...document.querySelectorAll('.chip')].some((c) => !c.hidden && /Focus 2[45]:[0-9][0-9]/.test(c.textContent)) && /Focus 2[45]:[0-9][0-9]/.test(document.title)`, 2000)));
await sleep(1800);
await shot('focus-hourglass');
check('a habit is suppressed while focusing', ((await ev(`swarm.dispatch({ type: 'habit.trigger', habitId: 'zoomies' })`)), await state()) === 'focus');
await key('f', 'KeyF');
check('F again stops it', Boolean(await until('swarm.snapshot().state === "idle" && !swarm.play.timer.current', 2000)), await state());
// Drag Mote by the body and flick it.
const box = await ev(`(() => { const r = document.querySelector('.stage canvas').getBoundingClientRect(); const c = swarm.body.surfaceCenter; return { x: r.left + c.x * r.width, y: r.top + c.y * r.height, w: r.width, h: r.height }; })()`);
await until('swarm.snapshot().state === "idle"', 5000);
await mouse('mousePressed', box.x, box.y, { button: 'left', clickCount: 1 });
for (let i = 1; i <= 6; i++) { await mouse('mouseMoved', box.x + i * 25, box.y - i * 18, { button: 'left' }); await sleep(16); }
check('press and drag on the body picks Mote up', (await ev('swarm.snapshot().current && swarm.snapshot().current.variant')) === 'hold');
// The flick itself: a quick burst of moves and an immediate release (the check above took time).
// Sent together, not one round trip at a time: on a busy machine those could spread the moves
// past the ~100 ms a throw is measured over, and the release would read as a drop.
await Promise.all([
  ...[1, 2, 3, 4].map((i) => mouse('mouseMoved', box.x + 150 + i * 12, box.y - 108 - i * 9, { button: 'left' })),
  mouse('mouseReleased', box.x + 200, box.y - 144, { button: 'left', clickCount: 1 }),
]);
check('a flick throws it', (await ev('swarm.snapshot().current && swarm.snapshot().current.variant')) === 'flung', await ev('JSON.stringify(swarm.snapshot().current)'));
await sleep(300);
await shot('touch-flung');
await until('swarm.snapshot().state === "idle"', 6000);
// Stroke slowly across the body: petting.
await sleep(800);
const box2 = await ev(`(() => { const r = document.querySelector('.stage canvas').getBoundingClientRect(); const c = swarm.body.surfaceCenter; return { x: r.left + c.x * r.width, y: r.top + c.y * r.height }; })()`);
for (let i = 0; i < 40; i++) { await mouse('mouseMoved', box2.x - 40 + (i % 20) * 4, box2.y + 5 * Math.sin(i / 4)); await sleep(30); }
check('slow strokes on the body pet Mote', (await ev('swarm.snapshot().current && swarm.snapshot().current.variant')) === 'pet', await ev('JSON.stringify(swarm.snapshot().current)'));
await shot('touch-pet');
await mouse('mouseMoved', 5, 5); await sleep(900);
await until('swarm.snapshot().state === "idle"', 4000);
// Catch.
await key('c', 'KeyC');
check('C starts catch', Boolean(await until('swarm.snapshot().state === "game"', 2000)), await state());
check('Mote tosses the ball', Boolean(await until('swarm.play.gameState && swarm.play.gameState.phase === "flying"', 3000)));
await sleep(350);
await shot('catch-toss');
const ball = await ev(`(() => { const r = document.querySelector('.stage canvas').getBoundingClientRect(); const b = swarm.play.gameState.ball; const u = swarm.body.viewUnits; return { x: r.left + (b.x / u.w + 0.5) * r.width, y: r.top + (b.y / u.h + 0.5) * r.height }; })()`);
await mouse('mousePressed', ball.x, ball.y, { button: 'left', clickCount: 1 });
await sleep(50);
check('clicking the ball catches it', (await ev('swarm.play.gameState.phase')) === 'owner', await ev('swarm.play.gameState.phase'));
await mouse('mouseReleased', ball.x, ball.y, { button: 'left', clickCount: 1 });
check('Mote catches the lob back (streak 2)', Boolean(await until('swarm.play.gameState && swarm.play.gameState.streak === 2', 4000)), await ev('JSON.stringify(swarm.play.gameState)'));
check('streak chip shows it', (await ev(`[...document.querySelectorAll('.chip')].some((c) => !c.hidden && /streak 2/.test(c.textContent))`)) === true);
await key('c', 'KeyC');
check('C again ends the game', Boolean(await until('swarm.snapshot().state !== "game" && !swarm.play.gameRunning', 2000)));

// Tuner: the mock string through the whole pipeline, then the real (fake-device) mic via the button.
await ev('swarm.startSyntheticTuner()');
check('mock string → tuning state', Boolean(await until('swarm.snapshot().state === "tuning"', 2000)), await state());
check('tuner reads a flat low E', Boolean(await until('swarm.tunerStatus && swarm.tunerStatus.note && swarm.tunerStatus.note.name === "E" && swarm.tunerStatus.note.cents < -10', 2000)), await ev('JSON.stringify(swarm.tunerStatus)'));
check('tuner line shows it for reading', Boolean(await until(`(() => { const c = document.querySelector('.tuner-line'); return !!c && !c.hidden && /E2 · \\d+ cents flat/.test(c.textContent); })()`, 1500)), await ev(`document.querySelector('.tuner-line') && document.querySelector('.tuner-line').textContent`));
await sleep(600);
await shot('tuner-flat');
check('then in tune', Boolean(await until('swarm.tunerStatus && swarm.tunerStatus.inTune', 6000)));
await shot('tuner-in-tune');
await ev('swarm.stopAudio()');
check('stopping leaves tuning', Boolean(await until('swarm.snapshot().state !== "tuning" && !swarm.tunerStatus', 2000)), await state());
const tunerBtn = await ev(`(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === '🎸 Tuner' && !x.hidden); if (!b) return null; b.click(); return true; })()`);
check('Tuner button opens the mic for tuning', tunerBtn === true && Boolean(await until('swarm.snapshot().tunerMode && swarm.audioStatus.source === "microphone"', 4000)), await ev('JSON.stringify([swarm.audioStatus.source, swarm.snapshot().tunerMode, swarm.audioStatus.error])'));
await key('Escape', 'Escape');
check('Esc closes the tuner mic', Boolean(await until('!swarm.audioStatus.source && !swarm.snapshot().tunerMode', 2000)));
await key('p', 'KeyP');
await until('swarm.snapshot().state !== "stopped"', 2000);

// Iris: the swarm becomes a red eye and reports status (text; voice is off in the smoke run).
await ev('swarm.submitPrompt("status report")');
check('“status report” → the swarm becomes Iris', Boolean(await until('swarm.snapshot().state === "guest" && swarm.snapshot().guest === "iris"', 6000)), await state());
check('Iris’s report is in the conversation, labelled Iris', Boolean(await until(`[...document.querySelectorAll('.convo-list li.guest')].some((li) => /^Iris/.test(li.querySelector('.who').textContent) && /AI model: not connected/.test(li.textContent))`, 2000)));
check('the dots formed the eye', Boolean(await until('swarm.body.formationAmount > 0.9', 4000)), String(await ev('swarm.body.formationAmount')));
await shot('iris-eye');
check('the eye brightens on a loud syllable…', Boolean(await until('swarm.body.formationVoice > 0.6', 6000)));
await shot('iris-loud');
check('…and dims in a pause', Boolean(await until('swarm.snapshot().state === "guest" && swarm.body.formationVoice < 0.04', 4000)));
await shot('iris-quiet');
check('Iris steps back afterwards', Boolean(await until('swarm.snapshot().state !== "guest"', 40000)), await state());
check('…and Mote is Mote again', Boolean(await until('swarm.body.formationAmount === 0', 4000)));

// Faces: a typed emoji is mirrored; each face forms on the body with its own body language.
for (const [prompt, face] of [['😢', 'sad'], ['make an angry face', 'angry'], ['😳', 'embarrassed'], ['🤪', 'goofy'], ['😬', 'cringe'], ['🙂', 'smile']]) {
  await until('swarm.snapshot().state === "idle"', 8000);
  await ev(`swarm.submitPrompt(${JSON.stringify(prompt)})`);
  const ok = Boolean(await until(`swarm.snapshot().state === "presenting" && swarm.snapshot().current?.symbol === ${JSON.stringify(face)}`, 4000));
  check(`${prompt} → Mote makes the ${face} face`, ok, await state());
  await sleep(900);
  await shot(`face-${face}`);
}

// Void: the swarm becomes a black hole and introduces itself honestly.
await ev('swarm.submitPrompt("talk to void")');
check('“talk to void” → the swarm becomes Void', Boolean(await until('swarm.snapshot().state === "guest" && swarm.snapshot().guest === "void"', 6000)), await state());
check('Void’s introduction is in the conversation, labelled Void', Boolean(await until(`[...document.querySelectorAll('.convo-list li.guest')].some((li) => /^Void/.test(li.querySelector('.who').textContent) && /no AI model connected/.test(li.textContent))`, 2000)));
check('the dots formed the black hole, centre unlit', Boolean(await until('swarm.body.formationAmount > 0.9 && swarm.body.formationHole > 0.3', 4000)), String(await ev('swarm.body.formationAmount')));
await shot('void-disk');
check('the disk swells on a loud syllable', Boolean(await until('swarm.body.formationVoice > 0.6', 6000)));
await shot('void-loud');
await sleep(2500);
await shot('void-later');
check('Void steps back afterwards', Boolean(await until('swarm.snapshot().state !== "guest"', 40000)), await state());
check('…and Mote is Mote again (after Void)', Boolean(await until('swarm.body.formationAmount === 0', 4000)));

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
