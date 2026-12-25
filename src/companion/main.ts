import '@fontsource/space-grotesk/400.css';
import '@fontsource/ibm-plex-mono/400.css';
import './companion.css';
import { World } from '../app/world';
import { pickFrameRate } from '../app/frame-rate';
import { createRng, type RuntimeState } from '../core';
import { DEFAULT_ROAM, Roam, type RoamOutput } from '../spatial/roam';
import { DEFAULT_PERCH, PerchControl, type PerchOutput } from '../spatial/perch';
import type { DesktopEnvironment } from '../spatial/environment';
import { mountEnvDemo } from './env-demo';
import { TravelHost } from './travel';
import { parseContextEvent } from '../perception/context-events';
import { WHY, type TravelEvent } from '../travel';
import { DEFAULT_PALETTE, DEFAULT_TUNING, GAIT_STYLES, LEAVE_S, MoteGlRenderer, drawPlan, hitPlan, planBounds, planMote, sanitizeTuning, unitPx, type GaitStyle, type MotePlan } from '../characters/mote';
import { CanvasSurface, GlCanvasSurface } from '../hosts/browser/canvas';
import { h } from '../hosts/browser/dom';
import { bindPointer, bindShortcuts } from '../hosts/browser/input';
import { startLoop } from '../hosts/browser/loop';
import { connectDesktop, tauriInvoke } from '../hosts/desktop/bridge';
import { DesktopNotes } from '../hosts/desktop/notes';
import { desktopDesk, parseReminders } from '../hosts/desktop/desk';
import type { Reminder } from '../app/desk-capabilities';
import { desktopListener } from '../hosts/desktop/ears';
import { SoundPlayer } from '../hosts/browser/sound-player';
import { BrowserSpeech } from '../hosts/browser/speech-synthesis';
import { IRIS_SPEECH } from '../characters/iris';
import { NaturalSpeech, webAudioOut } from '../hosts/desktop/natural-voice';
import { MicrophoneSource } from '../hosts/browser/microphone';
import { onDeviceListener } from '../hosts/browser/speech';
import { loadFixtureVault } from '../app/fixture-vault';
import { LocalInbox } from '../app/inbox';
import { localMarks } from '../culture/brand-marks';
import { wikipedia } from '../hosts/browser/wikipedia';
import { fetchReleases } from '../hosts/browser/github';

/**
 * Companion view (COMPANIONSHIP.md, item 55 step 1): Mote alone, at home top right under the menu bar,
 * wandering along the top now and then (R turns it off),
 * for the menu bar app to show over the desktop. Composition root, like the
 * Stage: its own World over the same storage as the Habitat.
 *
 * - `?transparent`: see-through page (what a desktop shell or OBS loads).
 * - `?dismissed`: start tucked away, as if in the menu bar; H or the pill summons.
 * - `?stats`: frame rate and memory readout (also I).
 * - `?travel=quick`: travelling on its own (if that's on) within seconds, for trying it out.
 * - `?ears=0`: never listens this session, whatever the setting (tests).
 * - `?wander=0` keeps it home (also R); `?wander=quick` strolls within seconds, for trying it out.
 *
 * Summon wakes Mote and starts drawing. Dismiss (H) puts it to sleep and stops
 * drawing; sleep also closes the microphone and stops listening, as it does
 * everywhere. Esc is the privacy stop, and here it also dismisses.
 *
 * `window.swarmCompanion` is the surface a desktop shell talks to: summon,
 * dismiss, and `hitTest(x, y)` so clicks off Mote can pass through.
 */
const storage = safeStorage();
const params = new URLSearchParams(location.search);
const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const saved = sanitizeTuning(parseJson(storage.getItem('swarm.mote.tuning.current.v2')), DEFAULT_TUNING);
const voicePlayer = new SoundPlayer();
// The desktop app can restart audio without a click, so its audio also dozes between sounds: a running
// context streams silence, about 11% of a core on the 2015 MacBook (docs/spikes/LINUX.md).
if (params.has('desktop')) voicePlayer.setDoze(1500);
// In the desktop app: the notes folder the owner chose (Settings → Notes folder). Until there is one,
// the labelled sample notes, as in a browser tab.
const invoke = tauriInvoke();
const localInbox = new LocalInbox(storage);
const desk = invoke ? desktopDesk(invoke) : undefined;
const notes: DesktopNotes | null = invoke
  ? new DesktopNotes(invoke, (vault, sameFolder) => {
      if (vault && sameFolder) world.refreshKnowledge(vault);
      else world.setKnowledge(vault ?? loadFixtureVault(), vault ? notes : localInbox);
    })
  : null;
// Iris's and Void's voices: natural ones in the desktop app where they're set up (`pnpm voice:setup`) and
// the owner wants them, the system's otherwise. Each computer keeps its own setting.
const NATURAL_KEY = 'swarm.companion.natural';
let naturalOn = false;
let naturalReady = false;
const systemVoice = new BrowserSpeech();
const guestVoice = invoke ? new NaturalSpeech(invoke, systemVoice, () => naturalOn && naturalReady, webAudioOut(params.has('silent') ? 0 : 1)) : systemVoice;
function setNatural(on: boolean): void {
  naturalOn = on;
  storage.setItem(NATURAL_KEY, on ? 'on' : 'off');
}
void invoke?.('voice_state').then((v) => {
  const s = v as { installed?: unknown; startsOn?: unknown } | null;
  naturalReady = s?.installed === true;
  const kept = storage.getItem(NATURAL_KEY);
  naturalOn = kept ? kept === 'on' : s?.startsOn === true;
}, () => undefined);
const world: World = new World({
  deviceName: () => crypto.randomUUID().slice(0, 8),
  remember: (text) => {
    if (invoke) void invoke('memory_save', { state: text }).catch(() => undefined);
    else storage.setItem(MEMORY_KEY, text);
  },
  seed: Number(params.get('seed') ?? 1) >>> 0,
  tuning: prefersReduced ? { ...saved, reducedMotion: true } : { ...saved },
  storage,
  voiceOutput: voicePlayer,
  speechOutput: guestVoice,
  openMicrophone: (deviceId, purpose) => MicrophoneSource.open(deviceId, purpose),
  // In the desktop app, its native on-device ears; in a browser, the browser's (if on-device).
  // ?ears=0 (tests): none, whatever the setting, so a check never opens the microphone.
  openListener: params.get('ears') === '0' ? undefined : desktopListener() ?? onDeviceListener(),
  brandMarks: localMarks(),
  ...(desk ? { desk } : {}),
  knowledge: { vault: loadFixtureVault(), inbox: localInbox, research: wikipedia, topical: fetchReleases, ...(notes ? { openNote: (path: string) => notes.open(path) } : {}) },
});

