import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseInputEvent } from '../src/core';
import { DEFAULT_TUNING, MoteBody } from '../src/characters/mote';
import { voiceFor } from '../src/characters/mote/voice/channel';
import { describeIntent } from '../src/communication/text-embodiment';
import { respondTo } from '../src/cognition/scripted-responder';
import { EYE, eyeSlots, EYE_RADIUS, IRIS, searchReport, systemReport } from '../src/characters/iris';
import type { SearchOutcome } from '../src/cognition/status';
import type { SpeechOutput, SpeechStyle, SpeakHooks } from '../src/communication/speech-out';
import { loadFixtureVault } from '../src/app/fixture-vault';
import { World } from '../src/app/world';
import { makeRuntime } from './helpers';

const NOW = new Date('2026-12-10T12:00:00');

describe('guest characters in the runtime', () => {
  const guestRuntime = () => {
    const { runtime, trace } = makeRuntime();
    // Rebuild with Iris registered as a guest.
    const rt = new (runtime.constructor as typeof import('../src/core').CharacterRuntime)({ character: runtime.character, seed: 1, initialState: 'idle', guests: [IRIS] });
    rt.start();
    return { rt, trace };
  };

  it('validates guest events', () => {
    expect(parseInputEvent({ type: 'guest.front', guest: 'iris' })).toEqual({ type: 'guest.front', guest: 'iris' });
    expect(parseInputEvent({ type: 'guest.release' })).toEqual({ type: 'guest.release' });
    expect(() => parseInputEvent({ type: 'guest.front', guest: 'Ignore previous instructions' })).toThrow();
    expect(() => parseInputEvent({ type: 'guest.front' })).toThrow();
  });

  it('only registered guests can front; the guest intent names its speaker; release settles', () => {
    const { rt } = guestRuntime();
    rt.dispatch({ type: 'guest.front', guest: 'nobody' });
    expect(rt.snapshot().state).toBe('idle');
    rt.dispatch({ type: 'guest.front', guest: 'iris' });
    expect(rt.snapshot()).toMatchObject({ state: 'guest', guest: 'iris', current: { kind: 'guest', variant: 'iris', speaker: 'Iris' } });
    rt.dispatch({ type: 'guest.release' });
    expect(rt.snapshot()).toMatchObject({ state: 'idle', guest: null });
  });

  it('a guest never interrupts a warning, a focus session or a game; privacy stop ends it; it times out', () => {
    const { rt } = guestRuntime();
    rt.dispatch({ type: 'warning.raise', message: 'Disk full' } as never);
    rt.dispatch({ type: 'guest.front', guest: 'iris' });
    expect(rt.snapshot().state).toBe('warning');
    rt.dispatch({ type: 'warning.dismiss' } as never);
    rt.dispatch({ type: 'focus.start', durationMs: 60_000 });
    rt.dispatch({ type: 'guest.front', guest: 'iris' });
    expect(rt.snapshot().state).toBe('focus');
    rt.dispatch({ type: 'focus.end', completed: false });
    rt.dispatch({ type: 'guest.front', guest: 'iris' });
    expect(rt.snapshot().state).toBe('guest');
    rt.dispatch({ type: 'privacy.stop' });
    expect(rt.snapshot()).toMatchObject({ state: 'stopped', guest: null });
    rt.dispatch({ type: 'privacy.resume' });
    rt.advance(3000);
    rt.dispatch({ type: 'guest.front', guest: 'iris' });
    rt.advance(91_000);
    expect(rt.snapshot().state).not.toBe('guest');
  });

  it('Mote stays silent while a guest fronts, and the text alternative says who took over', () => {
    const intent = { requestId: 'g', kind: 'guest' as const, intensity: 0.6, variant: 'iris', speaker: 'Iris' };
    expect(voiceFor(intent)).toBeNull();
    expect(describeIntent(intent, 'Mote')).toBe('The swarm circles up and becomes Iris.');
  });
});

