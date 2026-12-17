// Throwaway M9.1 spike (docs/spikes/DESKTOP.md): the companion view in an Electron menu bar shell.
//
//   npm start            the menu bar app (needs `pnpm dev` running in the repo root)
//   npm run probe        measurements and feature probes, written to reports/, then quits
//
// What it tries: a transparent, always-on-top window over the work area that lets clicks through
// except where Mote (or its panel) is under the pointer; a menu bar icon and global shortcuts to
// summon, dismiss and privacy-stop; and a native helper that reads window rectangles (never titles
// or app names) without permission prompts.
const { app, BrowserWindow, Tray, Menu, globalShortcut, ipcMain, screen, nativeImage, shell, dialog } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { spawn, execFileSync } = require('node:child_process');

const BASE = process.env.SWARM_URL || 'http://127.0.0.1:5173';
const PROBE = process.argv.includes('--probe');
const HELPER = path.join(__dirname, 'bin', 'windows');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let win = null;
let tray = null;
let summoned = true;
let overMote = false;

// Runs in the page (main world): tell the shell whether the pointer is over Mote or its panel, so
// the window takes clicks only there. Forwarded mouse moves arrive even while clicks pass through;
// a slow check covers Mote moving under a still pointer.
const INSTALL = `(() => {
  if (window.__swarmDesktop) return;
  window.__swarmDesktop = true;
  let x = -1, y = -1, last = null;
  const check = () => {
    const c = window.swarmCompanion;
    if (!c || x < 0) return;
    const v = Boolean(c.hitTest(x, y));
    if (v !== last) { last = v; window.swarmDesktop.overMote(v); }
  };
  addEventListener('mousemove', (e) => { x = e.clientX; y = e.clientY; check(); }, true);
  setInterval(check, 100);
})();`;

const FEATURES = `(async () => {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  let onDevice = null;
  try {
    if (SR && typeof SR.available === 'function') onDevice = await SR.available({ langs: ['en-US'], processLocally: true });
  } catch (e) { onDevice = 'error: ' + e.message; }
  return {
    speechRecognition: Boolean(SR),
    onDeviceAvailableApi: Boolean(SR && typeof SR.available === 'function'),
    onDeviceInstallApi: Boolean(SR && typeof SR.install === 'function'),
    onDevice,
    folderPicker: typeof window.showDirectoryPicker === 'function',
    getUserMedia: Boolean(navigator.mediaDevices && navigator.mediaDevices.getUserMedia),
    reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
    state: window.swarm ? window.swarm.snapshot().state : null,
  };
})()`;

function companionUrl(extra = '') {
  return `${BASE}/companion.html?transparent${extra}`;
}

function run(js) {
  return win.webContents.executeJavaScript(js, true);
}

async function summon() {
  summoned = true;
  await run('swarmCompanion.summon()');
  refreshMenu();
}

async function dismiss() {
  summoned = false;
  await run('swarmCompanion.dismiss()');
  refreshMenu();
}

async function privacyStop() {
  summoned = false;
  await run('swarmCompanion.privacyStop()');
  refreshMenu();
}

function refreshMenu() {
  if (!tray) return;
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: summoned ? 'Dismiss Mote' : 'Summon Mote', accelerator: 'CommandOrControl+Shift+M', click: () => (summoned ? dismiss() : summon()) },
      { label: 'Privacy stop', accelerator: 'Alt+Shift+CommandOrControl+M', click: () => privacyStop() },
      { type: 'separator' },
      { label: 'Open the Habitat', click: () => shell.openExternal(`${BASE}/`) },
      { label: 'Run spike measurements', click: () => probe(false) },
      { label: 'Check: is an app fullscreen?', click: () => checkFullscreen() },
      { type: 'separator' },
      { label: 'Quit', click: () => app.quit() },
    ]),
  );
}

/** Every shell process: total CPU (% of one core) and memory (MB), sampled each second. */
async function sample(seconds) {
  app.getAppMetrics(); // the first reading of CPU is always 0
  const cpu = [];
  const mem = [];
  for (let i = 0; i < seconds; i++) {
    await sleep(1000);
    const m = app.getAppMetrics();
    cpu.push(m.reduce((a, p) => a + p.cpu.percentCPUUsage, 0));
    mem.push(m.reduce((a, p) => a + p.memory.workingSetSize, 0) / 1024);
  }
  const mean = (v) => v.reduce((a, b) => a + b, 0) / v.length;
  const r = (v) => Math.round(v * 10) / 10;
  return { cpuMean: r(mean(cpu)), cpuMax: r(Math.max(...cpu)), memMeanMB: r(mean(mem)), memMaxMB: r(Math.max(...mem)) };
}