const travel = new TravelHost({
  send: (to, message) => void invoke?.('travel_send', { to, message }).catch(() => undefined),
  save: async (state) => void (await invoke?.('travel_save', { state })),
  newId: () => crypto.randomUUID(),
  leaveMs: LEAVE_S * 1000,
  blocked: () => (world.snapshot().state === 'stopped' ? 'stopped' : world.quiet ? 'quiet' : world.play.timer.current?.kind === 'focus' ? 'focus' : null),
  busy: () => performance.now() - lastInputAt < 4000 || !ask.hidden || world.play.gameRunning || !['idle', 'curious', 'dormant'].includes(world.snapshot().state),
  here: () => summoned && !leaving,
  on: travelled,
  news: (e, machine, age) => world.contextEvent(e, machine, age),
  tied: () => world.play.timer.current !== null,
  unseen: () => document.hidden,
  memory: { state: () => world.sharedFamiliarity(), merge: (text) => world.joinFamiliarity(text) },
  comeOut: () => summon(),
  remind: (due, from) => showReminders(due, from ?? undefined),
  reminded: (ids) => removeReminders(ids),
  quick: params.get('travel') === 'quick',
});
// What Mote remembers about time with you (M9.5): kept by the shell in the app, by the page in a tab.
const MEMORY_KEY = 'swarm.companion.familiarity';
if (invoke) void invoke('memory_saved').then((m) => world.recall(typeof m === 'string' ? m : null), () => world.recall(null));
else world.recall(storage.getItem(MEMORY_KEY));
// What travelling left behind last time (the shell keeps it).
void invoke?.('travel_saved').then((s) => travel.ready(typeof s === 'string' ? s : null), () => travel.ready(null));

if (params.has('transparent')) document.documentElement.classList.add('transparent');
// Inside the desktop shell (?desktop): the menu bar item stands in for the summon pill.
const inDesktop = params.has('desktop');
if (inDesktop) document.documentElement.classList.add('desktop');
// Words and symbols form under Mote's home at the top right, not in the middle of the screen.
world.body.setSignPlacement('rest-right');

// Every start is only Mote (director, 2026-12-22): the captions and the buttons are there to open, and
// aren't remembered. What must show still does: the microphone and listening indicators, answers, messages.
// Captions: the running narration of what Mote shows ("Mote wakes up and stretches."). Off, it still
// reaches screen readers.
let captionsOn = false;
function setCaptions(on: boolean): void {
  captionsOn = on;
  if (!on) reply.hidden = true;
}
// Voice: on by default in the desktop app (director, 2026-12-17), off in a tab (browsers want a click first).
const VOICE_KEY = 'swarm.companion.voice';

// ── wandering (COMPANIONSHIP.md, "Wandering"): along the top for now ─────────
const WANDER_KEY = 'swarm.companion.wander';
// ?wander=quick (trying it out, and desktop/soak.mjs) wanders this session even if the saved setting is off; it doesn't change it.
let wanderOn = params.get('wander') === 'quick' || (storage.getItem(WANDER_KEY) !== 'off' && params.get('wander') !== '0');
let wanderButton: HTMLButtonElement;
// ── quiet mode: company without initiative (no habits, gags, curiosity, wandering or sounds) ──
const QUIET_KEY = 'swarm.companion.quiet';
let quietButton: HTMLButtonElement;
function setQuiet(on: boolean, explain = false): void {
  world.setQuiet(on);
  storage.setItem(QUIET_KEY, on ? 'on' : 'off');
  quietButton.setAttribute('aria-pressed', String(on));
  if (explain) showReply('Quiet', on ? 'Quiet: Mote keeps you company without starting anything, and makes no sound. Q to undo.' : 'Quiet is off: Mote is its usual self again.');
}
function setWander(on: boolean, explain = false): void {
  wanderOn = on;
  if (on && explain) explainStayingHome();
  storage.setItem(WANDER_KEY, on ? 'on' : 'off');
  wanderButton.setAttribute('aria-pressed', String(on));
  wanderButton.textContent = on ? 'Wander' : 'Stay';
}

