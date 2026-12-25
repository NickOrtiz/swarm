import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/space-grotesk/500.css';
import './stage.css';
import { objectIn } from '../app/objects';
import { World } from '../app/world';
import { DEFAULT_PALETTE, DEFAULT_TUNING, MOTE_SPATIAL, MoteGlRenderer, planMote, renderMote, sanitizeTuning, unitPx } from '../characters/mote';
import { CanvasSurface } from '../hosts/browser/canvas';
import { listCameras, openCamera, type OpenCamera } from '../hosts/browser/camera';
import { h } from '../hosts/browser/dom';
import { bindShortcuts } from '../hosts/browser/input';
import { startLoop } from '../hosts/browser/loop';
import { LocalVision } from '../hosts/browser/vision-mediapipe';
import { SoundPlayer } from '../hosts/browser/sound-player';
import { BrowserSpeech } from '../hosts/browser/speech-synthesis';
import { MicrophoneSource } from '../hosts/browser/microphone';
import { onDeviceListener, onDeviceSpeechStatus } from '../hosts/browser/speech';
import { loadFixtureVault } from '../app/fixture-vault';
import { LocalInbox } from '../app/inbox';
import { localMarks } from '../culture/brand-marks';
import { wikipedia } from '../hosts/browser/wikipedia';
import { fetchReleases } from '../hosts/browser/github';
import { IRIS_SPATIAL } from '../characters/iris';
import { VOID_SPATIAL } from '../characters/void';
import { attachOpenness, handCrop, CompanionController, HAND_TOUCH, HandTouch, PALM, PalmPerch, sanitizeSpatialProfile, type SpatialProfile, type HandShape, type PersonPose, spatialProfileKey, type SpatialIntent, type SpatialPose, type VisionObservation } from '../spatial';
import { Compositor } from './compositor';
import { GlCompositor } from './compositor-gl';
import { maskOccupancy } from './occupancy';
import { TouchLab } from './touch-lab';

/**
 * Stage: the camera picture with Mote in it (docs/SPATIAL.md, slice S0).
 * Opens in its own window so OBS can capture it (Window Capture → Virtual
 * Camera for Zoom / Meet). Camera is opt-in; vision runs locally; nothing is
 * recorded or uploaded here. Esc stops the camera at once.
 */
const storage = safeStorage();
const params = new URLSearchParams(location.search);
const tuning = sanitizeTuning(parseJson(storage.getItem('swarm.mote.tuning.current.v2')), DEFAULT_TUNING);
// Mote's nonverbal voice (and a guest's speech): synthesized here, off until the owner turns it on (V).
const voicePlayer = new SoundPlayer();
const world = new World({
  seed: Number(params.get('seed') ?? 1) >>> 0,
  tuning: { ...tuning },
  storage,
  nest: objectIn('nest', 'stage'), // no nest on camera (docs/NEST.md)
  toys: objectIn('ball', 'stage'), // nor a ball lying about
  voiceOutput: voicePlayer,
  speechOutput: new BrowserSpeech(),
  // Spoken requests ("Mote, tune my guitar", "Mote, look up …"): the same knowledge and
  // research settings as the Habitat (shared storage), the tuner's microphone, and the
  // name listener. All opt-in; Esc stops listening and the microphone at once.
  openMicrophone: (deviceId, purpose) => MicrophoneSource.open(deviceId, purpose),
  openListener: onDeviceListener(),
  // Brand logos kept on this machine only (git-ignored); without them, brands show colours only.
  brandMarks: localMarks(),
  knowledge: { vault: loadFixtureVault(), inbox: new LocalInbox(storage), research: wikipedia, topical: fetchReleases },
});
world.dispatch({ type: 'command.wake' });

const canvas = document.getElementById('stage') as HTMLCanvasElement;
const surface = new CanvasSurface(canvas, () => {});
const comp = new Compositor();
/**
 * Renderer test (docs/IMPLEMENTATION.md): the same Stage drawn by Canvas 2D or WebGL2.
 * ?renderer=webgl starts on WebGL; W switches. Canvas 2D stays the default and the fallback.
 */
let glCanvas = document.getElementById('stage-gl') as HTMLCanvasElement;
let gpu: { comp: GlCompositor; mote: MoteGlRenderer } | null = null;
let rendererNote = '';
/**
 * GPU resets: on this Intel Mac, Chrome sometimes drops the Stage's WebGL context while
 * MediaPipe's GPU pose model runs, and with the camera on it doesn't restore it. The Stage
 * draws with Canvas 2D at once (the picture never stops), then tries a fresh WebGL canvas a
 * moment later. Chrome may block WebGL for the page after a loss; then only reloading the
 * Stage brings it back, and the HUD says so. Each loss is counted in the HUD.
 */
