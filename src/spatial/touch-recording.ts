import { HAND_GESTURES, HAND_TOUCH, HandTouch, type HandTouchEvent, type TouchReadout } from './touch';
import type { SpatialPose } from './companion';
import type { HandPoint, PersonPose, Pt } from './types';

/**
 * Touch recordings (docs/SPATIAL.md, Touch → readout and recorder): the exact numbers the touch
 * detector received on the Stage, frame by frame, in labelled takes ("pet", "resting hand"…),
 * so touch can be tuned to real hands and replayed deterministically in tests.
 *
 * Numbers only: body and hand points in frame coordinates and where the character was. Never
 * images or video. A recording is made only when the owner presses Record and saved only when
 * they press Save (a file download); nothing is kept or sent otherwise (camera rule, AGENTS.md).
 */
export const TOUCH_LABELS = ['pet', 'rest', 'wave', 'pass', 'poke', 'grab', 'throw', 'other'] as const;
export type TouchLabel = (typeof TOUCH_LABELS)[number];

/** What each label means for the person recording (shown on the Stage). */
export const TOUCH_LABEL_HINTS: Record<TouchLabel, string> = {
  pet: 'pet Mote the way that feels natural (should pet)',
  rest: 'rest your hand on or near Mote (should not pet)',
  wave: 'wave near Mote (should not pet)',
  pass: 'move your hand across Mote once (should not pet)',
  poke: 'poke Mote (should poke)',
  grab: 'grab and hold Mote, then let go (should hold)',
  throw: 'grab Mote and throw it (should throw)',
  other: 'anything else (no expectation)',
};

export interface TouchFrame {
  t: number;
  char: SpatialPose;
  person: PersonPose | null;
  /** What the detector reported at the time (for comparing with a replay). */
  events: HandTouchEvent['kind'][];
}

export interface TouchTake {
  label: TouchLabel;
  /** Frame width / height. */
  aspect: number;
  frames: TouchFrame[];
}

export interface TouchRecording {
  format: 'swarm.touch-recording';
  version: 1;
  /** The day it was recorded (no time of day). */
  date: string;
  /** The detector's settings when recorded, for reference when tuning. */
  settings: { touch: typeof HAND_TOUCH; gestures: typeof HAND_GESTURES };
  takes: TouchTake[];
}

/** Full precision: rounding even to 1e-4 shifted when a pet started on replay, and a replay must match what happened live. */
const keep = (v: number) => v;
const pt = (p: Pt): Pt => ({ x: keep(p.x), y: keep(p.y) });

/** A frame as recorded: only the fields touch uses, at full precision. */
export function recordFrame(t: number, char: SpatialPose, person: PersonPose | null, events: readonly HandTouchEvent[]): TouchFrame {
  return {
    t: keep(t),
    char: { ...char, x: keep(char.x), y: keep(char.y), size: keep(char.size), behind: keep(char.behind) },
    person: person && {
      nose: pt(person.nose),
      shoulderL: pt(person.shoulderL),
      shoulderR: pt(person.shoulderR),
      confidence: keep(person.confidence),
      hands: (person.hands ?? []).map((h) => ({
        id: h.id,
        tip: pt(h.tip),
        palm: pt(h.palm),
        wrist: pt(h.wrist),
        confidence: keep(h.confidence),
        ...(h.openness === undefined ? {} : { openness: keep(h.openness) }),
        ...(h.facing ? { facing: { ...h.facing } } : {}),
      })),
    },
    events: events.map((e) => e.kind),
  };
}

export function newRecording(takes: TouchTake[], date = new Date().toISOString().slice(0, 10)): TouchRecording {
  return { format: 'swarm.touch-recording', version: 1, date, settings: { touch: HAND_TOUCH, gestures: HAND_GESTURES }, takes };
}

export interface ReplayResult {
  events: Array<HandTouchEvent & { t: number }>;
  readouts: TouchReadout[];
}

/** Feed a take through a fresh detector (deterministic). */
export function replayTake(take: TouchTake, touch = new HandTouch(take.aspect)): ReplayResult {
  const events: ReplayResult['events'] = [];
  const readouts: TouchReadout[] = [];
  for (const f of take.frames) {
    for (const e of touch.update(f.t, f.char, f.person)) events.push({ ...e, t: f.t });
    readouts.push(touch.readout);
  }
  return { events, readouts };
}

