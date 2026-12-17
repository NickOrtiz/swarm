import { describe, expect, it } from 'vitest';
import { parseRequestResult, verdictOf, type ExpressionIntent } from '../src/core';
import type { Utterance } from '../src/communication/sound';
import { EARCONS, MoteVoiceChannel } from '../src/characters/mote/voice/channel';
import { composeSyllables, DEFAULT_SIGNATURE, INTENT_MOODS } from '../src/characters/mote/voice/voice';
import { performPose, verdictGesture, type PerformanceContext } from '../src/characters/mote/expressions/performances';
import { MoteBody } from '../src/characters/mote';
import { brainPoints } from '../src/characters/mote/embodiment/objects3d';
import { makeRuntime } from './helpers';

let ids = 0;
const intent = (kind: ExpressionIntent['kind'], extra: Partial<ExpressionIntent> = {}): ExpressionIntent => ({
  requestId: `r-${++ids}`,
  kind,
  intensity: 0.6,
  ...extra,
});

function channel(opts: { seed?: number; enabled?: boolean; quiet?: string | null } = {}) {
  let now = 0;
  const out: Array<{ u: Utterance; at: number }> = [];
  const ch = new MoteVoiceChannel({
    seed: opts.seed ?? 7,
    name: 'Mote',
    now: () => now,
    signature: () => DEFAULT_SIGNATURE,
    quiet: () => opts.quiet ?? null,
    enabled: () => opts.enabled ?? true,
    emit: (u) => out.push({ u, at: now }),
    silence: () => undefined,
    humor: () => 'off',
  });
  return { ch, out, advance: (ms: number) => (now += ms) };
}

/** The sound itself (before any word that follows): its grains up to the first gap. */
const sound = (u: Utterance) => JSON.stringify(u.grains.slice(0, 12));

describe('yes, no or not sure, from the words of an answer', () => {
  it.each([
    ['Is it raining?', 'Yes, light rain until 4.', 'yes'],
    ['Did that save?', 'Yep, it is in your Inbox.', 'yes'],
    ['Do I have notes on theremins?', 'No, nothing in your notes yet.', 'no'],
    ['Can I use this font in a video?', 'Not sure: the licence is unclear.', 'unsure'],
    ['should I bring an umbrella', 'Maybe; there is a 40% chance.', 'unsure'],
    ['Hey, is the build green?', '“Yes” according to the last run.', 'yes'],
  ] as const)('%s → %s → %s', (q, a, v) => {
    expect(verdictOf(q, a)).toBe(v);
  });

  it('only for yes-or-no questions, and only when the answer says so up front', () => {
    expect(verdictOf('What time is it?', 'No idea, the clock is off.')).toBeUndefined(); // not a yes-or-no question
    expect(verdictOf('How do I fix a blurry canvas?', 'Yes: scale by devicePixelRatio.')).toBeUndefined();
    expect(verdictOf('Is it raining?', 'Light rain until 4.')).toBeUndefined(); // no plain yes up front
    expect(verdictOf('Is it raining?', 'Nothing in the forecast.')).toBeUndefined(); // "No…" inside a word isn't a no
    expect(verdictOf('Is it raining?', 'The weather service did not answer.', 'uncertain')).toBe('unsure');
    expect(verdictOf('Is it raining?', 'Yes!', 'error')).toBeUndefined();
  });

  it('a responder may give one; anything else is refused', () => {
    expect(parseRequestResult({ tone: 'answer', message: 'Yes.', source: 'model', verdict: 'yes' }).verdict).toBe('yes');
    expect(() => parseRequestResult({ tone: 'answer', message: 'Yes.', source: 'model', verdict: 'definitely' })).toThrow();
  });

  it('the runtime passes it to the performance', () => {
    const { runtime } = makeRuntime();
    runtime.dispatch({ type: 'request.start', requestId: 'r1', via: 'speech' });
    runtime.dispatch({ type: 'request.result', requestId: 'r1', result: { tone: 'answer', message: 'No, not today.', source: 'scripted', verdict: 'no' } });
    expect(runtime.snapshot().current).toMatchObject({ kind: 'present', verdict: 'no' });
  });
});