const GL_RETRY_MS = 1000;
const GL_AUTO_RETRIES = 3;
let glRetries = 0;
let glRetryTimer = 0;
function onGlLost(): void {
  gpu = null;
  state.glLosses++;
  if (state.renderer !== 'webgl') return;
  setRenderer(false);
  if (glRetries >= GL_AUTO_RETRIES) {
    rendererNote = 'GPU resets keep happening: Canvas 2D (W tries WebGL again)';
    return;
  }
  glRetries++;
  rendererNote = 'GPU reset: Canvas 2D for a moment';
  clearTimeout(glRetryTimer);
  glRetryTimer = window.setTimeout(() => {
    rendererNote = '';
    setRenderer(true); // on a fresh canvas
    if (/blocked/i.test(rendererNote)) glRetries = GL_AUTO_RETRIES; // Chrome won't allow it until a reload
  }, GL_RETRY_MS);
}
/** A lost context can't be reused; a new canvas element gets a new one. */
function freshGlCanvas(): void {
  const next = glCanvas.cloneNode(false) as HTMLCanvasElement;
  glCanvas.replaceWith(next);
  glCanvas = next;
  glCanvas.addEventListener('webglcontextlost', onGlLost);
}
glCanvas.addEventListener('webglcontextlost', onGlLost);
function setRenderer(webgl: boolean): void {
  if (webgl && !gpu) {
    if (gpuMade) freshGlCanvas(); // never reuse a canvas whose context may have been lost
    try {
      const c = new GlCompositor(glCanvas);
      gpuMade = true;
      gpu = { comp: c, mote: new MoteGlRenderer(c.gl) };
      gpu.comp.backing = comp.backing;
      gpu.comp.lensing = state.lensing;
      if (state.mask) gpu.comp.setMask(state.mask.pixels);
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      rendererNote = /blocked/i.test(why) ? 'Chrome blocked WebGL after a GPU reset: Canvas 2D (reload the Stage for WebGL)' : `WebGL unavailable (${why}); using Canvas 2D`;
      webgl = false;
    }
  }
  state.renderer = webgl ? 'webgl' : 'canvas';
  glCanvas.hidden = !webgl;
  canvas.hidden = webgl;
  state.stats.drawMs = 0;
}
let gpuMade = false;
/** W: switch renderer by hand (also resets the automatic retry budget). */
function switchRenderer(): void {
  glRetries = 0;
  clearTimeout(glRetryTimer);
  rendererNote = '';
  setRenderer(state.renderer !== 'webgl');
}
/** L: Void's gravitational lensing (WebGL only; Canvas 2D can't bend the video). */
function toggleLensing(): void {
  state.lensing = !state.lensing;
  if (gpu) gpu.comp.lensing = state.lensing;
}
function toggleBacking(): void {
  comp.backing = !comp.backing;
  if (gpu) gpu.comp.backing = comp.backing;
}
const layer = document.createElement('canvas');
const lctx = layer.getContext('2d')!;
/** Each character's own way of moving; a guest uses its own while it fronts (docs/SPATIAL.md). */
const PROFILES: Record<string, SpatialProfile> = { mote: MOTE_SPATIAL, iris: IRIS_SPATIAL, void: VOID_SPATIAL };
const loadProfile = (id: string) => sanitizeSpatialProfile(parseJson(storage.getItem(spatialProfileKey(id))), PROFILES[id] ?? MOTE_SPATIAL);
/** Who is moving now: Mote, or the guest at the front. */
let mover = 'mote';
const companion = new CompanionController(loadProfile(mover));
/** Switch to the fronting guest's movement (and back), as the transformation happens in place. */
function syncMover(): void {
  const id = world.guest.current?.definition.id ?? 'mote';
  const next = PROFILES[id] ? id : 'mote';
  if (next === mover) return;
  mover = next;
  companion.profile = loadProfile(mover);
}
/** Poke and pet with your hands (docs/SPATIAL.md, Touch). T switches it off and on. */
const touch = new HandTouch();
/** Hold out a flat, still palm, facing up, and Mote may land on it (docs/PRESENCE.md, B1). */
const palm = new PalmPerch(Number(params.get('seed') ?? Date.now()));
/** How hard a poke bumps the character (frame widths per second). */
const POKE_BUMP = 0.6;
// Movement tuned in the Laboratory (another window) applies here at once.
window.addEventListener('storage', (e) => {
  if (e.key === spatialProfileKey(mover)) companion.profile = loadProfile(mover);
});