// ── layout ──────────────────────────────────────────────────────────────────
const root = document.getElementById('companion')!;
let canvas = h('canvas', { id: 'mote', role: 'img', 'aria-label': `${world.characterName}, your companion` });
const who = h('span', { class: 'who' });
const replyText = h('span');
const replyActions = h('div', { class: 'reply-actions', hidden: true });
const reply = h('div', { class: 'reply solid', role: 'status', 'aria-live': 'polite', hidden: true }, who, replyText, replyActions);
const input = h('input', { type: 'text', 'aria-label': `Ask ${world.characterName}`, placeholder: `Ask ${world.characterName}…`, autocomplete: 'off' });
const ask = h('form', { class: 'ask solid', hidden: true }, input);
const chipListening = h('button', { class: 'chip solid listening', type: 'button', title: 'Listening for its name. Click to stop.', hidden: true }, 'listening');
const chipMic = h('button', { class: 'chip solid mic', type: 'button', title: 'Microphone on. Click to stop.', hidden: true }, 'mic on');
const chipStopped = h('span', { class: 'chip solid stopped', hidden: true }, 'privacy stop (P resumes)');
const chips = h('div', { class: 'chips' }, chipListening, chipMic, chipStopped);
const tools = h(
  'div',
  { class: 'tools toolbar solid', role: 'toolbar', 'aria-label': 'Companion controls', hidden: true },
  h('button', { type: 'button', title: 'Ask (/)', onclick: () => openAsk() }, 'Ask'),
  h('button', { type: 'button', title: 'Hide (H)', onclick: () => dismiss() }, 'Hide'),
  (wanderButton = h('button', { type: 'button', title: 'Let it wander along the top, or keep it home (R)', 'aria-pressed': 'true', onclick: () => setWander(!wanderOn, true) }, 'Wander')),
  (quietButton = h('button', { type: 'button', title: 'Quiet: company without initiative or sound (Q)', 'aria-pressed': 'false', onclick: () => setQuiet(!world.quiet, true) }, 'Quiet')),
  h('button', { type: 'button', title: 'Privacy stop (Esc)', onclick: () => privacyStop() }, 'Stop'),
);
/** Settings → Buttons, T, or a right-click on Mote. */
function setButtons(on: boolean): void {
  tools.hidden = !on;
}
// The buttons sit above Mote's home (top right); the panel (indicators, replies, Ask) hangs below it.
// Messages Mote brought from another device, and ones still waiting to go (docs/TRAVEL.md).
const brought = h('div', { class: 'brought solid', role: 'status', hidden: true });
const waitingBox = h('div', { class: 'brought solid', role: 'status', hidden: true });
const dock = h('div', { class: 'dock' }, chips, brought, waitingBox, reply, ask);
const narration = h('div', { class: 'sr-only', role: 'status', 'aria-live': 'polite' });
const summonPill = h('button', { class: 'summon solid', type: 'button', title: 'Summon (H)', onclick: () => summon() }, `${world.characterName} ●`);
const stats = h('div', { class: 'stats solid', hidden: !params.has('stats') });
const boundsBox = h('div', { class: 'bounds', hidden: true });
root.append(canvas, tools, dock, summonPill, stats, boundsBox, narration);
setWander(wanderOn);
setQuiet(storage.getItem(QUIET_KEY) === 'on');

// ── perching (M9.2): on the top edges of things on screen, when the host gives a desktop ────────
// The canvas is the top strip; while perching it covers the whole screen, Mote kept the same size.
const STRIP_H = 260;
const LANE_Y = STRIP_H / 2;
const PERCH_KEY = 'swarm.companion.perch';
const envDemo = params.get('env') === 'demo';
// ?perch=quick: perching on, with fast timings for trying it out.
const perchQuick = params.get('perch') === 'quick';
let perchOn = envDemo || perchQuick || params.get('perch') === 'on' || storage.getItem(PERCH_KEY) === 'on';
let environment: DesktopEnvironment | null = null;
/** Tall canvas: perching is on and there is a desktop to perch on. */
const tall = () => perchOn && environment !== null;
function applyTall(): void {
  document.documentElement.classList.toggle('tall', tall());
}
function setPerch(on: boolean, explain = false): void {
  perchOn = on;
  storage.setItem(PERCH_KEY, on ? 'on' : 'off');
  applyTall();
  if (explain) {
    showReply(
      'Perch',
      // In the app the window list arrives a moment after perching turns on, so don't say "no desktop" there.
      !on ? 'Perching is off: Mote stays along the top.' : environment || inDesktop ? 'Perching: now and then Mote hops onto the top edge of a window, rides along if it moves, and comes back. E to turn off.' : 'Perching is on, but this page has no desktop to perch on (the menu bar app gives it one; ?env=demo tries it here).',
    );
  }
}
/** The desktop as plain rectangles, from the desktop shell (or the demo); null when there is none. */
function setEnvironment(env: DesktopEnvironment | null): void {
  environment = env;
  applyTall();
}

// ── drawing ─────────────────────────────────────────────────────────────────
// Resizing a canvas clears it: draw again at once (once the surface exists), so no frame is ever empty.
// WebGL2 draws a frame in a few calls. Canvas 2D needs several per dot, and in WebKit (the desktop app)
// each is recorded and replayed in another process: that was about half the app's CPU. Canvas 2D stays
// the fallback (no WebGL2, or a lost context) and can be chosen with ?renderer=canvas. Same plan, same look.
let ready = false;
const onResize = (w: number, hgt: number) => {
  // Taller than the strip (perching): keep Mote the size it is in the strip.
  world.setViewport(w, hgt, hgt > STRIP_H + 1 ? unitPx(w, STRIP_H) : undefined);
  if (ready) draw();
};
let surface: { width: number; height: number; dispose(): void };
let ctx2d: CanvasRenderingContext2D | null = null;
let gl: { surface: GlCanvasSurface; mote: MoteGlRenderer } | null = null;
function useCanvas2d(): void {
  const s = new CanvasSurface(canvas, onResize);
  surface = s;
  ctx2d = s.ctx;
}
if (params.get('renderer') !== 'canvas') {
  try {
    const s = new GlCanvasSurface(canvas, onResize);
    gl = { surface: s, mote: new MoteGlRenderer(s.gl) };
    surface = s;
    canvas.addEventListener('webglcontextlost', () => {
      // Canvas 2D at once, on a fresh canvas, for the rest of this session (a reload tries WebGL again).
      gl = null;
      surface.dispose();
      const fresh = canvas.cloneNode(false) as HTMLCanvasElement;
      canvas.replaceWith(fresh);
      canvas = fresh;
      rebindPointer();
      useCanvas2d();
    });
  } catch {
    gl = null;
  }
}
if (!gl) {
  // A canvas that failed to give WebGL2 may still give 2D; a fresh one is certain to.
  const fresh = canvas.cloneNode(false) as HTMLCanvasElement;
  canvas.replaceWith(fresh);
  canvas = fresh;
  useCanvas2d();
}
ready = true;
let lastPlan: MotePlan | null = null;
let drawMs = 0;
function draw(): void {
  const t0 = performance.now();
  const plan = planMote(world.body, surface.width, surface.height, DEFAULT_PALETTE, { shadow: false });
  if (gl) gl.mote.draw(plan, gl.surface.begin());
  else if (ctx2d) {
    ctx2d.clearRect(0, 0, surface.width, surface.height);
    drawPlan(ctx2d, plan);
  }
  lastPlan = plan;
  drawMs += (performance.now() - t0 - drawMs) * 0.1;
}

