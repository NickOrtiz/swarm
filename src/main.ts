import '@fontsource/space-grotesk/400.css';
import '@fontsource/space-grotesk/500.css';
import '@fontsource/space-grotesk/600.css';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/500.css';
import './styles.css';
import { World } from './app/world';
import { DEFAULT_TUNING, MOTE_SPATIAL, renderMote, sanitizeTuning } from './characters/mote';
import { mountHabitat } from './habitat/habitat';
import { CanvasSurface } from './hosts/browser/canvas';
import { bindPointer, bindShortcuts } from './hosts/browser/input';
import { listAudioInputs, MicrophoneSource } from './hosts/browser/microphone';
import { installOnDeviceSpeech, onDeviceListener, onDeviceSpeech, onDeviceSpeechStatus } from './hosts/browser/speech';
import { BrowserSpeech } from './hosts/browser/speech-synthesis';
import { openMeteo } from './hosts/browser/open-meteo';
import { WeatherController } from './app/weather';
import { localMarks } from './culture/brand-marks';
import { loadFixtureVault } from './app/fixture-vault';
import { LocalInbox } from './app/inbox';
import { loadVault } from './knowledge';
import { wikipedia } from './hosts/browser/wikipedia';
import { fetchReleases } from './hosts/browser/github';
import {
  FolderInbox,
  MAX_FILES,
  ensurePermission,
  folderAccessSupported,
  forgetFolder,
  pickVaultFolder,
  readVaultFolder,
  recallFolder,
  rememberFolder,
  type VaultDir,
} from './hosts/browser/vault-folder';
import { startLoop } from './hosts/browser/loop';
import { mountLaboratory } from './laboratory/lab';
import type { LabStageTuning } from './laboratory/types';
import { SPATIAL_PROFILE_CONTROLS, sanitizeSpatialProfile, spatialProfileKey, type SpatialProfile } from './spatial';
import { IRIS_SPATIAL } from './characters/iris';
import { VOID_SPATIAL } from './characters/void';
import { SoundPlayer } from './hosts/browser/sound-player';
import { createVoiceLab } from './app/voice-lab';
import { describeReading } from './perception/pitch';

/**
 * Composition root. Wires browser host ↔ World (runtime + Mote + text double)
 * ↔ Habitat and Laboratory UIs.
 */
const TUNING_KEY = 'swarm.mote.tuning.current.v2';
const LAB_KEY = 'swarm.lab.open';
const storage = safeStorage();

const params = new URLSearchParams(location.search);
const seed = Number(params.get('seed') ?? 1) >>> 0;
const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const saved = sanitizeTuning(parseJson(storage.getItem(TUNING_KEY)), DEFAULT_TUNING);
const tuning = prefersReduced ? { ...saved, reducedMotion: true } : saved;