const state = {
  camera: null as OpenCamera | null,
  vision: null as LocalVision | null,
  starting: false,
  mirrored: storage.getItem('swarm.stage.mirror') !== 'off',
  clean: false,
  error: '',
  lastVideoTime: -1,
  visionTick: 0,
  timings: [] as string[],
  renderer: 'canvas' as 'canvas' | 'webgl',
  /** Void bends the video around it (WebGL renderer only). */
  lensing: true,
  /** How many times Chrome dropped the WebGL context (GPU resets) this session. */
  glLosses: 0,
  stats: { drawMs: 0, handTrackMs: 0, handSearchMs: 0, handRuns: 0, handRate: 0, handFound: 0, handFoundRate: 0, fps: 0, visionFps: 0, poseMs: 0, maskMs: 0, handMs: 0, frames: 0, visionFrames: 0, since: performance.now() },
  pose: null as SpatialPose | null,
  /** The latest person mask, kept only in memory and only while it is fresh enough to steer by. */
  mask: null as { pixels: ImageData; at: number; mirrored: boolean } | null,
  lastTouch: '',
  /** Latest hand shapes from the hand model, and when it last ran. */
  handShapes: { shapes: [] as HandShape[], at: -Infinity },
  lastPerson: null as PersonPose | null,
  /** Whether Mote was last told a hand is about (pointer-style attention). */
  attentionSentAt: -Infinity,
  attending: false,
};
/** The hand model runs at most this often (ms), and only while a hand is near or Mote is held. */
const HAND_INTERVAL_MS = 100;
/** "Near": a pose hand within this many character radii. */
const HAND_NEAR_RADII = 3;
/** A hand further off may still be holding out a palm: a slower look, only while Mote could take it up. */
const PALM_INTERVAL_MS = 220;
const PALM_WILLING: ReadonlySet<string> = new Set(['idle', 'curious']);
const FRAME_ASPECT = 16 / 9;
/** A person mask older than this is not used to decide behind / in front (the pose outline is). */
const MASK_FRESH_MS = 250;
/** Where the camera picture was last drawn (CSS pixels), for overlays. */
let lastFrame: { x: number; y: number; w: number; h: number } | null = null;
/** Hands seen in the latest pose (for the HUD). */
let obsHands = 0;

// ── UI: a camera indicator that is always visible, and a control strip (H hides it) ──
const ui = document.getElementById('stage-ui')!;
const indicator = h('div', { class: 'cam-indicator', role: 'status', 'aria-live': 'polite' });
const hud = h('div', { class: 'hud mono' });
// Live captions (C, for testing): can it hear me, and what is it hearing? Hidden in clean output (H).
const liveCaption = h('div', { class: 'live-caption mono', hidden: true, 'aria-live': 'off' });
const camSel = h('select', { 'aria-label': 'Camera' });
const startBtn = h('button', { type: 'button', onclick: () => void (state.camera ? stopCamera('stopped') : startCamera()) });
const bar = h(
  'div',
  { class: 'bar' },
  startBtn,
  camSel,
  h('button', { type: 'button', onclick: () => toggleIntent('follow_user') }, 'Follow (G)'),
  h('button', { type: 'button', onclick: () => toggleIntent('hold_position') }, 'Hold here (P)'),
  h('button', { type: 'button', onclick: () => companion.setIntent({ kind: 'navigate_behind_user' }) }, 'Go behind (B)'),
  h('button', { type: 'button', onclick: () => toggleTouch() }, 'Touch (T)'),
  h('button', { type: 'button', onclick: () => void setSound(!world.voiceEnabled) }, 'Sound (V)'),
  h('button', { type: 'button', onclick: () => void toggleEars() }, 'Ears (E)'),
  h('button', { type: 'button', onclick: () => world.showBrain(!world.brainShown) }, 'Brain (U)'),
  h('button', { type: 'button', onclick: () => world.setBrainDetail(!world.brainDetail) }, 'Brain details (Y)'),
  h('button', { type: 'button', onclick: () => void world.submitPrompt('talk to iris') }, 'Iris (I)'),
  h('button', { type: 'button', onclick: () => void world.submitPrompt('talk to void') }, 'Void (O)'),
  h('button', { type: 'button', onclick: () => toggleStayBehind() }, 'Stay behind (F)'),
  h('button', { type: 'button', onclick: () => toggleMirror() }, 'Mirror (M)'),
  h('button', { type: 'button', onclick: toggleBacking }, 'Backing (K)'),
  h('button', { type: 'button', onclick: switchRenderer }, 'Renderer (W)'),
  h('button', { type: 'button', onclick: toggleLensing }, 'Lensing (L)'),
  h('button', { type: 'button', onclick: () => world.dispatch({ type: 'command.delight' }) }, 'Delight (D)'),
  h('button', { type: 'button', onclick: () => lab.setOpen(!lab.open) }, 'Touch check (J)'),
  h('button', { type: 'button', onclick: () => setClean(true) }, 'Clean (H)'),
);
/** Touch check (J): why touch is or isn't happening, and a recorder for labelled takes (numbers only). */
const lab = new TouchLab(() => (state.camera ? state.camera.width / state.camera.height : FRAME_ASPECT));
ui.append(indicator, hud, liveCaption, bar, lab.panel, lab.overlay);
lab.onChange = () => refreshUi();
world.onChange(() => refreshUi()); // the listening indicator follows the World (heard, stopped, errors)