// ── is this point on Mote? ──────────────────────────────────────────────────
const moteUnit = () => world.body.fixedUnitPx ?? unitPx(surface.width, surface.height);
const hitPad = () => Math.max(10, moteUnit() * 0.3);
/** Client coordinates. True over Mote's dots or any solid control; false means "let it through". */
function hitTest(x: number, y: number): boolean {
  if (summoned === false) return document.elementFromPoint(x, y)?.closest('.summon') != null;
  if (document.elementFromPoint(x, y)?.closest('.solid')) return true;
  if (!lastPlan) return false;
  const r = canvas.getBoundingClientRect();
  if (x < r.left || x > r.right || y < r.top || y > r.bottom) return false;
  if (world.play.overBall({ x: (x - r.left) / r.width, y: (y - r.top) / r.height })) return true;
  return hitPlan(lastPlan, x - r.left, y - r.top, hitPad());
}
/** Mote's padded bounds in client coordinates, or null when nothing shows. */
function bounds(): { x: number; y: number; w: number; h: number } | null {
  if (!lastPlan || !summoned) return null;
  const b = planBounds(lastPlan, hitPad());
  if (!b) return null;
  const r = canvas.getBoundingClientRect();
  return { x: b.x + r.left, y: b.y + r.top, w: b.w, h: b.h };
}

// ── input ───────────────────────────────────────────────────────────────────
let lastInputAt = performance.now();
const touched = () => (lastInputAt = performance.now());
let overMote = false;
window.addEventListener('pointermove', (ev) => {
  touched();
  overMote = hitTest(ev.clientX, ev.clientY);
  canvas.classList.toggle('over', overMote && !(ev.target as Element).closest?.('.solid'));
});
window.addEventListener('keydown', touched);
// Presses off Mote go nowhere: in the desktop shell they reach the app underneath instead.
// The canvas is a strip across the top of the screen; only movement near Mote itself counts
// as the pointer coming over (so crossing the menu bar doesn't keep making it curious).
const NEAR_PX = 170;
let unbindPointer = () => {};
/** (Re)bind the pointer to the current canvas (it's replaced if the WebGL context is lost). */
function rebindPointer(): void {
  unbindPointer();
  unbindPointer = bindPointer(
    canvas,
    (p) => {
      if (p.kind === 'move' && !world.play.gameRunning) {
        const c = world.body.surfaceCenter;
        if (Math.hypot((p.x - c.x) * surface.width, (p.y - c.y) * surface.height) > NEAR_PX && !overMote) return;
      }
      world.pointer(p);
    },
    (x, y) => hitTest(x, y),
  );
}
rebindPointer();
window.addEventListener('contextmenu', (ev) => {
  if ((ev.target as Element).closest?.('.solid') || !summoned || !hitTest(ev.clientX, ev.clientY)) return;
  ev.preventDefault();
  setButtons(tools.hidden);
  desktop?.sync();
});
let cursor: { x: number; y: number } | null = null;
/** The cursor is on Mote's own panel or buttons: that's the owner using the companion, not something to investigate. */
let cursorOnUi = false;
window.addEventListener('pointermove', (ev) => {
  cursor = { x: ev.clientX, y: ev.clientY };
  cursorOnUi = ev.target instanceof Element && ev.target.closest('.solid') !== null;
});
document.documentElement.addEventListener('pointerleave', () => (cursor = null));

function openAsk(): void {
  if (!summoned) summon();
  ask.hidden = false;
  input.focus();
  if (guestVoice instanceof NaturalSpeech) guestVoice.warm(IRIS_SPEECH);
}
function closeAsk(): void {
  input.value = '';
  ask.hidden = true;
  input.blur();
}
ask.addEventListener('submit', (ev) => {
  ev.preventDefault();
  const text = input.value.trim();
  if (!text) return closeAsk();
  travel.used();
  const err = world.submitPrompt(text, 'typed');
  if (err) showReply(world.characterName, err);
  closeAsk();
});
input.addEventListener('blur', () => {
  if (!input.value.trim()) ask.hidden = true;
});

chipListening.addEventListener('click', () => world.setNameListening(false));
chipMic.addEventListener('click', () => world.stopAudio());

bindShortcuts({
  '/': { label: 'ask', down: () => openAsk() },
  h: { label: 'hide / summon', down: () => (summoned ? dismiss() : summon()) },
  Escape: { label: 'privacy stop (and hide)', down: () => privacyStop() },
  p: { label: 'resume', down: () => world.dispatch({ type: 'privacy.resume' }) },
  '.': { label: 'pause', down: () => world.setPaused(!world.paused) },
  v: { label: 'voice', down: () => void setVoice(!world.voiceEnabled) },
  f: { label: 'focus 25 min (again: stop)', down: () => (world.play.timer.current?.kind === 'focus' ? world.play.stopTimer() : world.play.startTimer('focus', 25 * 60_000)) },
  m: {
    label: 'reduced motion',
    down: () => {
      world.setTuning({ ...world.getTuning(), reducedMotion: !world.getTuning().reducedMotion });
      explainStayingHome(true);
    },
  },
  c: { label: 'catch (again: stop)', down: () => (world.play.gameRunning ? world.play.stopGame() : world.play.startGame()) },
  i: { label: 'stats', down: () => (stats.hidden = !stats.hidden) },
  r: { label: 'wander on / off', down: () => setWander(!wanderOn, true) },
  q: { label: 'quiet on / off', down: () => setQuiet(!world.quiet, true) },
  e: { label: 'perch on window edges on / off', down: () => setPerch(!perchOn, true) },
  t: { label: 'buttons on / off', down: () => setButtons(tools.hidden) },
  k: { label: 'captions on / off', down: () => setCaptions(!captionsOn) },
  b: { label: 'hit bounds', down: () => (boundsBox.hidden = !boundsBox.hidden) },
  g: { label: 'travel style: varied, then each in turn', down: () => cycleGait() },
});