// Mote's nonverbal voice: synthesized locally, off until the owner turns it on (V or the Voice button).
const voicePlayer = new SoundPlayer();
const world = new World({
  voiceOutput: voicePlayer,
  // Iris's speech: on-device voices only, and only when the voice is on.
  speechOutput: new BrowserSpeech(),
  seed,
  tuning,
  storage,
  openMicrophone: (deviceId, purpose) => MicrophoneSource.open(deviceId, purpose),
  openSpeech: onDeviceSpeech(),
  // Answering to its name: off until the owner turns it on; on-device recognition only.
  openListener: onDeviceListener(),
  // Brand logos kept on this machine only (git-ignored); without them, brands show colours only.
  brandMarks: localMarks(),
  // M5: questions search a synthetic, read-only fixture vault (labeled). Your real vault comes in M6.
  knowledge: { vault: loadFixtureVault(), inbox: new LocalInbox(storage), research: wikipedia, topical: fetchReleases },
});
// ── Knowledge source: fixture vault by default; the owner's folder on request (M6) ──
const knowledgeL = new Set<() => void>();
const kState = { connected: null as string | null, remembered: null as string | null, message: '' };
const kChanged = () => knowledgeL.forEach((l) => l());
void recallFolder().then((d) => {
  kState.remembered = d?.name ?? null;
  kChanged();
});
async function connectFolder(dir: VaultDir): Promise<void> {
  if (!(await ensurePermission(dir, 'read'))) {
    kState.message = 'Read permission was not granted. Nothing was read.';
    return kChanged();
  }
  kState.message = `Reading ${dir.name}…`;
  kChanged();
  const { files, skipped, truncated } = await readVaultFolder(dir);
  const v = loadVault(files, dir.name, false, { lenient: true });
  v.skipped.push(...skipped);
  world.setKnowledge(v, new FolderInbox(dir));
  await rememberFolder(dir);
  kState.connected = kState.remembered = dir.name;
  kState.message = `Read ${v.index.size} notes from “${dir.name}” (read-only)${v.skipped.length ? `, skipped ${v.skipped.length}` : ''}${truncated ? `; stopped at ${MAX_FILES} files` : ''}.`;
  kChanged();
}
const knowledgeBindings = {
  status: () => {
    const v = world.vault;
    return {
      label: v ? `${v.fixture ? 'fixture vault' : v.label} (${v.index.size})` : 'none',
      fixture: v?.fixture ?? true,
      folderSupported: folderAccessSupported(),
      remembered: kState.remembered,
      connected: kState.connected,
      inbox: world.inboxLabel,
      research: world.researchEnabled,
      researchAvailable: world.researchAvailable,
      autoSave: world.autoSave,
      message: kState.message,
      topical: world.topicalEnabled,
      topicalAvailable: world.topicalAvailable,
      proactive: world.proactive,
      publicMode: world.publicMode,
      watched: world.watched,
    };
  },
  onChange: (l: () => void) => {
    knowledgeL.add(l);
    const off = world.onChange(l);
    return () => {
      knowledgeL.delete(l);
      off();
    };
  },
  pickFolder: async () => {
    try {
      await connectFolder(await pickVaultFolder());
    } catch (e) {
      kState.message = (e as Error).name === 'AbortError' ? 'No folder chosen.' : `Couldn't open the folder: ${(e as Error).message}`;
      kChanged();
    }
  },
  reconnect: async () => {
    const d = await recallFolder();
    if (d) await connectFolder(d).catch((e: Error) => ((kState.message = `Couldn't reconnect: ${e.message}`), kChanged()));
  },
  useFixture: async () => {
    await forgetFolder().catch(() => undefined);
    world.setKnowledge(loadFixtureVault(), new LocalInbox(storage));
    kState.connected = kState.remembered = null;
    kState.message = 'Using the fixture vault. The folder was forgotten (no handle kept).';
    kChanged();
  },
  setResearch: (on: boolean) => world.setResearchEnabled(on),
  setAutoSave: (on: boolean) => world.setAutoSave(on),
  setTopical: (on: boolean) => world.setTopicalEnabled(on),
  setProactive: (on: boolean) => world.setProactive(on),
  setPublicMode: (on: boolean) => world.setPublicMode(on),
};

// Local weather: off until the owner opts in (browser location, or a typed city).
const weather = new WeatherController(openMeteo, storage, {
  onReading: (r) => world.setLiveWeather(r),
  paused: () => world.snapshot().state === 'stopped',
});
void weather.restore();
// Push-to-talk is off until the owner opts in (and only if on-device recognition exists).
let speechEnabled = false;

const app = document.getElementById('app')!;
const habitatEl = document.getElementById('habitat')!;
const labEl = document.getElementById('lab')!;

let labOpen = params.has('lab') || storage.getItem(LAB_KEY) !== 'false';
const setLab = (open: boolean) => {
  labOpen = open;
  storage.setItem(LAB_KEY, String(open));
  app.classList.toggle('lab-open', open);
  labEl.hidden = !open;
};

const voiceL = new Set<(c: string) => void>();
world.onVoice((d) => d.voiced && voiceL.forEach((l) => l(d.utterance.caption)));
async function setVoice(on: boolean): Promise<void> {
  if (on) await voicePlayer.enable();
  else await voicePlayer.disable();
  world.setVoiceEnabled(on);
}