function refreshUi(): void {
  const on = state.camera !== null;
  const ears = world.nameListening;
  const earsText = ears.active && ears.followUp ? ' · ● Go ahead (follow-up)' : ears.active ? ` · ● Listening for “${world.characterName}”${ears.heard ? `: “${ears.heard}”` : ''}` : ears.enabled && ears.error ? ` · ○ Not listening: ${ears.error}` : '';
  const micText = world.audioStatus.source === 'microphone' ? ' · ● Microphone (tuner/music)' : '';
  indicator.textContent = (on ? '● Camera on · local only' : state.starting ? '○ Starting camera…' : '○ Camera off') + earsText + micText + (lab.recording ? ' · ● recording hand points' : '');
  indicator.classList.toggle('on', on);
  startBtn.textContent = on ? 'Stop camera (Esc)' : 'Start camera';
  bar.hidden = state.clean;
  hud.hidden = state.clean;
  const cap = world.liveCaption;
  liveCaption.hidden = state.clean || !cap;
  if (cap && !state.clean) {
    const status = cap.source === null ? '○ not listening (E turns ears on)' : cap.canHear ? '● hearing' : '○ not hearing (restarting)';
    const words = cap.text.length > 90 ? `…${cap.text.slice(-90)}` : cap.text;
    liveCaption.textContent = words ? `${status} · “${words}”` : status;
    liveCaption.classList.toggle('hearing', cap.canHear);
    liveCaption.classList.toggle('final', cap.final);
  }
}

async function fillCameras(): Promise<void> {
  const cams = await listCameras().catch(() => []);
  const keep = camSel.value || storage.getItem('swarm.stage.camera') || '';
  camSel.replaceChildren(...cams.map((c) => h('option', { value: c.deviceId }, c.label)));
  if (cams.some((c) => c.deviceId === keep)) camSel.value = keep;
}
camSel.addEventListener('change', () => {
  storage.setItem('swarm.stage.camera', camSel.value);
  if (state.camera) void startCamera();
});

async function startCamera(): Promise<void> {
  if (state.starting) return;
  state.starting = true;
  state.error = '';
  refreshUi();
  const t0 = performance.now();
  const lap = (what: string) => state.timings.push(`${what} ${Math.round(performance.now() - t0)} ms`);
  try {
    state.camera?.stop();
    state.camera = await openCamera({ deviceId: camSel.value || undefined });
    lap('camera');
    await fillCameras(); // labels appear once permission is granted
    lap('devices');
    state.vision ??= await LocalVision.create('/vision', params.get('vision') === 'cpu' ? 'CPU' : 'GPU', params.get('handcrop') === 'off' ? 'full' : 'crop');
    lap('vision');
  } catch (e) {
    state.error = e instanceof Error ? e.message : String(e);
    state.camera?.stop();
    state.camera = null;
  }
  state.starting = false;
  state.lastVideoTime = -1;
  refreshUi();
}

/** The pose hand nearest the character (the one the hand model looks at in crop mode). */
function nearestHand(person: PersonPose | null, p: SpatialPose) {
  let best = null;
  let bestD = Infinity;
  for (const h of person?.hands ?? []) {
    const d = Math.hypot(h.palm.x - p.x, (h.palm.y - p.y) / FRAME_ASPECT);
    if (d < bestD) {
      bestD = d;
      best = h;
    }
  }
  return best;
}

/** Is a pose hand within reach of the character (so the hand model is worth running)? */
function handNear(person: PersonPose | null, p: SpatialPose, radii = HAND_NEAR_RADII): boolean {
  const r = (p.size / 2) * radii;
  return (person?.hands ?? []).some((h) => Math.hypot(h.palm.x - p.x, (h.palm.y - p.y) / FRAME_ASPECT) < r);
}

/**
 * Mote watches a hand that comes close, as it watches the mouse in the Habitat: the hand's
 * position goes to the runtime as a pointer over Mote's own drawing layer.
 */
function sendAttention(pose: SpatialPose, L: number): void {
  const a = palm.attention ?? touch.attention;
  const now = performance.now();
  if (!a) {
    if (state.attending) world.dispatch({ type: 'pointer.leave' });
    state.attending = false;
    return;
  }
  if (now - state.attentionSentAt < 50) return;
  state.attentionSentAt = now;
  state.attending = true;
  const layerW = (L * pose.size) / (1.6 * unitPx(L, L)); // the drawing layer's width, in frame widths
  const x = 0.5 + (a.x - pose.x) / layerW;
  const y = 0.5 + (a.y - pose.y) / FRAME_ASPECT / layerW;
  world.dispatch({ type: 'pointer.move', x: Math.min(1, Math.max(0, x)), y: Math.min(1, Math.max(0, y)) });
}