async function setVoice(on: boolean): Promise<void> {
  storage.setItem(VOICE_KEY, on ? 'on' : 'off');
  // The setting changes at once. The sound itself may wait: a web view can hold audio until the first
  // click or key press, so the first one starts it (below).
  world.setVoiceEnabled(on);
  // Away (dismissed), the audio waits for the next summon (wakeAudio) rather than running unheard.
  if (on && summoned) await voicePlayer.enable();
  else if (!on) await voicePlayer.disable();
}
const wakeAudio = () => {
  if (world.voiceEnabled && summoned) void voicePlayer.enable();
};
// Away (dismissed, or the page hidden, as while the screen is locked), the audio is put to rest: a
// running context streams silence nonstop and keeps the machine from idling.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) voicePlayer.rest();
  else wakeAudio();
});
window.addEventListener('pointerdown', wakeAudio, { capture: true });
window.addEventListener('keydown', wakeAudio, { capture: true });

// ── readable text: the newest answer, or the caption of what the dots show ──
let replyTimer = 0;
function showReply(speaker: string, text: string, actions: ReadonlyArray<{ label: string; prompt: string }> = [], forMs = 30_000): void {
  who.textContent = speaker;
  replyText.textContent = text;
  replyActions.replaceChildren(
    ...actions.map((a) => {
      const act = () => {
        const err = world.submitPrompt(a.prompt, 'typed');
        if (err) showReply(world.characterName, err);
      };
      return h('button', { type: 'button', onclick: act }, a.label);
    }),
  );
  replyActions.hidden = !actions.length;
  reply.hidden = false;
  clearTimeout(replyTimer);
  replyTimer = window.setTimeout(() => (reply.hidden = true), forMs);
}
let shownEntry = -1;
world.onConversation(() => {
  const entries = world.conversation;
  let i = entries.length - 1;
  while (i >= 0 && entries[i]!.role !== 'character') i--;
  const last = entries[i];
  if (!last || last.id === shownEntry) return;
  shownEntry = last.id;
  // An answer to something you asked always shows; anything else only with captions on.
  // So does news you asked to hear (Claude Code is done).
  const answer = entries[i - 1]?.role === 'owner' || last.news;
  // An answer from the owner's own notes offers the note itself.
  const actions = last.followUps ?? (notes && last.citations?.some((c) => !c.fixture) ? [{ label: 'Open in Obsidian', prompt: 'open it' }] : []);
  if (answer || captionsOn) showReply(last.speaker ?? world.characterName, last.text, actions);
  else narration.textContent = last.text;
});
world.onText((text, kind) => {
  if (kind === 'cancel' || !text) return;
  // Particle messages (signs, symbols) always get a readable line: on screen with captions on,
  // and for screen readers either way.
  narration.textContent = text;
  if (captionsOn && reply.hidden) showReply(world.characterName, text);
});

/** Shown reminders, so one the shell sends again (it retries until told) isn't shown twice. */
const remindersShown = new Set<number>();
function remindersDue(raw: unknown, shared: boolean): void {
  const due = parseReminders(raw);
  if (shared) return travel.remindersDue(due, Date.now()); // here or on another device
  const fresh = due.filter((r) => !remindersShown.has(r.id));
  if (fresh.length) {
    showReminders(fresh);
    for (const r of fresh) remindersShown.add(r.id);
  }
  removeReminders(due.map((r) => r.id));
}
function showReminders(due: Reminder[], from?: string): void {
  world.here(false); // it came out for this, not to say hi
  const line = world.remind(due, from);
  showReply(world.characterName, line.text, line.followUps, 10 * 60_000); // stays a while: you may be away
}
function removeReminders(ids: number[]): void {
  void desk?.removeReminders(ids).catch(() => undefined);
}

// ── indicators ──────────────────────────────────────────────────────────────
function refresh(): void {
  const s = world.snapshot();
  chipListening.hidden = !world.nameListening.active;
  const src = world.audioStatus.source;
  chipMic.hidden = !src || src === 'synthetic';
  chipStopped.hidden = s.state !== 'stopped';
  chips.hidden = chipListening.hidden && chipMic.hidden && chipStopped.hidden;
  document.documentElement.classList.toggle('reduced', Boolean(world.getTuning().reducedMotion));
  showNotes();
}
world.onChange(refresh);
setInterval(refresh, 500);