/** Poll window rectangles at `hz` for `seconds`: time per call, and the helper's own CPU. */
function pollWindows(hz, seconds) {
  return new Promise((resolve) => {
    const own = [process.pid, ...app.getAppMetrics().map((m) => m.pid)];
    const child = spawn(HELPER, ['--hz', String(hz), '--seconds', String(seconds), ...own.flatMap((p) => ['--exclude-pid', String(p)])]);
    const polls = [];
    const cpu = [];
    let buf = '';
    child.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        try {
          polls.push(JSON.parse(line));
        } catch {}
      }
    });
    const timer = setInterval(() => {
      try {
        cpu.push(Number(execFileSync('ps', ['-o', '%cpu=', '-p', String(child.pid)]).toString().trim()));
      } catch {}
    }, 1000);
    child.on('exit', () => {
      clearInterval(timer);
      const ms = polls.map((p) => p.ms).sort((a, b) => a - b);
      const q = (f) => (ms.length ? Math.round(ms[Math.min(ms.length - 1, Math.floor(f * ms.length))] * 100) / 100 : null);
      resolve({
        hz,
        polls: polls.length,
        msMedian: q(0.5),
        msP95: q(0.95),
        msMax: q(1),
        helperCpuMean: cpu.length ? Math.round((cpu.reduce((a, b) => a + b, 0) / cpu.length) * 10) / 10 : null,
        windowsSeen: polls.length ? polls[polls.length - 1].count : null,
        fullscreenSeen: polls.some((p) => p.fullscreen),
      });
    });
  });
}

/** One look at the window list (rectangles only): is some app covering a whole display? */
function checkFullscreen() {
  if (!fs.existsSync(HELPER)) return void dialog.showMessageBox({ message: 'Build the helper first: npm run helper' });
  const own = [process.pid, ...app.getAppMetrics().map((m) => m.pid)];
  const out = JSON.parse(execFileSync(HELPER, ['--once', ...own.flatMap((p) => ['--exclude-pid', String(p)])]).toString());
  void dialog.showMessageBox({
    message: out.fullscreen ? 'Yes: a window covers a whole display.' : 'No fullscreen window seen.',
    detail: `${out.windows.length} windows on screen; read in ${out.ms.toFixed(1)} ms. Rectangles only, no titles or app names.`,
  });
}

async function probe(quit) {
  const report = {
    when: new Date().toISOString(),
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    display: (() => {
      const d = screen.getPrimaryDisplay();
      return { size: d.size, workArea: d.workArea, scaleFactor: d.scaleFactor };
    })(),
  };
  console.log('probe: features');
  report.features = await run(FEATURES);
  console.log('probe: summoned, idle (wandering off), 30 s');
  await win.loadURL(companionUrl('&wander=0'));
  await sleep(6000);
  report.summonedIdle = await sample(30);
  console.log('probe: summoned, wandering (quick), 30 s');
  await win.loadURL(companionUrl('&wander=quick'));
  await sleep(6000);
  report.summonedWandering = await sample(30);
  console.log('probe: dismissed, 30 s');
  await dismiss();
  await sleep(2000);
  report.dismissed = await sample(30);
  await summon();
  console.log('probe: window rectangles at 4 Hz, 30 s');
  report.windowPolling = fs.existsSync(HELPER) ? await pollWindows(4, 30) : 'helper not built (npm run helper)';
  fs.mkdirSync(path.join(__dirname, 'reports'), { recursive: true });
  const file = path.join(__dirname, 'reports', `report-${report.when.replace(/[:.]/g, '-')}.json`);
  fs.writeFileSync(file, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  console.log('written', file);
  if (quit) app.quit();
}

app.dock?.hide();

app.whenReady().then(async () => {
  const area = screen.getPrimaryDisplay().workArea; // below the menu bar
  // SWARM_WINDOW=strip: only the top lane Mote uses today (less graphics memory); default covers the work area.
  const strip = process.env.SWARM_WINDOW === 'strip';
  win = new BrowserWindow({
    x: area.x,
    y: area.y,
    width: area.width,
    height: strip ? Math.min(area.height, 420) : area.height,
    transparent: true,
    backgroundColor: '#00000000',
    frame: false,
    hasShadow: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    acceptFirstMouse: true,
    show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, backgroundThrottling: false },
  });
  win.setAlwaysOnTop(true, 'floating');
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.setIgnoreMouseEvents(true, { forward: true });
  ipcMain.on('over-mote', (_e, v) => {
    if (v === overMote) return;
    overMote = v;
    win.setIgnoreMouseEvents(!v, { forward: true });
  });
  win.webContents.on('did-finish-load', () => void run(INSTALL));
  // SWARM_START: a full companion URL to start on (the shared measuring script uses it).
  await win.loadURL(process.env.SWARM_START || companionUrl(PROBE ? '&wander=0' : ''));
  win.showInactive();

  tray = new Tray(nativeImage.createEmpty());
  tray.setTitle('◍');
  tray.setToolTip('Mote');
  refreshMenu();
  globalShortcut.register('CommandOrControl+Shift+M', () => (summoned ? dismiss() : summon()));
  globalShortcut.register('Alt+Shift+CommandOrControl+M', () => privacyStop());

  if (PROBE) probe(true);
});

app.on('will-quit', () => globalShortcut.unregisterAll());