const habitat = mountHabitat(habitatEl, {
  sourceAt: (at) => world.setSourceAnchor(at),
  voice: {
    supported: SoundPlayer.supported(),
    isEnabled: () => world.voiceEnabled,
    setEnabled: setVoice,
    onCaption: (l) => {
      voiceL.add(l);
      return () => voiceL.delete(l);
    },
  },
  characterName: world.characterName,
  snapshot: () => world.snapshot(),
  onText: (l) => world.onText(l),
  onChange: (l) => world.onChange(l),
  privacyStop: () => world.dispatch({ type: 'privacy.stop' }),
  privacyResume: () => world.dispatch({ type: 'privacy.resume' }),
  isReducedMotion: () => Boolean(world.getTuning().reducedMotion),
  setReducedMotion: (v) => world.setTuning({ ...world.getTuning(), reducedMotion: v }),
  isLabOpen: () => labOpen,
  toggleLab: () => setLab(!labOpen),
  audio: {
    status: () => {
      const a = world.audioStatus;
      return {
        source: a.source,
        purpose: a.source ? (world.tunerStatus ? 'tuner' : a.purpose ?? 'music') : null,
        label: a.label,
        mock: a.mock,
        level: a.features?.level ?? 0,
        active: a.features?.active ?? false,
        error: a.error,
        available: a.microphoneAvailable && Boolean(navigator.mediaDevices?.getUserMedia),
      };
    },
    startMicrophone: (id) => world.startMicrophone(id),
    startTuner: (id) => world.startTuner(id),
    tuner: () => {
      const r = world.tunerStatus;
      return r ? { line: describeReading(r), note: r.active && r.note ? `${r.note.name}${r.note.octave}` : null, inTune: r.inTune } : null;
    },
    stop: () => world.stopAudio(),
    listInputs: listAudioInputs,
  },
  knowledge: knowledgeBindings,
  weather: {
    state: () => weather.snapshot,
    onChange: (l) => weather.onChange(l),
    useLocation: () => weather.useLocation(),
    searchCity: (name) => weather.searchCity(name),
    useCity: (p) => weather.useCity(p),
    turnOff: () => weather.turnOff(),
  },
  conversation: {
    entries: () => world.conversation,
    onChange: (l) => world.onConversation(l),
    submit: (text) => world.submitPrompt(text, 'typed'),
    openNote: (id) => world.noteText(id),
    saveProposal: (id) => void world.saveProposal(id),
    discardProposal: (id) => world.discardProposal(id),
    undoSave: (id) => void world.removeSaved(id),
    ideaAction: (id, status) => world.setIdeaStatus(id, status),
    briefFor: (id) => world.artifactFor(id),
    saveBrief: (id) => void world.saveArtifact(id),
    dismissTopic: (id) => world.dismissTopic(id),
    knowledgeLabel: () => (world.vault ? `${world.vault.fixture ? 'fixture vault' : world.vault.label} (${world.vault.index.size})` : null),
    clear: () => world.clearConversation(),
  },
  play: {
    status: () => {
      const t = world.play.timer.current;
      const g = world.play.gameState;
      return {
        timer: t ? { kind: t.kind, label: t.label, remainingMs: world.play.timer.remainingMs(), totalMs: t.totalMs } : null,
        game: g ? { streak: g.streak, best: g.best, catches: g.catches } : null,
      };
    },
    startFocus: (minutes) => world.play.startTimer('focus', minutes * 60_000),
    stopTimer: () => void world.play.stopTimer(),
    startGame: () => world.play.startGame(),
    stopGame: () => world.play.stopGame(),
  },
  speech: {
    status: () => onDeviceSpeechStatus(),
    install: () => installOnDeviceSpeech(),
    isEnabled: () => speechEnabled,
    setEnabled: (v) => {
      speechEnabled = v;
    },
    interim: () => world.speechInterim,
  },
  ears: {
    state: () => world.nameListening,
    setEnabled: (v) => world.setNameListening(v),
    followUps: () => world.followUpsEnabled,
    setFollowUps: (v) => world.setFollowUps(v),
  },
  captions: {
    get: () => world.liveCaption,
    enabled: () => world.liveCaptionsEnabled,
    setEnabled: (v) => world.setLiveCaptions(v),
  },
});
const STAGE_PROFILES: Record<string, SpatialProfile> = { mote: MOTE_SPATIAL, iris: IRIS_SPATIAL, void: VOID_SPATIAL };
const approved = (id: string) => STAGE_PROFILES[id] ?? MOTE_SPATIAL;
const stageTuning: LabStageTuning = {
  characters: [
    { id: 'mote', name: 'Mote' },
    { id: 'iris', name: 'Iris' },
    { id: 'void', name: 'Void' },
  ],
  controls: SPATIAL_PROFILE_CONTROLS,
  get: (id) => ({ ...sanitizeSpatialProfile(parseJson(storage.getItem(spatialProfileKey(id))), approved(id)) }),
  set: (id, v) => storage.setItem(spatialProfileKey(id), JSON.stringify(sanitizeSpatialProfile(v, approved(id)))),
  reset: (id) => storage.setItem(spatialProfileKey(id), JSON.stringify(approved(id))),
};
mountLaboratory(labEl, world, { voice: createVoiceLab(world, voicePlayer, setVoice), stage: stageTuning });
setLab(labOpen);