/** What a take's label expects, checked against a replay. Null when the label has no expectation. */
export function meetsLabel(label: TouchLabel, events: readonly HandTouchEvent[]): boolean | null {
  const pet = events.some((e) => e.kind === 'start' && e.touch === 'pet');
  const hold = events.some((e) => e.kind === 'start' && e.touch === 'hold');
  const thrown = events.some((e) => e.kind === 'end' && e.touch === 'hold' && !!e.fling);
  const poke = events.some((e) => e.kind === 'poke');
  switch (label) {
    case 'pet':
      return pet;
    case 'rest':
    case 'wave':
    case 'pass':
      return !pet;
    case 'poke':
      return poke;
    case 'grab':
      return hold;
    case 'throw':
      return thrown;
    default:
      return null;
  }
}

/** Summary numbers for tuning: while a hand was near, how often each pet condition held. */
export function summarize(readouts: readonly TouchReadout[]) {
  const near = readouts.filter((r) => r.hand);
  const on = near.filter((r) => r.hand!.distance < HAND_TOUCH.onBody);
  const speeds = on.map((r) => r.hand!.speed).sort((a, b) => a - b);
  const pct = (p: number) => (speeds.length ? speeds[Math.min(speeds.length - 1, Math.floor(p * speeds.length))]! : 0);
  return {
    frames: readouts.length,
    handFrames: near.length,
    onBody: near.length ? on.length / near.length : 0,
    moving: on.length ? on.filter((r) => r.hand!.span >= HAND_TOUCH.strokeSpan).length / on.length : 0,
    inBand: on.length ? on.filter((r) => r.hand!.speed >= (HAND_GESTURES.petMin ?? 0) && r.hand!.speed <= (HAND_GESTURES.petMax ?? Infinity)).length / on.length : 0,
    speedMedian: pct(0.5),
    speedP90: pct(0.9),
    longestStrokeMs: Math.max(0, ...readouts.map((r) => r.hand?.strokingMs ?? 0)),
  };
}

// ── validation: a recording file is outside input ──

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isPt = (v: unknown): v is Pt => !!v && typeof v === 'object' && num((v as Pt).x) && num((v as Pt).y);

function parseHand(v: unknown): HandPoint | null {
  const h = v as HandPoint;
  if (!h || typeof h !== 'object' || !num(h.id) || !isPt(h.tip) || !isPt(h.palm) || !isPt(h.wrist) || !num(h.confidence)) return null;
  return { id: h.id, tip: pt(h.tip), palm: pt(h.palm), wrist: pt(h.wrist), confidence: h.confidence, ...(num(h.openness) ? { openness: h.openness } : {}), ...(num(h.facing?.up) && num(h.facing.lean) && num(h.facing.flat) ? { facing: { up: h.facing.up, lean: h.facing.lean, flat: h.facing.flat } } : {}) };
}

function parsePerson(v: unknown): PersonPose | null | undefined {
  if (v === null) return null;
  const p = v as PersonPose;
  if (!p || typeof p !== 'object' || !isPt(p.nose) || !isPt(p.shoulderL) || !isPt(p.shoulderR) || !num(p.confidence) || !Array.isArray(p.hands)) return undefined;
  const hands = p.hands.map(parseHand);
  if (hands.some((h) => h === null)) return undefined;
  return { nose: p.nose, shoulderL: p.shoulderL, shoulderR: p.shoulderR, confidence: p.confidence, hands: hands as HandPoint[] };
}

const TRACKING = new Set(['ok', 'holding', 'lost']);

function parseChar(v: unknown): SpatialPose | null {
  const c = v as SpatialPose;
  if (!c || typeof c !== 'object' || !num(c.x) || !num(c.y) || !num(c.size) || !num(c.behind) || typeof c.crossing !== 'boolean' || !TRACKING.has(c.tracking as string)) return null;
  return c;
}

/** Validate a recording read from a file. Throws with a short reason if it isn't one. */
export function parseTouchRecording(json: unknown): TouchRecording {
  const r = json as TouchRecording;
  if (!r || typeof r !== 'object' || r.format !== 'swarm.touch-recording' || r.version !== 1 || !Array.isArray(r.takes)) throw new Error('not a touch recording (v1)');
  const takes = r.takes.map((take, i) => {
    if (!take || !TOUCH_LABELS.includes(take.label) || !num(take.aspect) || !Array.isArray(take.frames)) throw new Error(`take ${i}: bad label, aspect or frames`);
    const frames = take.frames.map((f, j) => {
      const char = parseChar(f?.char);
      const person = parsePerson(f?.person);
      if (!f || !num(f.t) || !char || person === undefined) throw new Error(`take ${i}, frame ${j}: bad frame`);
      return { t: f.t, char, person, events: Array.isArray(f.events) ? f.events.filter((e): e is HandTouchEvent['kind'] => typeof e === 'string') : [] };
    });
    return { label: take.label, aspect: take.aspect, frames };
  });
  return { format: r.format, version: 1, date: typeof r.date === 'string' ? r.date.slice(0, 10) : '', settings: r.settings, takes };
}
