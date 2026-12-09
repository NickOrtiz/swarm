import './styles.css';
import { World } from './app/world';
import { DEFAULT_TUNING, renderMote, sanitizeTuning } from './characters/mote';
import { mountHabitat } from './habitat/habitat';
import { CanvasSurface } from './hosts/browser/canvas';
import { bindPointer, bindShortcuts } from './hosts/browser/input';
import { listAudioInputs, MicrophoneSource } from './hosts/browser/microphone';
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

const world = new World({ seed, tuning, storage, openMicrophone: (deviceId) => MicrophoneSource.open(deviceId) });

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
    label: 'attention (hold)',
    down: () => world.dispatch({ type: 'attention.request' }),
    up: () => world.dispatch({ type: 'attention.release' }),
  },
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
if (autoplay) {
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
