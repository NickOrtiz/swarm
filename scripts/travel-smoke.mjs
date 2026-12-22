// Drives the travel page (three pretend devices) in headless Chrome. Needs the dev server.
// Usage: node scripts/travel-smoke.mjs   (SMOKE_URL, CHROME and SMOKE_SHOTS=/some/dir as in browser-smoke.mjs)
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT = 9334;
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), 'cdp-'))}`, '--window-size=1400,850', 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
try {
  let page;
  for (let i = 0; i < 80 && !page; i++) {
    try { page = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find((t) => t.type === 'page'); } catch {}
    if (!page) await sleep(100);
  }
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r));
  let id = 0;
  const pending = new Map();
  const problems = [];
  ws.addEventListener('message', (m) => {
    const msg = JSON.parse(m.data);
    pending.get(msg.id)?.(msg);
    pending.delete(msg.id);
    if (msg.method === 'Runtime.exceptionThrown') problems.push(msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text);
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') problems.push(msg.params.args.map((a) => a.value ?? a.description).join(' '));
    if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') problems.push(msg.params.entry.text);
  });
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true })).result?.result?.value;
  const shot = async (name) => {
    if (!process.env.SMOKE_SHOTS) return;
    const r = await send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(join(process.env.SMOKE_SHOTS, `${name}.png`), Buffer.from(r.result.data, 'base64'));
  };
  const until = async (expr, ms = 8000) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) if (await ev(expr)) return true;
    return false;
  };
  const check = (name, ok, detail = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`); };
  const here = "[...swarmTravel.devices].filter(([, d]) => d.traveler.here).map(([id]) => id).join()";
  const D = (d) => `swarmTravel.devices.get('${d}')`;

  await send('Runtime.enable'); await send('Log.enable'); await send('Page.enable');
  await send('Page.navigate', { url: process.env.SMOKE_URL ?? 'http://127.0.0.1:5173/travel.html' });
  check('Mote comes out on the Mac', await until(`globalThis.swarmTravel && ${here} === 'mac'`));
  await sleep(2500);
  await ev(`${D('laptop')}.summon()`);
  check('summoned on the laptop, it streams off the Mac', await until(`${D('mac')}.world.body.transitMode === 'out'`));
  await sleep(700); await shot('1-leaving');
  check('and arrives on the laptop only', await until(`${here} === 'laptop'`));
  await sleep(550); await shot('2-arriving');
  await sleep(2500); await shot('3-arrived');
  await ev(`${D('laptop')}.say('tell the mac: back up the photos')`);
  await until(`${D('laptop')}.world.body.transitMode === 'out'`);
  await sleep(350); await shot('4a-carrying');
  await sleep(150); await shot('4b-carrying');
  check('it carries a message to the Mac', await until(`${here} === 'mac' && document.querySelector('.card:not([hidden]) .text')?.textContent === 'back up the photos'`));
  await sleep(2400); await shot('5-note-open');
  check('awake while it holds the message up', await ev(`${D('mac')}.world.snapshot().state !== 'dormant' && ${D('mac')}.world.body.nestAmount === 0`));
  await sleep(3500);
  await ev(`${D('phone')}.flip('locked', true)`); await sleep(300);
  await ev(`${D('mac')}.say('tell the phone: buy milk')`);
  check('a message for a locked phone waits', await until(`${D('mac')}.traveler.waiting.length === 1`) && (await ev(here)) === 'mac');
  await shot('6-waiting');
  await ev(`${D('mac')}.restart()`);
  check('after a restart it still waits, and what was brought is still on show', await ev(`${D('mac')}.traveler.waiting.length === 1 && document.querySelector('.card:not([hidden]) .text')?.textContent === 'back up the photos'`));
  await ev(`${D('mac')}.summon()`); await until(`${here} === 'mac'`);
  await ev(`${D('phone')}.flip('locked', false)`);
  check('and goes once it can', await until(`${here} === 'phone'`, 20000));
  await sleep(1500);
  check('the empty devices are asleep', await ev(`['mac','laptop'].every((d) => swarmTravel.devices.get(d).world.snapshot().state === 'dormant')`), await ev(`['mac','laptop'].map((d) => swarmTravel.devices.get(d).world.snapshot().state).join()`));
  check('no errors in the console', problems.length === 0, problems.join(' | '));
} finally {
  chrome.kill();
}
process.exit(failed ? 1 : 0);
