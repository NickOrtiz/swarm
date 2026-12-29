import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// Renders the app icon and the menu bar icon from Mote's mark (public/favicon.svg) with headless Chrome:
//   node desktop/render-icons.mjs public/favicon.svg <out dir>
// then copy app-icon.png to desktop/, tray.png to desktop/src-tauri/icons/, hangar-icon.png to docs/, and run `tauri icon app-icon.png -o src-tauri/icons`.
const [,, svgPath, outDir] = process.argv;
const svg = readFileSync(svgPath, 'utf8');
const PORT = 9343;
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), 'cdp-icon-'))}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let t; for (let i = 0; i < 80; i++) { try { t = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json(); if (t.length) break; } catch {} await sleep(100); }
const ws = new WebSocket(t.find((x) => x.type === 'page').webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r));
let id = 0; const pend = new Map();
ws.addEventListener('message', (m) => { const d = JSON.parse(m.data); if (pend.has(d.id)) { pend.get(d.id)(d); pend.delete(d.id); } });
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
async function render(html, size, name) {
  await send('Emulation.setDeviceMetricsOverride', { width: size, height: size, deviceScaleFactor: 1, mobile: false });
  await send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });
  await send('Page.navigate', { url: 'data:text/html;base64,' + Buffer.from(`<html><body style="margin:0;background:transparent">${html}</body></html>`).toString('base64') });
  await sleep(600);
  const r = await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: size, height: size, scale: 1 } });
  writeFileSync(join(outDir, name), Buffer.from(r.result.data, 'base64'));
}
await send('Page.enable');
// App icon: the favicon on macOS's grid (an 824 px tile centred in 1024).
const tile = svg.replace('<svg ', '<svg width="824" height="824" style="position:absolute;left:100px;top:100px" ');
await render(tile, 1024, 'app-icon.png');
// Menu bar: the ring and dot only, black on clear (macOS tints template images). 44 px = 22 pt at 2x;
// the mark fills about 16 pt of that, with room around it like the system's own menu bar icons.
const tray = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-0.5 -1.5 34 34" width="44" height="44">
  <circle cx="15.5" cy="16.5" r="9" fill="none" stroke="#000" stroke-width="3.4" stroke-linecap="round" stroke-dasharray="44 12.5"/>
  <circle cx="24.6" cy="7.6" r="2.6" fill="#000"/></svg>`;
await render(tray, 44, 'tray.png');
// Hangar's picture (docs/hangar-icon.png): the menu bar mark, larger and with less room around it.
await render(tray.replace('-0.5 -1.5 34 34', '3.5 3.6 25 25').replace('width="44" height="44"', 'width="512" height="512"'), 512, 'hangar-icon.png');
ws.close(); chrome.kill();