// ── wandering step ──────────────────────────────────────────────────────────
/** Called to it: anything where you're talking to it or it's working for you. */
const RECALL: ReadonlySet<RuntimeState> = new Set(['attentive', 'listening', 'thinking', 'presenting', 'guest', 'warning', 'focus', 'tuning']);
/** Performing or being handled where it is. (Asleep isn't here: it drifts home to its nest.) */
const HOLD: ReadonlySet<RuntimeState> = new Set(['touched', 'playing', 'celebrating', 'game', 'music', 'stopped']);
// ?wander=quick: strolls start within seconds and the cursor story comes round sooner (for trying it out).
const quick = params.get('wander') === 'quick';
// Review sessions: ?awake (and ?wander=quick) keep it from dozing off after 3 minutes alone, so
// it keeps wandering. The character's nap is untouched otherwise.
const stayAwake = quick || params.has('awake');
world.setStayAwake(stayAwake);
// How it travels: varied by default; G (or ?gait=hop) holds one style, for review.
let gaitHeld: GaitStyle | null = GAIT_STYLES.find((g) => g === params.get('gait')) ?? null;
world.body.setGaitStyle(gaitHeld);
function cycleGait(): void {
  // Always a visible change: from varied, hold the style after the one it is using now; after the last, back to varied.
  const i = GAIT_STYLES.indexOf(gaitHeld ?? world.body.gait.style);
  gaitHeld = gaitHeld && i === GAIT_STYLES.length - 1 ? null : GAIT_STYLES[(i + 1) % GAIT_STYLES.length]!;
  world.body.setGaitStyle(gaitHeld);
  showReply('Travel style', gaitHeld ? `${gaitHeld} (G for the next)` : 'varied (G to hold one)');
}
const roam = new Roam(
  createRng((Number(params.get('seed') ?? 1) >>> 0) ^ 0x524f414d),
  quick ? { ...DEFAULT_ROAM, minHomeMs: 3000, strollChancePerS: 0.5, cursorCooldownMs: 20_000 } : DEFAULT_ROAM,
);
let lastRoam: RoamOutput | null = null;
const perch = new PerchControl(
  createRng((Number(params.get('seed') ?? 1) >>> 0) ^ 0x50455243),
  quick || envDemo || perchQuick ? { ...DEFAULT_PERCH, chancePerS: 0.4, cooldownMs: 6000, sitMs: [6000, 14_000] } : DEFAULT_PERCH,
);
let lastPerch: PerchOutput | null = null;
let lookUntil = 0;
/** Summoning calls it home in a hurry for a moment. */
let recallUntil = 0;
function roamStep(dt: number): void {
  const W = surface.width;
  const H = surface.height;
  const laneY = LANE_Y;
  const state = world.snapshot().state;
  const reduced = Boolean(world.getTuning().reducedMotion);
  const allowed = wanderOn && !world.quiet && !reduced && summoned && (state === 'idle' || state === 'curious');
  const recall = RECALL.has(state) || !ask.hidden || performance.now() < recallUntil;
  // Away on an edge (or hopping, or falling): the lane holds still under it, following its x.
  const away = lastPerch?.away ?? false;
  const out = roam.update({
    dtMs: dt,
    widthPx: W,
    allowed,
    recall,
    hold: HOLD.has(state) || away,
    bodyX: away ? (lastPerch!.goal === 'return' ? undefined : lastPerch!.x) : world.body.surfaceCenter.x * W,
    cursor: cursor && !cursorOnUi ? { x: cursor.x - canvas.getBoundingClientRect().left, y: cursor.y - laneY } : null,
    nearness: world.wanderNearness(),
  });
  lastRoam = out;
  const p = perch.update({
    dtMs: dt,
    env: tall() ? environment : null,
    allowed: allowed && perchOn,
    recall,
    hold: HOLD.has(state),
    laneX: out.x,
    laneY,
    radiusPx: moteUnit() * 1.2,
  });
  lastPerch = p;
  world.body.setRest({ x: p.x / W, y: p.y / H });
  world.play.setHome({ x: (W - DEFAULT_ROAM.marginPx) / W, y: laneY / H });
  // Along the top it swims: limbs reach ahead and pull it along (not when it zips home).
  // (Not while a habit or a touch holds it: the controller only follows the body then. Not in the air.)
  world.body.setWalking(wanderOn && state !== 'dormant' && !HOLD.has(state) && !p.away);
  if (p.moment) touched();
  // Looking at the cursor uses the existing curious tilt: the runtime sees the pointer there.
  const now = performance.now();
  if (out.moment === 'noticed') {
    // Its gaze starts from itself and swings to the cursor: that swing is what makes it curious.
    const c = world.body.surfaceCenter;
    world.dispatch({ type: 'pointer.move', x: c.x, y: c.y });
    lookUntil = 0;
  }
  if (out.lookAt && now >= lookUntil) {
    lookUntil = now + 120;
    const clamp = (v: number) => Math.min(1, Math.max(0, v));
    world.dispatch({ type: 'pointer.move', x: clamp(out.lookAt.x / W), y: clamp((out.lookAt.y + laneY) / surface.height) });
  }
  if (out.moment) touched(); // full frame rate for the moment itself
}

// ── summon and dismiss ──────────────────────────────────────────────────────
let summoned = !params.has('dismissed');
/** On its way off this screen, to another device. */
let leaving = false;
let callBack = false;
let stopLoop: (() => void) | null = null;
let hideTimer = 0;
let frames = 0;
let fpsShown = 0;
let fpsSince = performance.now();
let target = 60;

function run(): void {
  if (stopLoop) return;
  stopLoop = startLoop(
    (dt) => {
      roamStep(dt);
      world.tick(dt);
      draw();
      if (leaving && world.body.transitMode === 'gone') tuckAway();
      desktop?.frame();
      frames++;
    },
    100,
    {
      targetFps: () => {
        const s = world.snapshot();
        target = pickFrameRate({
          state: s.state,
          sinceInputMs: performance.now() - lastInputAt,
          sinceStateMs: s.now - s.stateSince,
          moving: lastRoam !== null && (lastRoam.heading !== 0 || lastRoam.goal !== 'home' || (lastPerch?.away === true && s.state === 'dormant') || world.body.nestMoving),
          reducedMotion: Boolean(world.getTuning().reducedMotion),
        });
        return target;
      },
    },
  );
}
function halt(): void {
  stopLoop?.();
  stopLoop = null;
}