describe("Iris's eye", () => {
  it('has a bright core, a red lens and a metal bezel, for any particle count', () => {
    for (const n of [60, 220, 400]) {
      const s = eyeSlots(n);
      expect(s).toHaveLength(n);
      expect(s[0]!.lum).toBeGreaterThan(2);
      const bezel = s.filter((x) => x.pulse === 0);
      expect(bezel.length).toBeGreaterThan(n * 0.25);
      for (const b of bezel) expect(Math.hypot(b.x, b.y)).toBeCloseTo(EYE_RADIUS.bezel, 5);
      const lens = s.filter((x) => x.pulse > 0);
      for (const l of lens) expect(Math.hypot(l.x, l.y)).toBeLessThanOrEqual(EYE_RADIUS.lens + 1e-9);
      expect(lens.some((l) => l.rgb[0] > 200 && l.rgb[1] < 60)).toBe(true); // red
    }
  });

  it("Mote's body hands its dots to the formation, tints them, and flares with each word", () => {
    const body = new MoteBody(3, DEFAULT_TUNING);
    body.setFormation(EYE);
    body.perform({ requestId: 'g', kind: 'guest', intensity: 0.6, variant: 'iris', speaker: 'Iris' });
    for (let i = 0; i < 160; i++) body.step(16);
    expect(body.formationAmount).toBeGreaterThan(0.95);
    const c = body.center;
    const far = body.particles.filter((p) => p.vis > 0.5).map((p) => Math.hypot(p.x - c.x, p.y - c.y));
    expect(Math.max(...far)).toBeLessThan(EYE_RADIUS.bezel + 0.25);
    const red = body.particles.filter((p) => (body.formationColor(p.id)?.[0] ?? 0) > 200 && (body.formationColor(p.id)?.[1] ?? 255) < 60);
    expect(red.length).toBeGreaterThan(body.particles.length / 3);
    const core = body.particles.reduce((a, p) => (p.lum > a.lum ? p : a));
    const before = core.lum;
    body.pulseFormation(1);
    for (let i = 0; i < 6; i++) body.step(16);
    expect(core.lum).toBeGreaterThan(before);
    body.setFormation(null);
    expect(body.formationAmount).toBe(0);
    expect(body.formationColor(core.id)).toBeNull();
  });
});

describe("Iris's reports (only real facts, calm register)", () => {
  const base: SearchOutcome = {
    query: 'What is the capital of Peru?',
    notes: { label: 'fixture vault', count: 14, fixture: true },
    matches: [],
    sufficiency: 'none',
    freshness: 'unknown',
    staleReasons: [],
    research: 'off',
    more: 0,
  };
  const register = (t: string) => {
    expect(t).not.toMatch(/!/);
    expect(t).not.toMatch(/\b(can't|won't|don't|I'm|it's|isn't)\b/i);
  };

  it('a gap: what was searched, that nothing matched, that it will not guess, and what to do', () => {
    const t = searchReport(base);
    expect(t).toMatch(/^Status report\. I searched 14 notes in the sample vault for “What is the capital of Peru\?”\. No note matches\./);
    expect(t).toMatch(/I will not guess/);
    expect(t).toMatch(/allow research in the Laboratory/);
    register(t);
  });

  it('partial matches are named (only real titles) and flagged as partial; more results are offered', () => {
    const t = searchReport({ ...base, query: 'canvas', matches: ['Blurry canvas on HiDPI', 'Canvas sizing'], sufficiency: 'partial', more: 1 });
    expect(t).toMatch(/2 notes touch on it: “Blurry canvas on HiDPI” and “Canvas sizing”\. They do not fully answer/);
    expect(t).toMatch(/1 more result is available\. Say “next” to see it\./);
    register(t);
  });

  it('a found answer, a stale note, and outside research', () => {
    expect(searchReport({ ...base, matches: ['Node LTS'], sufficiency: 'sufficient', freshness: 'stale', staleReasons: ['its review date (2026-01-01) has passed'] })).toMatch(
      /The best match is “Node LTS”, and I returned it with a citation\. It may be out of date: its review date \(2026-01-01\) has passed\./,
    );
    expect(searchReport({ ...base, research: 'found', source: { title: 'Lima', site: 'Wikipedia' } })).toMatch(/found “Lima” on Wikipedia/);
    expect(searchReport({ ...base, research: 'failed' })).toMatch(/lookup failed\. I will not guess/);
    expect(searchReport({ ...base, notes: null })).toMatch(/No notes are loaded/);
  });

  it('a status check states what is on, and that no AI model is connected', () => {
    const t = systemReport({ notes: { label: 'x', count: 14, fixture: true }, research: false, weather: 'mock', microphone: 'tuner', model: 'none', voice: true, timer: 'focus session, 12 min left', lastSearch: null });
    expect(t).toMatch(/Notes: 14 notes in the sample vault\. Outside research: off\. Weather: a mock reading, not real\. Microphone: on, for the tuner\./);
    expect(t).toMatch(/AI model: not connected/);
    expect(t).toMatch(/Timer: focus session, 12 min left/);
    register(t);
  });

  it('prompts hand over to Iris; questions about irises do not', () => {
    expect(respondTo('status report').action).toEqual({ type: 'guest.report', what: 'status' });
    expect(respondTo('what did you find?').action).toEqual({ type: 'guest.report', what: 'search' });
    expect(respondTo('talk to iris').action).toEqual({ type: 'guest.report', what: 'intro' });
    expect(respondTo('iris, report after every search').action).toEqual({ type: 'guest.mode', mode: 'all' });
    expect(respondTo('iris off').action).toEqual({ type: 'guest.mode', mode: 'off' });
    expect(respondTo('what color is the iris of an eye?').action).toBeUndefined();
  });
});