/**
 * On the Stage a hand holds Mote in a closed fist: a grasp (inside the hand, escaping when the
 * hand opens), not the Habitat's pointer hold (dangling). Pet stays pet.
 */
function stageTouch(t: 'pet' | 'hold'): 'pet' | 'grasp' {
  return t === 'hold' ? 'grasp' : 'pet';
}

/** Mote could take up an offered palm: resting, and nobody else at the front. */
function palmWilling(): boolean {
  return PALM_WILLING.has(world.snapshot().state) && !world.guest.active && !world.quiet && touch.touching === null;
}
/** A push as it leaves a palm (frame widths per second); the spring brings it back. */
const SLIDE = 0.35;
/** Off the palm without a word: something else has hold of it. */
function stepOff(): void {
  if (palm.state === 'on') world.dispatch({ type: 'touch.end', touch: 'perch' });
  palm.reset();
  touch.perchedOn = null;
}

/** End a touch in progress (camera stopped, touch switched off). */
function releaseTouch(): void {
  if (touch.touching) world.dispatch({ type: 'touch.end', touch: stageTouch(touch.touching) });
  if (palm.state === 'on') world.dispatch({ type: 'touch.end', touch: 'perch' });
  palm.reset();
  touch.perchedOn = null;
  if (state.attending) world.dispatch({ type: 'pointer.leave' });
  state.attending = false;
  companion.carry(null);
  companion.attending = false;
  touch.reset();
  world.body.setCupped(0);
}
/** Sound on/off. Browsers only start audio from a click or key press, which this always is. */
async function setSound(on: boolean): Promise<void> {
  if (on && !SoundPlayer.supported()) return;
  if (on) await voicePlayer.enable();
  else await voicePlayer.disable();
  world.setVoiceEnabled(on);
}
// The text alternative for each sound, shown in the HUD (not in the clean output).
let caption = { text: '', at: 0 };
world.onVoice((d) => {
  if (d.voiced) caption = { text: d.utterance.caption, at: performance.now() };
});

function toggleTouch(): void {
  touch.enabled = !touch.enabled;
  storage.setItem('swarm.stage.touch', touch.enabled ? 'on' : 'off');
  if (!touch.enabled) releaseTouch();
}
touch.enabled = storage.getItem('swarm.stage.touch') !== 'off';

function stopCamera(_reason: string): void {
  lab.stopRecording(false); // no camera, no frames: end the take (Esc drops it before this)
  releaseTouch();
  state.camera?.stop();
  state.camera = null;
  state.mask = null;
  comp.clearMask();
  gpu?.comp.clearMask();
  refreshUi();
}

/** Ears (E): answer to "Mote, …". Needs on-device recognition; never falls back to the cloud. */
async function toggleEars(): Promise<void> {
  if (world.nameListening.enabled) {
    world.setNameListening(false);
    return refreshUi();
  }
  const status = await onDeviceSpeechStatus();
  if (status !== 'available') {
    state.error = status === 'downloadable' ? 'Ears need the on-device language pack: install it once from the Habitat (Push-to-talk).' : 'On-device speech recognition isn’t available in this browser, so ears stay off.';
    return refreshUi();
  }
  world.setNameListening(true);
  refreshUi();
}

function toggleMirror(): void {
  state.mirrored = !state.mirrored;
  storage.setItem('swarm.stage.mirror', state.mirrored ? 'on' : 'off');
}
/** Follow and hold are toggles: pressing again goes back to hovering by a shoulder. */
function toggleIntent(kind: 'follow_user' | 'hold_position'): void {
  const next: SpatialIntent = companion.currentIntent === kind ? { kind: 'hover_near_user' } : { kind };
  companion.setIntent(next);
}
function toggleStayBehind(): void {
  companion.stayBehind = !companion.stayBehind;
}
function setClean(on: boolean): void {
  state.clean = on;
  refreshUi();
}