// Resizing a canvas clears it: draw again at once, so no frame ever shows an empty stage.
let drawNow: (() => void) | null = null;
const surface = new CanvasSurface(habitat.canvas, (w, h) => {
  world.setViewport(w, h);
  drawNow?.();
});
drawNow = () => renderMote(surface.ctx, world.body, surface.width, surface.height);
bindPointer(habitat.stage, (p) => world.pointer(p));
// Timers keep wall-clock time; check them even while the tab is hidden (the animation loop pauses then).
world.play.restore();
setInterval(() => world.play.pollTimer(), 1000);

const firstGag = world.gags[0]?.id;
bindShortcuts({
  w: { label: 'wake', down: () => world.dispatch({ type: 'command.wake' }) },
  s: { label: 'sleep', down: () => world.dispatch({ type: 'command.sleep' }) },
  d: { label: 'delight', down: () => world.dispatch({ type: 'command.delight' }) },
  g: {
    label: 'gag',
    down: () => firstGag && world.dispatch({ type: 'reference.recognized', referenceId: firstGag, mock: true }),
  },
  x: { label: 'dismiss gag', down: () => world.dispatch({ type: 'gag.dismiss' }) },
  Space: {
    label: 'attention / push-to-talk (hold)',
    down: () => (speechEnabled ? void world.beginPushToTalk() : world.dispatch({ type: 'attention.request' })),
    up: () => (speechEnabled ? void world.endPushToTalk() : world.dispatch({ type: 'attention.release' })),
  },
  '/': { label: 'focus prompt', down: () => document.getElementById('prompt')?.focus() },
  Escape: { label: 'privacy stop', down: () => world.dispatch({ type: 'privacy.stop' }) },
  p: { label: 'resume', down: () => world.dispatch({ type: 'privacy.resume' }) },
  m: {
    label: 'reduced motion',
    down: () => world.setTuning({ ...world.getTuning(), reducedMotion: !world.getTuning().reducedMotion }),
  },
  // Esc privacy stop also ends audio capture (via the runtime transition).
  '.': { label: 'pause', down: () => world.setPaused(!world.paused) },
  l: { label: 'laboratory', down: () => setLab(!labOpen) },
  v: { label: 'voice', down: () => void setVoice(!world.voiceEnabled) },
  f: { label: 'focus 25 min (again: stop)', down: () => (world.play.timer.current?.kind === 'focus' ? world.play.stopTimer() : world.play.startTimer('focus', 25 * 60_000)) },
  c: { label: 'catch (again: stop)', down: () => (world.play.gameRunning ? world.play.stopGame() : world.play.startGame()) },
});

// Persist the working tuning (not a preset) so reloads keep the director's place.
world.onChange(() => storage.setItem(TUNING_KEY, JSON.stringify(world.getTuning())));

startLoop((dt) => {
  world.tick(dt);
  drawNow!();
});

// ?scenario=<id> autoplays a fixture (reproducible demos); otherwise the boot
// ritual: a short pause, then the wake-up stretch.
const autoplay = world.scenarios.find((s) => s.id === params.get('scenario'));
const preview = params.get('preview');
if (preview === 'retrieval-found' || preview === 'retrieval-none' || preview === 'retrieval-slow') {
  // Reference captures of the proposed retrieval animation: ?preview=retrieval-found&at=4000
  world.dispatch({ type: 'command.wake' });
  world.seek(3000);
  world.setPaused(false);
  world.previewRetrieval(preview !== 'retrieval-none', preview === 'retrieval-slow' ? { searchMs: 5000, readMs: 4000 } : {});
  if (params.get('next')) world.previewNextResult();
  const at = Number(params.get('at'));
  if (at > 0) world.seek(at);
} else if (autoplay) {
  world.playScenario(autoplay);
  const at = Number(params.get('at'));
  if (at > 0) world.seek(Math.min(at, autoplay.durationMs));
}
else setTimeout(() => world.dispatch({ type: 'command.wake' }), 700);
if (import.meta.env.DEV) Object.assign(window, { swarm: world });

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