/** Just past the top-right corner, by the menu bar icon: where a summoned Mote comes in from. */
const ARRIVE_FROM = { x: 1.04, y: -0.3 };
function summon(): void {
  if (leaving) {
    callBack = true; // it's half off the screen: let it go, then call it straight back
    return;
  }
  if (summoned) {
    travel.used();
    return comeOut();
  }
  if (!travel.linked) {
    world.here(true);
    world.body.placeAt(ARRIVE_FROM);
    return comeOut();
  }
  // Perhaps it's on another device: the panel opens at once, and Mote follows (see `travelled`).
  world.body.vanish();
  comeOut();
  travel.summon(Date.now());
}
/** Mote is on this screen (or about to be): draw, wake, and show its panel. */
function comeOut(): void {
  clearTimeout(hideTimer);
  leaving = false;
  if (world.snapshot().state === 'stopped') world.dispatch({ type: 'privacy.resume' });
  summoned = true;
  recallUntil = performance.now() + 2500;
  document.body.classList.remove('dismissed');
  wakeAudio();
  run();
  touched();
  world.dispatch({ type: 'command.wake' });
}
/** Sleep, then stop drawing once it has settled. Sleep closes the mic and stops listening. */
function dismiss(): void {
  if (!summoned) return;
  travel.untold(world.takeNews(), Date.now()); // for wherever Mote comes out next
  travel.dismiss();
  world.here(false);
  callBack = false;
  tuckAway();
}
function tuckAway(): void {
  clearTimeout(hideTimer);
  leaving = false;
  if (callBack) window.setTimeout(summon, 300);
  callBack = false;
  summoned = false;
  world.keepFamiliarity();
  closeAsk();
  reply.hidden = true;
  world.dispatch({ type: 'command.sleep' });
  document.body.classList.add('dismissed');
  hideTimer = window.setTimeout(halt, 600);
  voicePlayer.rest(); // after its going-to-sleep sound, if it makes one
}
/** Privacy stop: everything stops at once, and Mote tucks away. Summoning resumes. */
function privacyStop(): void {
  travel.stop();
  leaving = callBack = false;
  world.dispatch({ type: 'privacy.stop' });
  summoned = false;
  closeAsk();
  reply.hidden = true;
  document.body.classList.add('dismissed');
  clearTimeout(hideTimer);
  halt();
  voicePlayer.rest({ now: true });
}

// ── travelling between the owner's devices (docs/TRAVEL.md) ──────────────────
/** Always through the top: a side would look wrong whenever the other device is on the other one. */
const throughTop = () => ({ x: world.body.surfaceCenter.x, y: -0.02 });
function travelled(e: TravelEvent): void {
  switch (e.type) {
    case 'leave':
      leaving = true;
      travel.untold(world.takeNews(), Date.now());
      closeAsk();
      touched();
      world.body.leaveBy(throughTop(), { note: e.carrying });
      // The loop tucks it away once it's gone; this is for when nothing is being drawn (a locked screen).
      hideTimer = window.setTimeout(() => leaving && tuckAway(), LEAVE_S * 1000 + 400);
      return;
    case 'arrive':
      comeOut();
      world.here(e.from === null); // it was with you on the other device a moment ago: no greeting
      if (e.from === null) world.body.placeAt(ARRIVE_FROM);
      else world.body.arriveFrom({ x: homeX(), y: -0.02 }, { note: e.notes.length > 0 });
      break;
    case 'back':
      comeOut();
      world.body.arriveFrom({ x: homeX(), y: -0.02 });
      if (!e.own) showReply(world.characterName, `Mote came back. ${WHY[e.why](travel.name(e.from))}`);
      break;
    case 'refused':
      world.decline(WHY[e.why](travel.name(e.to)));
      break;
    case 'notes':
      break;
  }
  showNotes();
  desktop?.sync(); // the window shows now, not at the page's next (slowed) timer
}
/** Where Mote lives along the top, as a share of the width. */
const homeX = () => (surface.width - DEFAULT_ROAM.marginPx) / surface.width;
let notesShown = '';
/** Messages brought here stay until "Got it"; ones waiting to go can be cancelled. */
function showNotes(): void {
  const key = JSON.stringify([travel.unread, travel.waiting]);
  if (key === notesShown) return;
  notesShown = key;
  brought.hidden = !travel.unread.length;
  brought.replaceChildren(
    h('span', { class: 'who' }, 'Mote brought you a message'),
    ...travel.unread.map((n) => h('p', {}, n.text)),
    h('button', { type: 'button', onclick: () => { travel.read(); showNotes(); } }, 'Got it'),
  );
  waitingBox.hidden = !travel.waiting.length;
  waitingBox.replaceChildren(
    h('span', { class: 'who' }, 'Waiting to go'),
    ...travel.waiting.map((n) => h('p', {}, `${travel.name(n.to)}: ${n.text} `, h('button', { type: 'button', onclick: () => { travel.cancelNote(n.id); showNotes(); } }, 'Cancel'))),
  );
}
world.setTravelRequests((text) => travel.request(text));
window.addEventListener('pointerdown', () => travel.used());
// While it's out, handovers keep good time; while it's away, the shell's once-a-second state does it.
setInterval(() => summoned && travel.tick(Date.now()), 100);

// ── stats readout ───────────────────────────────────────────────────────────
setInterval(() => {
  const now = performance.now();
  fpsShown = (frames * 1000) / (now - fpsSince);
  frames = 0;
  fpsSince = now;
  boundsBox.hidden = boundsBox.hidden || !summoned;
  const b = bounds();
  if (b && !boundsBox.hidden) Object.assign(boundsBox.style, { left: `${b.x}px`, top: `${b.y}px`, width: `${b.w}px`, height: `${b.h}px` });
  if (stats.hidden) return;
  const mem = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
  stats.textContent = [
    `state   ${world.snapshot().state}${summoned ? '' : ' (dismissed)'}`,
    `fps     ${fpsShown.toFixed(0)} (target ${stopLoop ? target : 0})`,
    `draw    ${drawMs.toFixed(2)} ms (${gl ? 'WebGL' : 'Canvas 2D'})`,
    `heap    ${mem ? (mem.usedJSHeapSize / 1048576).toFixed(1) + ' MB' : 'n/a'}`,
    `on mote ${overMote ? 'yes' : 'no'}`,
    `perch   ${!perchOn ? 'off' : !environment ? 'on, no desktop' : `${lastPerch?.goal ?? '-'}${lastPerch?.on ? ` on ${lastPerch.on}` : ''}`}`,
    `wander  ${!wanderOn ? 'off' : world.quiet ? 'stays home: quiet' : world.getTuning().reducedMotion ? `stays home: reduced motion${prefersReduced ? ' (browser setting)' : ' (M)'}` : lastRoam?.goal ?? '-'}`,
    `nearness ${world.wanderNearness().toFixed(2)} (social ${world.snapshot().autonomy.drives.social.toFixed(2)})`,
    `gait    ${gaitHeld ? `${gaitHeld} (held)` : `varied, now ${world.body.gait.style}`}`,
  ].join('\n');
}, 500);