bindShortcuts({
  Escape: {
    label: 'privacy stop: camera and sound off',
    down: () => {
      lab.stopRecording(true); // privacy stop drops the take in progress
      stopCamera('privacy stop');
      void setSound(false);
      world.setNameListening(false);
      world.stopAudio('privacy stop');
    },
  },
  t: { label: 'touch with your hands on / off', down: toggleTouch },
  v: { label: 'sound on / off', down: () => void setSound(!world.voiceEnabled) },
  e: { label: 'ears: answer to its name on / off (on-device)', down: () => void toggleEars() },
  u: { label: 'brain on / off (prototype)', down: () => world.showBrain(!world.brainShown) },
  y: { label: 'brain details: beads and pulses on / off (prototype)', down: () => world.setBrainDetail(!world.brainDetail) },
  c: { label: 'live captions on / off (testing: can it hear me?)', down: () => world.setLiveCaptions(!world.liveCaptionsEnabled) },
  i: { label: 'bring out Iris', down: () => void world.submitPrompt('talk to iris') },
  o: { label: 'bring out Void', down: () => void world.submitPrompt('talk to void') },
  g: { label: 'follow me (again: hover)', down: () => toggleIntent('follow_user') },
  p: { label: 'hold here (again: hover)', down: () => toggleIntent('hold_position') },
  r: { label: 'take a new distance reference', down: () => companion.resetDepthReference() },
  b: { label: 'go behind to the other side', down: () => companion.setIntent({ kind: 'navigate_behind_user' }) },
  f: { label: 'stay behind', down: toggleStayBehind },
  m: { label: 'mirror', down: toggleMirror },
  k: { label: 'dark backing', down: toggleBacking },
  w: { label: 'renderer: Canvas 2D / WebGL', down: switchRenderer },
  l: { label: "Void's lensing on / off (WebGL)", down: toggleLensing },
  j: { label: 'touch check (why touch is or isn\'t happening)', down: () => lab.setOpen(!lab.open) },
  n: { label: 'record a touch take / stop (numbers only)', down: () => lab.toggleRecording() },
  h: { label: 'clean output', down: () => setClean(!state.clean) },
  d: { label: 'delight', down: () => world.dispatch({ type: 'command.delight' }) },
  ...Object.fromEntries((['smile', 'sad', 'angry', 'embarrassed', 'goofy', 'cringe'] as const).map((f, i) => [String(i + 1), { label: f, down: () => void world.submitPrompt(`make a ${f === 'smile' ? 'happy' : f} face`) }])),
});