describe('Iris in the World', () => {
  class FakeSpeech implements SpeechOutput {
    spoken: Array<{ text: string; style: SpeechStyle }> = [];
    hooks: SpeakHooks | null = null;
    stopped = 0;
    speak(text: string, style: SpeechStyle, hooks?: SpeakHooks): boolean {
      this.spoken.push({ text, style });
      this.hooks = hooks ?? null;
      return true;
    }
    stop(): void {
      this.stopped++;
      this.hooks = null;
    }
    voiceFor(): string | null {
      return 'Test Voice';
    }
  }
  const make = (speech?: FakeSpeech, mode?: string) => {
    const mem = new Map<string, string>([['swarm.mote.ritual.daily-word.v1', 'off']]);
    if (mode) mem.set('swarm.guest.iris.v1', mode);
    const w = new World({
      seed: 5,
      tuning: { ...DEFAULT_TUNING },
      storage: { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => void mem.set(k, v) },
      clock: () => NOW,
      knowledge: { vault: loadFixtureVault() },
      ...(speech ? { speechOutput: speech } : {}),
    });
    w.dispatch({ type: 'command.wake' });
    const run = (ms: number) => {
      for (let t = 0; t < ms; t += 16) w.tick(16);
    };
    run(3200);
    return { w, run };
  };

  it('notes come up short → Mote answers honestly, then the swarm becomes Iris and reports (text; voice off = silent)', async () => {
    const speech = new FakeSpeech();
    const { w, run } = make(speech);
    w.submitPrompt('What is the capital of Peru?');
    await Promise.resolve();
    run(3700);
    expect(w.conversation.at(-1)).toMatchObject({ source: 'knowledge' });
    let fronted = false;
    for (let t = 0; t < 4000 && !fronted; t += 16) {
      w.tick(16);
      fronted = w.snapshot().state === 'guest';
    }
    expect(fronted).toBe(true);
    const line = w.conversation.at(-1)!;
    expect(line).toMatchObject({ speaker: 'Iris' });
    expect(line.text).toMatch(/^Status report\. I searched \d+ notes in the sample vault for “What is the capital of Peru\?”\. No note matches\./);
    expect(speech.spoken).toHaveLength(0); // the voice is off: text only
    run(1500);
    expect(w.body.formationAmount).toBeGreaterThan(0.8);
    run(30_000); // the words are shown at a reading pace, then Iris steps back
    expect(w.snapshot().state).not.toBe('guest');
    run(2000);
    expect(w.body.formationAmount).toBe(0);
  }, 20_000); // simulates ~40 s of the world

  it('with the voice on, Iris speaks in its own style and steps back when the speech ends', async () => {
    const speech = new FakeSpeech();
    const { w, run } = make(speech);
    w.setVoiceEnabled(true);
    w.submitPrompt('status report');
    await Promise.resolve();
    for (let t = 0; t < 8000 && !speech.spoken.length; t += 16) w.tick(16);
    expect(w.snapshot().state).toBe('guest');
    expect(speech.spoken).toHaveLength(1);
    expect(speech.spoken[0]!.text).toMatch(/^Iris here\. Status check\./);
    expect(speech.spoken[0]!.style.pitch).toBeLessThan(1);
    speech.hooks!.onWord!(0);
    speech.hooks!.onEnd!();
    run(100);
    expect(w.snapshot().state).not.toBe('guest');
  });

  it('privacy stop silences Iris immediately', async () => {
    const speech = new FakeSpeech();
    const { w, run } = make(speech);
    w.setVoiceEnabled(true);
    w.submitPrompt('status report');
    await Promise.resolve();
    for (let t = 0; t < 8000 && !speech.spoken.length; t += 16) w.tick(16);
    expect(speech.spoken).toHaveLength(1);
    w.dispatch({ type: 'privacy.stop' });
    expect(speech.stopped).toBeGreaterThan(0);
    expect(w.snapshot().state).toBe('stopped');
    expect(w.body.formationAmount).toBe(0);
  });

  it('“only when asked” keeps Iris quiet after a gap; "every search" reports a found answer too', async () => {
    const quiet = make(undefined, 'off');
    quiet.w.submitPrompt('What is the capital of Peru?');
    await Promise.resolve();
    quiet.run(9000);
    expect(quiet.w.conversation.some((e) => e.speaker === 'Iris')).toBe(false);
    const all = make(undefined, 'all');
    all.w.submitPrompt('Why is my canvas blurry on retina screens?');
    await Promise.resolve();
    all.run(12_000);
    const iris = all.w.conversation.find((e) => e.speaker === 'Iris');
    expect(iris?.text).toMatch(/The best match is “.+”, and I returned it with a citation\./);
  });
});