// Timers keep wall-clock time, also while dismissed.
world.play.restore();
setInterval(() => world.play.pollTimer(), 1000);

/** Reduced motion keeps Mote home (no strolls, no travel styles): say so, rather than leave it looking broken. */
function explainStayingHome(toggled = false): void {
  if (!wanderOn) return;
  if (!world.getTuning().reducedMotion) {
    if (toggled) showReply('Wandering', 'Reduced motion is off: Mote is free to wander again.');
    return;
  }
  showReply(
    'Wandering',
    prefersReduced
      ? 'Mote stays home because this browser asks for reduced motion (a system or browser setting). Press M to let it wander anyway.'
      : 'Mote stays home while reduced motion is on. Press M to turn it off.',
  );
}
// At the start, for screen readers only: nothing but Mote on screen.
if (wanderOn && world.getTuning().reducedMotion) narration.textContent = 'Mote stays home while reduced motion is on.';

// The surface a desktop shell talks to (the Tauri menu bar app, through src/hosts/desktop/bridge.ts).
const status = () => ({ summoned, stopped: world.snapshot().state === 'stopped', wander: wanderOn, quiet: world.quiet, perch: perchOn, voice: world.voiceEnabled, natural: naturalOn && naturalReady, captions: captionsOn, buttons: !tools.hidden, ears: world.nameListening.enabled, listening: world.nameListening.active });
const api = {
  /** Which notes Mote is using, and how many (for the self-test). */
  notes: () => [world.vault?.label ?? null, world.vault?.index.size ?? 0],
  ask: (text: string) => world.submitPrompt(text, 'typed'), summon, dismiss, privacyStop, hitTest, bounds, isSummoned: () => summoned, roam: () => lastRoam, perch: () => lastPerch, environment: () => environment, setWander, setPerch, setEnvironment, status, travel: () => ({ phase: travel.phase, unread: travel.unread.map((n) => n.text), waiting: travel.waiting.length, transit: world.body.transitMode }) };
if (envDemo) mountEnvDemo(root, setEnvironment);
Object.assign(window, { swarmCompanion: api });
/** Region mode (Wayland): what takes clicks. Mote's padded bounds, with room for a frame or two of motion, and visible controls. */
function inputRects(): Array<{ x: number; y: number; w: number; h: number }> {
  const out: Array<{ x: number; y: number; w: number; h: number }> = [];
  // The ball has its own rectangle, so what's between it and Mote still takes clicks.
  const ball = lastPlan?.ball;
  const r0 = canvas.getBoundingClientRect();
  const parts = !lastPlan || !summoned ? [] : ball ? [{ ...lastPlan, dots: lastPlan.dots.filter((d) => d !== ball) }, { ...lastPlan, dots: [ball] }] : [lastPlan];
  for (const part of parts) {
    const b = planBounds(part, hitPad());
    if (b) out.push({ x: b.x + r0.left - 16, y: b.y + r0.top - 16, w: b.w + 32, h: b.h + 32 });
  }
  for (const el of document.querySelectorAll<HTMLElement>('.solid')) {
    // Hidden or display:none elements have no box; fixed ones have no offsetParent, so measure instead.
    if (el.closest('[hidden]') || getComputedStyle(el).visibility === 'hidden') continue;
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) out.push({ x: r.left, y: r.top, w: r.width, h: r.height });
  }
  return out;
}
const desktop = connectDesktop({ hitTest, status, summon, ask: openAsk, notesChanged: () => notes?.changed(), remindersDue, contextEvent: (raw) => {
  const e = parseContextEvent(raw);
  if (e && world.snapshot().state !== 'stopped') travel.event(e, Date.now());
}, travelState: (raw) => travel.state(raw, Date.now()), travelMessage: (from, raw) => travel.message(from, raw, Date.now()), dismiss, privacyStop, setWander: (on) => setWander(on, true), setQuiet: (on) => setQuiet(on, true), setPerch: (on) => setPerch(on, true), setEnvironment, setVoice: (on) => void setVoice(on), setNatural, setCaptions, setButtons, setEars: (on) => world.setNameListening(on), forgetMemory: () => world.forgetFamiliarity(), inputRects });
// The notes are read and watched only while Mote is out.
if (notes) setInterval(() => notes.setActive(summoned && world.snapshot().state !== 'stopped'), 250);
if (inDesktop && (storage.getItem(VOICE_KEY) ?? 'on') === 'on') void setVoice(true);
if (import.meta.env.DEV) Object.assign(window, { swarm: world });

if (summoned) {
  world.body.placeAt(ARRIVE_FROM);
  run();
  setTimeout(() => world.dispatch({ type: 'command.wake' }), 500);
} else {
  document.body.classList.add('dismissed');
  draw();
}
refresh();

function parseJson(s: string | null): unknown {
  try {
    return s ? JSON.parse(s) : null;
  } catch {
    return null;
  }
}

function safeStorage() {
  try {
    const k = '__swarm_probe__';
    localStorage.setItem(k, '1');
    localStorage.removeItem(k);
    return localStorage;
  } catch {
    const mem = new Map<string, string>();
    return { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
  }
}