// ── the loop: vision (when the camera has a new frame) → spatial → Mote → composite ──
startLoop((dt) => {
  world.tick(dt);
  syncMover();
  let obs: VisionObservation | null = null;
  const cam = state.camera;
  const v = state.vision;
  if (cam && v && cam.video.readyState >= 2 && cam.video.currentTime !== state.lastVideoTime) {
    // One model per new camera frame, alternating, so a frame stays cheap on a slow GPU. The person
    // mask is only computed when Mote is (or is about to be) behind the person.
    state.lastVideoTime = cam.video.currentTime;
    const src = v.prepare(cam.video);
    const p = state.pose;
    const needMask = companion.stayBehind || (p !== null && (p.crossing || p.behind > 0.01));
    // The hand model (open hand or fist) is the costliest: only when a hand is near Mote or Mote is held.
    const needHands =
      touch.enabled &&
      p !== null &&
      ((performance.now() - state.handShapes.at >= HAND_INTERVAL_MS && (touch.touching === 'hold' || palm.state !== 'away' || handNear(state.lastPerson, p))) ||
        (performance.now() - state.handShapes.at >= PALM_INTERVAL_MS && palmWilling() && handNear(state.lastPerson, p, PALM.reach)));
    state.visionTick++;
    // Pose every other frame; the frames between go to the mask and/or the hand model.
    const odd = state.visionTick % 2 === 1;
    const extra = !odd ? null : needMask && needHands ? (state.visionTick % 4 === 1 ? 'mask' : 'hands') : needMask ? 'mask' : needHands ? 'hands' : null;
    if (extra === 'mask') {
      const r = v.mask(src, performance.now());
      comp.setMask(r.mask);
      gpu?.comp.setMask(r.mask);
      if (r.mask) state.mask = { pixels: r.mask, at: performance.now(), mirrored: state.mirrored };
      state.stats.maskMs += (r.ms - state.stats.maskMs) * 0.2;
    } else if (extra === 'hands') {
      // Crop mode: one hand, in a square around the pose hand nearest the character, cut from the
      // full-resolution picture. Full mode (?handcrop=off): two hands in the whole (downscaled) frame.
      const near = v.handMode === 'crop' && p ? nearestHand(state.lastPerson, p) : null;
      const r = near ? v.handInCrop(cam.video, handCrop(near, cam.width / cam.height), performance.now(), state.mirrored) : v.hands(src, performance.now(), state.mirrored, cam.width / cam.height);
      state.handShapes = { shapes: r.hands, at: performance.now() };
      const s = state.stats;
      s.handMs += (r.ms - s.handMs) * 0.3;
      // Found a hand: MediaPipe tracks it (cheap). None: it searched the whole input (costly).
      if (r.hands.length) s.handTrackMs = s.handTrackMs ? s.handTrackMs + (r.ms - s.handTrackMs) * 0.2 : r.ms;
      else s.handSearchMs = s.handSearchMs ? s.handSearchMs + (r.ms - s.handSearchMs) * 0.2 : r.ms;
      s.handRuns++;
      if (r.hands.length) s.handFound++;
    } else {
      const r = v.pose(src, performance.now(), state.mirrored);
      state.lastPerson = r.person;
      const shapesFresh = performance.now() - state.handShapes.at < 250;
      obs = { t: performance.now(), person: r.person && shapesFresh ? attachOpenness(r.person, state.handShapes.shapes) : r.person };
      state.stats.poseMs += (r.ms - state.stats.poseMs) * 0.2;
    }
    state.stats.visionFrames++;
  }
  const m = state.mask;
  const fresh = m && cam && m.mirrored === state.mirrored && performance.now() - m.at < MASK_FRESH_MS;
  if (m && !fresh) state.mask = null;
  if (obs) obsHands = obs.person?.hands?.length ?? 0;
  const pose = companion.update(dt, obs, fresh ? maskOccupancy(m.pixels, m.mirrored, cam.width / cam.height) : null);
  state.pose = pose;
  if (obs) {
    const touchEvents = touch.update(obs.t, pose, obs.person);
    world.body.setCupped(touch.cupping); // huddles and starts to turn as a hand closes around it
    lab.frame(obs.t, pose, obs.person, touchEvents);
    for (const e of touchEvents) {
      if (e.kind === 'poke') {
        world.dispatch({ type: 'interaction.poke', x: pose.x, y: pose.y });
        companion.nudge(e.dir.x * POKE_BUMP, e.dir.y * POKE_BUMP);
        state.lastTouch = 'poked';
      } else if (e.kind === 'start') {
        if (e.touch === 'hold' && palm.handId !== null) stepOff(); // the hand it sits on closed around it
        world.dispatch({ type: 'touch.start', touch: stageTouch(e.touch) });
        if (e.touch === 'pet') companion.attending = true;
        state.lastTouch = e.touch === 'pet' ? 'petting' : 'held';
      } else if (e.kind === 'carry') {
        companion.carry(e.at, true); // inside the fist
      } else if (e.touch === 'hold') {
        world.dispatch({ type: 'touch.end', touch: 'grasp', ...(e.fling ? { fling: { vx: e.fling.x, vy: e.fling.y } } : {}) });
        companion.carry(null);
        if (e.fling) companion.nudge(e.fling.x, e.fling.y);
        state.lastTouch = e.fling ? 'thrown' : 'let go';
      } else {
        world.dispatch({ type: 'touch.end', touch: e.touch });
        companion.attending = false;
        state.lastTouch = 'pet ended';
      }
    }
  }

  if (obs) {
    const open = touch.enabled && pose.tracking === 'ok' && !pose.crossing && pose.behind === 0 && touch.touching !== 'hold' && !world.guest.active;
    palm.calm = Boolean(world.getTuning().reducedMotion);
    for (const e of palm.update(obs.t, pose, obs.person, open, palmWilling())) {
      state.lastTouch = e.kind === 'off' ? `off your palm (${e.why})` : `palm: ${e.kind}`;
      if (e.kind === 'decline') world.decline(`${world.characterName} looks at your hand, and would rather not just now.`);
      else if (e.kind === 'land') world.dispatch({ type: 'touch.start', touch: 'perch' });
      else if (e.kind === 'off') {
        if (e.landed) world.dispatch({ type: 'touch.end', touch: 'perch', ...(e.why === 'slip' ? { slip: true as const } : {}) });
        companion.carry(null);
        if (e.why === 'slip') companion.nudge(e.dir * SLIDE, SLIDE);
        else if (e.why === 'bored') companion.nudge(0, -SLIDE);
      }
    }
    touch.perchedOn = palm.handId;
  }
  // Every drawn frame, so a hop is smooth between looks at the camera. (In a fist, touch does the carrying.)
  const onPalm = palm.target(performance.now());
  if (onPalm) companion.carry(onPalm);
  comp.contact = palm.shadow(pose);
  if (gpu) gpu.comp.contact = comp.contact;

  // Mote draws itself into a square layer sized so it renders near 1:1 on screen.
  const frameW = Math.min(surface.width, (surface.height * 16) / 9);
  const dPx = pose.size * frameW;
  const L = Math.max(256, Math.min(1152, Math.round(dPx / 0.176 / 64) * 64));
  if (layer.width !== L) {
    layer.width = layer.height = L;
    world.body.setViewport(L, L);
  }
  sendAttention(pose, L);
  const t0 = performance.now();
  if (state.renderer === 'webgl' && gpu) {
    const plan = planMote(world.body, L, L, DEFAULT_PALETTE, { shadow: false });
    const g = gpu;
    lastFrame = g.comp.draw(cam?.video ?? null, state.mirrored, pose, L, 1.6 * unitPx(L, L), (xf) => g.mote.draw(plan, xf), plan.lens);
  } else {
    renderMote(lctx, world.body, L, L, DEFAULT_PALETTE, { transparent: true, shadow: false });
    lastFrame = comp.draw(surface.ctx, surface.width, surface.height, cam?.video ?? null, state.mirrored, pose, layer, 1.6 * unitPx(L, L));
  }
  lab.render(touch.readout, performance.now(), cam ? lastFrame : null, pose, state.clean);
  // CPU time to draw a frame (GPU work runs after this, asynchronously).
  state.stats.drawMs += (performance.now() - t0 - state.stats.drawMs) * 0.1;

  const s = state.stats;
  s.frames++;
  const now = performance.now();
  if (now - s.since > 500) {
    s.fps = (s.frames * 1000) / (now - s.since);
    s.visionFps = (s.visionFrames * 1000) / (now - s.since);
    s.handRate = (s.handRuns * 1000) / (now - s.since);
    s.handFoundRate = s.handRuns ? s.handFound / s.handRuns : 0;
    s.frames = s.visionFrames = s.handRuns = s.handFound = 0;
    s.since = now;
    refreshUi(); // the listening indicator's "heard" text expires on its own
    hud.textContent = [
      cam ? `${cam.label} · ${cam.width}×${cam.height}` : 'no camera',
      `${state.renderer === 'webgl' ? 'WebGL2' : 'Canvas 2D'} (W) · draw ${s.drawMs.toFixed(1)} ms CPU${state.renderer === 'webgl' && !state.lensing ? ' · lensing off' : ''}${state.glLosses ? ` · GPU resets ${state.glLosses}` : ''}${rendererNote ? ` · ${rendererNote}` : ''}`,
      `render ${s.fps.toFixed(0)} fps · vision ${s.visionFps.toFixed(0)} fps (${state.vision?.delegate ?? '—'})`,
      `pose ${s.poseMs.toFixed(1)} ms · mask ${s.maskMs.toFixed(1)} ms`,
      `${mover} · ${pose.intent.replace(/_/g, ' ')} · tracking ${pose.tracking} · side ${pose.side} · behind ${pose.behind.toFixed(2)}${pose.crossing ? ' · crossing' : ''}`,
      world.brainShown ? `brain (U) · details ${world.brainDetail ? 'on' : 'off'} (Y)` : '',
      `sound ${world.voiceEnabled ? 'on' : 'off'}${world.voiceEnabled && performance.now() - caption.at < 2500 ? ` · ${caption.text}` : ''}`,
      `touch ${touch.enabled ? 'on' : 'off'}${touch.touching ? ` · ${touch.touching === 'hold' ? 'held' : 'petting'}` : state.lastTouch ? ` · last: ${state.lastTouch}` : ''} · hands ${obsHands}${handGrips()}`,
      palm.state !== 'away' ? `palm: ${palm.state}` : palm.readout ? `palm up ${palm.readout.up.toFixed(2)} (≥${PALM.offerUp}) · flat ${palm.readout.flat.toFixed(2)} (≥${PALM.open}) · moving ${palm.readout.speed.toFixed(2)} (≤${PALM.stillSpeed})` : '',
      `hand model (${state.vision?.handMode ?? '—'}) ${performance.now() - state.handShapes.at < 1000 ? `${s.handRate.toFixed(0)}/s · found ${Math.round(s.handFoundRate * 100)}%` : 'idle'} · tracking ${s.handTrackMs ? `${s.handTrackMs.toFixed(0)} ms` : '—'} · searching ${s.handSearchMs ? `${s.handSearchMs.toFixed(0)} ms` : '—'}`,
      `distance ${pose.userDepth === null ? 'measuring…' : `×${pose.userDepth.toFixed(2)} of start (R resets)`}`,
      state.error ? `error: ${state.error}` : '',
    ]
      .filter(Boolean)
      .join('\n');
  }
});

refreshUi();
setRenderer(params.get('renderer') === 'webgl');
void fillCameras();
// For tests and the smoke run (no secrets here): read-only stage state.
(window as unknown as { swarmStage: unknown }).swarmStage = { state, world, companion, palm, start: startCamera, stop: stopCamera, setRenderer: (webgl: boolean) => (state.renderer === 'webgl') !== webgl && switchRenderer() };

function parseJson(s: string | null): unknown {
  try {
    return s ? JSON.parse(s) : null;
  } catch {
    return null;
  }
}
function safeStorage() {
  try {
    localStorage.setItem('__swarm_probe__', '1');
    localStorage.removeItem('__swarm_probe__');
    return localStorage;
  } catch {
    const mem = new Map<string, string>();
    return { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
  }
}

function handGrips(): string {
  const fresh = performance.now() - state.handShapes.at < 500;
  if (!fresh || !state.handShapes.shapes.length) return '';
  return ' (' + state.handShapes.shapes.map((h) => (h.openness < HAND_TOUCH.fistBelow ? 'fist' : h.openness > HAND_TOUCH.openAbove ? 'open' : '…')).join(', ') + ')';
}