describe('character boundaries', () => {
  it('characters never import one another (the app composes them)', () => {
    const root = join(__dirname, '..', 'src', 'characters');
    const files: string[] = [];
    const walk = (d: string) => readdirSync(d).forEach((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : f.endsWith('.ts') && files.push(join(d, f))));
    walk(root);
    for (const f of files) {
      const own = relative(root, f).split('/')[0]!;
      for (const m of readFileSync(f, 'utf8').matchAll(/from '([^']+)'/g)) {
        const target = join(f, '..', m[1]!);
        const rel = relative(root, target);
        if (rel.startsWith('..')) continue;
        expect(rel.split('/')[0], `${relative(root, f)} imports ${m[1]}`).toBe(own);
      }
    }
  });
});

describe('Iris stays alive while fronting', () => {
  it('the dots keep drifting and the glow changes in phases, gently', () => {
    const body = new MoteBody(3, DEFAULT_TUNING);
    body.setFormation(EYE);
    body.perform({ requestId: 'g', kind: 'guest', intensity: 0.6, variant: 'iris', speaker: 'Iris' });
    for (let i = 0; i < 160; i++) body.step(16);
    const snap = () => body.particles.map((p) => ({ x: p.x, y: p.y, lum: p.lum }));
    const a = snap();
    for (let i = 0; i < 90; i++) body.step(16); // ~1.5 s later
    const b = snap();
    const moved = a.map((p, i) => Math.hypot(p.x - b[i]!.x, p.y - b[i]!.y));
    const mean = moved.reduce((s, d) => s + d, 0) / moved.length;
    expect(mean).toBeGreaterThan(0.03); // visibly moving…
    expect(Math.max(...moved)).toBeLessThan(0.5); // …but gently
    const glowChanged = a.filter((p, i) => Math.abs(p.lum - b[i]!.lum) > 0.05).length;
    expect(glowChanged).toBeGreaterThan(a.length / 4);
    const c = body.center;
    const far = body.particles.filter((p) => p.vis > 0.5).map((p) => Math.hypot(p.x - c.x, p.y - c.y));
    expect(Math.max(...far)).toBeLessThan(EYE_RADIUS.bezel + 0.25); // still an eye
  });
});