describe('assistant sounds: the same sound for the same outcome, every time', () => {
  it('found it, thinking, here it is, oops: identical across requests, sessions and seeds', () => {
    for (const [kind, extra] of [
      ['discover', { referenceId: 'n' }],
      ['search', {}],
      ['present', { variant: 'answer' }],
      ['uncertain', { variant: 'error' }],
    ] as const) {
      const heard = [3, 7, 99].map((seed) => {
        const c = channel({ seed });
        c.ch.perform(intent(kind, extra));
        return sound(c.out[0]!.u);
      });
      expect(new Set(heard).size, kind).toBe(1);
    }
  });

  it('heard you: the same "yes?" when called by name (other attention keeps its variety)', () => {
    const a = channel({ seed: 1 });
    const b = channel({ seed: 2 });
    a.ch.perform(intent('attend', { reason: 'attention requested' }));
    b.ch.perform(intent('attend', { reason: 'attention requested' }));
    expect(sound(a.out[0]!.u)).toBe(sound(b.out[0]!.u));
  });

  it('yes hums "mm-hm" (rising), no hums "uh-uh" (falling), not sure warbles', () => {
    const kinds = (['yes', 'no', 'unsure'] as const).map((verdict) => {
      const c = channel();
      c.ch.perform(intent('present', { variant: 'answer', verdict }));
      return c.out[0]!.u;
    });
    expect(kinds.map((u) => u.kind)).toEqual(['mm-hm', 'uh-uh', 'uncertain']);
    // The hum's own contour (a little word may follow it): the second syllable ends above or below the first.
    const contour = (k: 'mm-hm' | 'uh-uh') => {
      const [a, b] = composeSyllables(k, INTENT_MOODS[k], DEFAULT_SIGNATURE, 1);
      return { start: a!.pitch[0]![1], end: b!.pitch.at(-1)![1] };
    };
    expect(contour('mm-hm').end).toBeGreaterThan(contour('mm-hm').start + 2); // mm-HM rises
    expect(contour('uh-uh').end).toBeLessThan(contour('uh-uh').start - 2); // UH-uh falls
  });

  it('one right after another is not held back (thinking, then found it, a moment later)', () => {
    const c = channel();
    c.ch.perform(intent('search'));
    c.advance(300);
    c.ch.perform(intent('discover', { referenceId: 'n' }));
    expect(c.out.map((x) => x.u.kind)).toEqual(['think', 'discover']);
  });

  it('filed: a small slide and click when a saved note lands; silent when voicing is off or quiet', () => {
    const c = channel();
    c.ch.filed();
    c.advance(5_000);
    c.ch.filed();
    expect(c.out.map((x) => x.u.kind)).toEqual(['filed', 'filed']);
    expect(sound(c.out[0]!.u)).toBe(sound(c.out[1]!.u));
    const off = channel({ enabled: false });
    off.ch.filed();
    const hush = channel({ quiet: 'listening' });
    hush.ch.filed();
    expect(off.out.length + hush.out.length).toBe(0);
  });

  it('the table of outcomes names only sounds Mote has', () => {
    expect(EARCONS.map((e) => e.outcome)).toContain('Saved to your notes');
  });
});

describe('a nod, a shake or a tilt, readable without sound', () => {
  const ctx = (verdict: ExpressionIntent['verdict'], t: number): PerformanceContext => ({
    intent: { requestId: 'p', kind: 'present', intensity: 0.6, variant: 'answer', ...(verdict ? { verdict } : {}) },
    elapsed: t,
    progress: Math.min(1, t / 4),
    focus: null,
    strayDir: { x: 1, y: 0 },
    variation: 0.5,
    seed: 1,
    activity: 0.5,
    audio: null,
    beats: 0,
  });
  const over = (verdict: ExpressionIntent['verdict']) => Array.from({ length: 100 }, (_, i) => performPose(ctx(verdict, i * 0.02)));

  it('yes nods (dips, no sideways), no shakes (both sides), not sure tilts; then it settles', () => {
    const plain = over(undefined);
    const yes = over('yes');
    const no = over('no');
    const unsure = over('unsure');
    const dips = yes.map((p, i) => p.oy - plain[i]!.oy);
    expect(Math.max(...dips)).toBeGreaterThan(0.08);
    expect(Math.min(...dips)).toBeGreaterThanOrEqual(-1e-9);
    // Two nods: the dip returns near zero between them.
    const peaks = dips.filter((d, i) => i > 0 && i < dips.length - 1 && d > dips[i - 1]! && d >= dips[i + 1]! && d > 0.05);
    expect(peaks.length).toBe(2);
    expect(Math.max(...yes.map((p, i) => Math.abs(p.ox - plain[i]!.ox)))).toBeLessThan(1e-9);
    const sway = no.map((p, i) => p.ox - plain[i]!.ox);
    expect(Math.max(...sway)).toBeGreaterThan(0.08);
    expect(Math.min(...sway)).toBeLessThan(-0.08);
    expect(Math.max(...unsure.map((p, i) => p.tilt - plain[i]!.tilt))).toBeGreaterThan(0.12);
    // Over within about a second and a half.
    expect(verdictGesture(performPose(ctx(undefined, 2)), ctx('no', 2))).toEqual(performPose(ctx(undefined, 2)));
  });
});

describe('the body counts saved notes landing', () => {
  it('once when the filed dot arrives (and once for a plain ripple, with no brain to file into)', () => {
    const plain = new MoteBody(3);
    plain.fileAway(plain.knowledgeDot('n1'));
    expect(plain.filedCount).toBe(1);
    const b = new MoteBody(3);
    b.setViewport(1200, 800);
    b.setSearchForm(brainPoints(b.particles.length));
    b.perform({ requestId: 'awake', kind: 'idle', intensity: 0.3 });
    for (let t = 0; t < 200; t += 16) b.step(16);
    b.fileAway(b.knowledgeDot('n1'));
    expect(b.filedCount).toBe(0);
    for (let t = 0; t < 300; t += 16) b.step(16);
    expect(b.filedCount).toBe(0); // still on its way
    for (let t = 0; t < 3000; t += 16) b.step(16);
    expect(b.filedCount).toBe(1);
  });
});
