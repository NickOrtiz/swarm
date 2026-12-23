// Two real copies of the desktop app on this computer, paired and sharing one Mote over its Tailscale
// address (docs/TRAVEL.md, T2). Development build only; needs the dev server (pnpm dev) and Tailscale on.
//   (cd desktop/src-tauri && cargo build) && node desktop/travel-check.mjs
// Both use throwaway settings. Two Motes' windows show for under a minute.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const BIN = join(dirname(fileURLToPath(import.meta.url)), 'src-tauri/target/debug/mote-desktop');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (name, ok, detail = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
};

class App {
  constructor(name) {
    this.name = name;
    this.dir = mkdtempSync(join(tmpdir(), 'mote-travel-'));
    this.start();
  }
  start() {
    this.asked = 0;
    this.answers = new Map();
    this.app = spawn(BIN, [], { env: { ...process.env, MOTE_DRIVE: '1', MOTE_QUERY: '&awake&wander=0&travel=quick&ears=0', MOTE_VAULT_CONFIG: join(this.dir, 'vault') }, stdio: ['pipe', 'pipe', 'pipe'] });
    createInterface({ input: this.app.stdout }).on('line', (l) => {
      const m = /^DRIVE (\d+) (.*)$/.exec(l);
      if (m) this.answers.get(Number(m[1]))?.(m[2]);
    });
    this.app.stderr.on('data', (d) => process.env.VERBOSE && console.error(this.name, String(d).trim()));
  }
  /** Null when there's no answer (the page is still loading, say). */
  async ev(window, js) {
    const out = await Promise.race([new Promise((r) => { const n = ++this.asked; this.answers.set(n, r); this.app.stdin.write(`${n} ${window} ${js}\n`); }), sleep(1500).then(() => 'null')]);
    try { return JSON.parse(out); } catch { return out; }
  }
  async until(window, js, ms = 9000) {
    let v;
    for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) if ((v = await this.ev(window, js)) === true) return true;
    return false;
  }
  /** A command from the Settings window, waited for. */
  async call(command, args = {}) {
    await this.ev('settings', `(window.__r = null, window.__TAURI_INTERNALS__.invoke(${JSON.stringify(command)}, ${JSON.stringify(args)}).then((v) => (window.__r = [true, v ?? null]), (e) => (window.__r = [false, String(e)])), 1)`);
    await this.until('settings', 'window.__r !== null');
    return this.ev('settings', 'window.__r');
  }
  stop() { this.app.kill(); }
  async restart() {
    const gone = new Promise((r) => this.app.once('exit', r));
    this.stop();
    await gone;
    this.start();
    await this.until('mote', '!!window.__swarmDesktop', 20_000);
    await this.ev('settings', 'open');
  }
}
// With the display asleep the pages are hidden and Mote stands still, so half of this would fail.
if (process.platform === 'darwin') spawn('caffeinate', ['-d', '-u', '-w', String(process.pid)], { stdio: 'ignore' });
const HERE = 'window.swarmCompanion.isSummoned()';
const apps = [new App('a'), new App('b')];
const [a, b] = apps;
try {
  for (const x of apps) {
    if (!(await x.until('mote', '!!window.__swarmDesktop', 20_000))) throw new Error(`${x.name} didn't start`);
    await x.ev('settings', 'open');
    await x.until('settings', '!!document.querySelector("form")');
    await x.call('devices_on', { on: true });
    await x.until('settings', 'document.body.innerText.includes("Connected over Tailscale")');
  }
  check('both listen on Tailscale', await a.until('settings', 'document.body.innerText.includes("Connected over")') && await b.until('settings', 'document.body.innerText.includes("Connected over")'), await a.ev('settings', 'document.querySelector("#travel-status").innerText'));
  await a.call('devices_rename', { id: (await a.call('devices_state'))[1].me.id, name: 'Desk' });
  await b.call('devices_rename', { id: (await b.call('devices_state'))[1].me.id, name: 'Laptop' });
  const [, code] = await a.call('devices_code');
  const wrong = await b.call('devices_ask', { code: code.slice(0, -1) + (code.endsWith('A') ? 'B' : 'A') });
  check('a wrong code is refused', wrong[0] === false, wrong[1]);
  const paired = await b.call('devices_ask', { code });
  check('the right one pairs them', paired[0] === true && paired[1] === 'Desk', String(paired[1]));
  check('both find each other', await a.until('settings', 'document.body.innerText.includes("in touch") && !document.body.innerText.includes("not in touch")', 12_000) && await b.until('settings', '!document.body.innerText.includes("not in touch")', 12_000));

  await a.ev('mote', 'window.__swarmDesktop.command("summon")');
  check('Mote comes out on the desk', await a.until('mote', HERE));
  const SHOWN = `[...document.querySelectorAll('.solid')].filter((e) => !e.closest('[hidden]') && getComputedStyle(e).display !== 'none').length`;
  check('with nothing around it', (await a.ev('mote', SHOWN)) === 0, String(await a.ev('mote', SHOWN.replace(').length', ').map((e) => e.className + ": " + e.innerText).join(" | ")'))));
  await a.ev('mote', 'window.__swarmDesktop.command("buttons-on")');
  check('the buttons open when asked', (await a.ev('mote', SHOWN)) === 1);
  await a.ev('mote', 'window.__swarmDesktop.command("buttons-off")');
  // The Settings window: a click there reaches Mote, and a change made elsewhere shows there.
  const BOX = (name) => `document.querySelector('[aria-describedby="about-${name}"]')`;
  await a.ev('settings', `(${BOX('buttons')}.click(), 1)`);
  check('a click in Settings opens the buttons', await a.until('mote', `${SHOWN} === 1`, 3000));
  await a.ev('mote', 'window.__swarmDesktop.command("buttons-off")');
  check('closed elsewhere, Settings shows it', await a.until('settings', `${BOX('buttons')}.checked === false`, 4000));
  const odd = await a.call('settings_set', { name: 'summon', on: true });
  check('Settings takes only settings', odd[0] === false, odd[1]);
  await sleep(1500);
  let t = Date.now();
  await b.ev('mote', 'window.__swarmDesktop.command("summon")');
  check('summoned on the laptop, it leaves the desk', await a.until('mote', `!${HERE}`));
  check('and arrives', await b.until('mote', `window.swarmCompanion.travel().phase === 'here' && window.swarmCompanion.travel().transit !== 'gone'`), `${Date.now() - t} ms`);
  await sleep(2500);
  await b.ev('mote', 'window.swarmCompanion.ask("tell the desk: back up the photos")');
  check('it carries a message to a dismissed window', await a.until('mote', `${HERE} && document.querySelector('.brought:not([hidden])')?.innerText.includes('back up the photos')`));
  check('and is gone from the laptop', await b.until('mote', `!${HERE}`));

  const PHASE = 'window.swarmCompanion.travel().phase';
  const UNREAD = 'window.swarmCompanion.travel().unread';
  check('the laptop hears it was delivered', await b.until('mote', `${PHASE} === 'away'`));
  await a.restart();
  check('after a restart, the pairing and the message are still there', await a.until('mote', `${UNREAD}[0] === 'back up the photos'`));

  const REMEMBERS = 'document.body.innerText.includes("Last with you")';
  check('what Mote remembers survives the restart, and Settings shows it', await a.until('settings', REMEMBERS, 6000));
  await a.call('settings_do', { what: 'forget-memory' });
  check('and is gone when told to forget', await a.until('settings', `document.body.innerText.includes("Nothing yet.") && !${REMEMBERS}`, 4000));

  // Quit in the middle of a delivery: it must arrive once, whichever moment that was.
  await b.ev('mote', 'window.__swarmDesktop.command("summon")');
  await b.until('mote', `${PHASE} === 'here'`);
  await a.until('settings', '!!document.querySelector("form")');
  await b.until('settings', '!document.body.innerText.includes("not in touch")', 6000);
  await sleep(1000);
  await b.ev('mote', 'window.swarmCompanion.ask("tell the desk: buy milk")');
  await b.until('mote', `${PHASE} === 'sent'`);
  await a.restart();
  check('a message caught by a quit still arrives, once', await a.until('mote', `${UNREAD}.filter((t) => t === 'buy milk').length === 1`, 25_000), JSON.stringify(await a.ev('mote', UNREAD)));
  await a.ev('mote', 'window.__swarmDesktop.command("summon")');
  await a.until('mote', HERE);
  await a.ev('mote', `document.querySelector('.brought button').click()`);
  // Claude Code finishes on the laptop while Mote is on the desk.
  for (const x of apps) await x.call('devices_news', { on: true });
  await b.until('settings', '!document.body.innerText.includes("not in touch")', 6000);
  await sleep(4500); // the next hello says so
  const CLAUDE = (type, session) => `window.__swarmDesktop.contextEvent({ source: 'claude-code', type: '${type}', session: '${session}', project: 'SWARM' })`;
  await b.ev('mote', CLAUDE('completed', 's1'));
  check('Claude Code done on the laptop: told on the desk, and which machine', await a.until('mote', `document.querySelector('.reply:not([hidden])')?.innerText.includes('Claude Code is done in SWARM on the Laptop.')`, 12_000));
  if (failed) for (const x of apps) console.log(`      ${x.name}: ${JSON.stringify(await x.ev('mote', `[${PHASE}, window.swarm.snapshot().state, document.hidden, document.querySelector('.reply:not([hidden])')?.innerText ?? null]`))}`);
  // A reminder set on the laptop comes due while Mote is on the desk.
  for (const x of apps) await x.call('devices_reminders', { on: true });
  await sleep(4500);
  await b.ev('mote', `(window.__TAURI_INTERNALS__.invoke('reminder_add', { at: Date.now() + 1500, text: 'stretch' }), 1)`);
  check('a reminder set on the laptop: shown on the desk', await a.until('mote', `document.querySelector('.reply:not([hidden])')?.innerText.includes('Reminder: stretch (set on the Laptop)')`, 14_000));
  let left = null;
  const shownAt = Date.now();
  for (; Date.now() - shownAt < 4000 && left !== 0; await sleep(100)) {
    await b.ev('mote', `(window.__TAURI_INTERNALS__.invoke('reminder_list').then((l) => (window.__left = l.length)), 1)`);
    left = await b.ev('mote', 'window.__left');
  }
  check('and done with on the laptop, which stays empty', left === 0 && (await b.ev('mote', HERE)) === false && (await a.ev('mote', HERE)) === true, `${left} left after ${Date.now() - shownAt} ms`);
  // What Mote remembers, shared: forgotten on one is forgotten on both, and time on one counts on both.
  for (const x of apps) await x.call('devices_memory', { on: true });
  const NOTHING = 'document.body.innerText.includes("Nothing yet.")';
  await sleep(5000);
  await a.call('settings_do', { what: 'forget-memory' });
  check('forgotten on the desk, and so on the laptop', await b.until('settings', NOTHING, 15_000));
  await a.ev('mote', `(window.swarm.dispatch({ type: 'interaction.poke', x: 0.5, y: 0.5 }), 1)`);
  check('time on the desk counts on the laptop', await b.until('settings', `${REMEMBERS} && document.body.innerText.includes("1 day together")`, 15_000));
  // On its own (?travel=quick: within seconds).
  await sleep(6000);
  check('with the setting off, it stays put', (await a.ev('mote', HERE)) === true);
  for (const x of apps) await x.call('devices_own', { on: true });
  check('with it on, it goes to the laptop by itself', await b.until('mote', `${PHASE} === 'here'`, 25_000));
  check('and comes back', await a.until('mote', `${PHASE} === 'here'`, 25_000));
  for (const x of apps) await x.call('devices_own', { on: false });
  await a.ev('mote', 'window.__swarmDesktop.command("summon")');
  await a.until('mote', `${PHASE} === 'here'`);
  await b.ev('mote', 'window.__swarmDesktop.command("privacy-stop")');
  check('privacy stop closes the laptop\'s port', await a.until('mote', `window.swarmCompanion.travel().phase === 'here'`) && await b.until('settings', 'document.body.innerText.includes("Privacy stop is on")'));
} catch (e) {
  check('ran to the end', false, e.message);
} finally {
  for (const x of apps) {
    x.stop();
    rmSync(x.dir, { recursive: true, force: true });
  }
}
process.exit(failed ? 1 : 0);
