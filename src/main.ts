import '@fontsource/space-grotesk/400.css';
import '@fontsource/space-grotesk/500.css';
import '@fontsource/space-grotesk/600.css';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/500.css';
import './styles.css';
import { World } from './app/world';
import { DEFAULT_TUNING, renderMote, sanitizeTuning } from './characters/mote';
import { mountHabitat } from './habitat/habitat';
import { CanvasSurface } from './hosts/browser/canvas';
import { bindPointer, bindShortcuts } from './hosts/browser/input';
import { listAudioInputs, MicrophoneSource } from './hosts/browser/microphone';
import { installOnDeviceSpeech, onDeviceSpeech, onDeviceSpeechStatus } from './hosts/browser/speech';
import { openMeteo } from './hosts/browser/open-meteo';
import { WeatherController } from './app/weather';
import { loadFixtureVault } from './app/fixture-vault';
import { startLoop } from './hosts/browser/loop';
import { mountLaboratory } from './laboratory/lab';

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

const world = new World({
  seed,
  tuning,
  storage,
  openMicrophone: (deviceId) => MicrophoneSource.open(deviceId),
  openSpeech: onDeviceSpeech(),
  // M5: questions search a synthetic, read-only fixture vault (labeled). Your real vault comes in M6.
  knowledge: { vault: loadFixtureVault() },
});
// Local weather: off until the owner opts in (browser location, or a typed city).
const weather = new WeatherController(openMeteo, storage, {
  onReading: (r) => world.setLiveWeather(r?.condition ?? null),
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

const habitat = mountHabitat(habitatEl, {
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
        label: a.label,
        mock: a.mock,
        level: a.features?.level ?? 0,
        active: a.features?.active ?? false,
        error: a.error,
        available: a.microphoneAvailable && Boolean(navigator.mediaDevices?.getUserMedia),
      };
    },
    startMicrophone: (id) => world.startMicrophone(id),
    stop: () => world.stopAudio(),
    listInputs: listAudioInputs,
  },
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
    knowledgeLabel: () => (world.vault ? `${world.vault.fixture ? 'fixture vault' : world.vault.label} (${world.vault.index.size})` : null),
    clear: () => world.clearConversation(),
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
});
mountLaboratory(labEl, world);
setLab(labOpen);

const surface = new CanvasSurface(habitat.canvas, (w, h) => world.setViewport(w, h));
bindPointer(habitat.stage, (e) => world.dispatch(e));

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
});

// Persist the working tuning (not a preset) so reloads keep the director's place.
world.onChange(() => storage.setItem(TUNING_KEY, JSON.stringify(world.getTuning())));

startLoop((dt) => {
  world.tick(dt);
  renderMote(surface.ctx, world.body, surface.width, surface.height);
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