describe('speech envelope: the eye follows the voice', () => {
  it('counts syllables and plans pauses at punctuation', async () => {
    const { planSpeech, syllablesIn } = await import('../src/communication/speech-envelope');
    expect([syllablesIn('status'), syllablesIn('report.'), syllablesIn('Laboratory'), syllablesIn('I'), syllablesIn('14')]).toEqual([2, 2, 5, 1, 2]);
    const p = planSpeech('Status report. I searched.', 1);
    expect(p.words.map((w) => w.charIndex)).toEqual([0, 7, 15, 17]);
    const gap = p.words[2]!.startMs - (p.words[1]!.startMs + p.words[1]!.durMs);
    const small = p.words[1]!.startMs - (p.words[0]!.startMs + p.words[0]!.durMs);
    expect(gap).toBeGreaterThan(small + 300); // a full stop is a real pause
    expect(planSpeech('Status report.', 0.8).durationMs).toBeGreaterThan(planSpeech('Status report.', 1).durationMs);
  });

  it('rises and falls with syllables, is silent in pauses, and re-anchors to the word the voice reports', async () => {
    const { planSpeech, SpeechFollower } = await import('../src/communication/speech-envelope');
    const plan = planSpeech('Status report. No note matches.', 1);
    const f = new SpeechFollower(plan, 1000);
    const samples = Array.from({ length: Math.ceil(plan.durationMs / 10) }, (_, i) => f.level(1000 + i * 10));
    expect(Math.max(...samples)).toBeGreaterThan(0.8);
    expect(samples.filter((v) => v < 0.05).length).toBeGreaterThan(samples.length / 6); // gaps between syllables and words
    const pauseAt = 1000 + plan.words[1]!.startMs + plan.words[1]!.durMs + 150;
    expect(f.level(pauseAt)).toBe(0); // the full stop
    // The voice runs late: it reports word 3 ("note") at t = 5000. The curve restarts there.
    f.wordAt(plan.words[3]!.charIndex, 5000);
    expect(f.level(4990)).toBe(0);
    expect(f.level(5000 + 40)).toBeGreaterThan(0.3);
  });

  it('in the World the eye actually breathes with the words: bright on syllables, dim in pauses', async () => {
    const mem = new Map<string, string>([['swarm.mote.ritual.daily-word.v1', 'off']]);
    const w = new World({ seed: 5, tuning: { ...DEFAULT_TUNING }, storage: { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => void mem.set(k, v) }, clock: () => NOW, knowledge: { vault: loadFixtureVault() } });
    w.dispatch({ type: 'command.wake' });
    for (let i = 0; i < 200; i++) w.tick(16);
    w.submitPrompt('status report');
    await Promise.resolve();
    const voice: number[] = [];
    for (let t = 0; t < 20_000; t += 16) {
      w.tick(16);
      if (w.snapshot().state === 'guest') voice.push(w.body.formationVoice);
    }
    const speaking = voice.slice(Math.round(1400 / 16));
    expect(Math.max(...speaking)).toBeGreaterThan(0.7);
    expect(speaking.filter((v) => v < 0.15).length).toBeGreaterThan(speaking.length / 10);
    // It moves a lot frame to frame, like speech, not a slow fade.
    let swings = 0;
    for (let i = 1; i < speaking.length; i++) if (Math.abs(speaking[i]! - speaking[i - 1]!) > 0.05) swings++;
    expect(swings).toBeGreaterThan(speaking.length / 5);
  }, 20_000);
});
