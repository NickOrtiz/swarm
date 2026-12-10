import { describe, expect, it } from 'vitest';
import type { ExpressionIntent } from '../src/core';
import type { Utterance } from '../src/communication/sound';
import { DEFAULT_TUNING, MoteBody } from '../src/characters/mote';
import { MoteVoiceChannel, voiceFor, type VoiceDecision } from '../src/characters/mote/voice/channel';
import { sampleTrack, voiceTrack } from '../src/characters/mote/voice/motion';
import { composeVoice, DEFAULT_SIGNATURE, INTENT_MOODS } from '../src/characters/mote/voice/voice';
import { World } from '../src/app/world';
import { SyntheticMusicSource } from '../src/perception/synthetic-audio';
import type { AudioSource } from '../src/perception/audio';

let rid = 0;
const intent = (kind: ExpressionIntent['kind'], extra: Partial<ExpressionIntent> = {}): ExpressionIntent => ({
  requestId: `t-${++rid}`,
  kind,
  intensity: 0.7,
  ...extra,
});

function channel(opts: { enabled?: boolean; quiet?: string | null } = {}) {
  let now = 0;
  const emitted: Utterance[] = [];
  const decisions: VoiceDecision[] = [];
  let silenced = 0;
  const ch = new MoteVoiceChannel({
    seed: 1,
    name: 'Mote',
    now: () => now,
    signature: () => DEFAULT_SIGNATURE,
    quiet: () => opts.quiet ?? null,
    enabled: () => opts.enabled ?? true,
    emit: (u) => emitted.push(u),
    silence: () => silenced++,
  });
  ch.onDecision((d) => decisions.push(d));
  return { ch, emitted, decisions, advance: (ms: number) => (now += ms), silenced: () => silenced };
}

describe('voice channel: which moments get a sound', () => {
  it('stays silent when the voice is off (the default)', () => {
    const c = channel({ enabled: false });
    c.ch.perform(intent('celebrate'));
    expect(c.emitted).toEqual([]);
  });

  it('voices responses and never idle, music or listening', () => {
    expect(voiceFor(intent('celebrate'))?.kind).toBe('celebrate');
    expect(voiceFor(intent('present', { variant: 'greeting' }))?.kind).toBe('attend');
    expect(voiceFor(intent('present', { variant: 'joke' }))?.kind).toBe('play');
    expect(voiceFor(intent('discover', { referenceId: 'n1' }))?.kind).toBe('discover');
    expect(voiceFor(intent('discover', { variant: 'none' }))?.kind).toBe('uncertain');
    expect(voiceFor(intent('uncertain', { variant: 'error' }))?.mood.valence).toBeLessThan(INTENT_MOODS.uncertain.valence);
    expect(voiceFor(intent('rest', { variant: 'sleep' }))?.kind).toBe('rest');
    for (const k of ['idle', 'music', 'listen'] as const) expect(voiceFor(intent(k))).toBeNull();
    expect(voiceFor(intent('rest', { variant: 'privacy' }))).toBeNull();
  });

  it('respects cooldowns, a minimum gap and a per-minute budget', () => {
    const c = channel();
    c.ch.perform(intent('notice'));
    c.advance(2000);
    c.ch.perform(intent('notice'));
    expect(c.emitted).toHaveLength(1);
    expect(c.decisions.at(-1)).toMatchObject({ voiced: false, reason: 'cooldown (notice)' });
    c.ch.perform(intent('attend'));
    c.advance(300);
    c.ch.perform(intent('celebrate'));
    expect(c.decisions.at(-1)).toMatchObject({ voiced: false, reason: 'too soon after the last sound' });
    // Budget: 10 ordinary sounds a minute, however they're spaced.
    const b = channel();
    for (let i = 0; i < 14; i++) {
      b.ch.perform(intent('celebrate'));
      b.advance(3000);
    }
    expect(b.emitted).toHaveLength(10);
  });

  it('warnings always sound (no gap or budget), but never through forced quiet', () => {
    const c = channel();
    c.ch.perform(intent('celebrate'));
    c.ch.perform(intent('warn'));
    expect(c.emitted.map((u) => u.kind)).toEqual(['celebrate', 'warn']);
    const q = channel({ quiet: 'the microphone is on' });
    q.ch.perform(intent('warn'));
    expect(q.emitted).toEqual([]);
    expect(q.decisions[0]).toMatchObject({ voiced: false, reason: 'the microphone is on' });
  });

  it('privacy stop and listening cut sound immediately, even when the voice is off', () => {
    const c = channel({ enabled: false });
    c.ch.perform(intent('rest', { variant: 'privacy' }));
    c.ch.perform(intent('listen'));
    expect(c.silenced()).toBe(2);
  });

  it('is deterministic per request', () => {
    const a = channel();
    const b = channel();
    const i = intent('celebrate');
    a.ch.perform(i);
    b.ch.perform(i);
    expect(a.emitted[0]).toEqual(b.emitted[0]);
  });
});

describe('the body moves with the sound', () => {
  const u = composeVoice('celebrate', INTENT_MOODS.celebrate, DEFAULT_SIGNATURE, 3);

  it('tracks loudness, pitch and attacks from the grains themselves', () => {
    const t = voiceTrack(u);
    expect(t.onsets.length).toBeGreaterThanOrEqual(3);
    expect(Math.max(...t.frames.map((f) => f.level))).toBeGreaterThan(0.7);
    expect(sampleTrack(t, -10).level).toBe(0);
    expect(sampleTrack(t, t.durationMs + 100).level).toBe(0);
    // A rising question: pitch later in the phrase is higher than at its start.
    const q = voiceTrack(composeVoice('notice', INTENT_MOODS.notice, DEFAULT_SIGNATURE, 1));
    const voiced = q.frames.filter((f) => f.level > 0.3);
    expect(voiced.at(-1)!.pitch).toBeGreaterThan(voiced[0]!.pitch);
  });

  const spread = (b: MoteBody) => {
    const ps = b.particles;
    const cx = ps.reduce((s, p) => s + p.x, 0) / ps.length;
    const cy = ps.reduce((s, p) => s + p.y, 0) / ps.length;
    return ps.reduce((s, p) => s + Math.hypot(p.x - cx, p.y - cy), 0) / ps.length;
  };
  const settled = (reducedMotion = false) => {
    const b = new MoteBody(1, { ...DEFAULT_TUNING, reducedMotion });
    b.perform(intent('idle', { intensity: 0.3 }));
    for (let i = 0; i < 120; i++) b.step(16);
    return b;
  };
  const peakSpread = (b: MoteBody, voiced: boolean) => {
    if (voiced) b.vocalize(u);
    let peak = 0;
    for (let i = 0; i < 40; i++) {
      b.step(16);
      peak = Math.max(peak, spread(b));
    }
    return peak;
  };

  it('puffs out while vocalizing, deterministically, and settles after', () => {
    const quiet = peakSpread(settled(), false);
    const loud = peakSpread(settled(), true);
    expect(loud).toBeGreaterThan(quiet * 1.05);
    expect(peakSpread(settled(), true)).toBe(loud);
    const b = settled();
    b.vocalize(u);
    for (let i = 0; i < 150; i++) b.step(16);
    expect(b.vocalFrame.level).toBe(0);
  });

  it('reduced motion keeps the movement small', () => {
    const base = peakSpread(settled(true), false);
    const reduced = peakSpread(settled(true), true) - base;
    const full = peakSpread(settled(), true) - peakSpread(settled(), false);
    expect(reduced).toBeLessThan(full * 0.5);
  });
});

describe('World: voice in responses', () => {
  function makeWorld(micOn = false) {
    const mem = new Map<string, string>();
    const played: Utterance[] = [];
    let stops = 0;
    const world = new World({
      seed: 1,
      tuning: DEFAULT_TUNING,
      storage: { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => void mem.set(k, v) },
      voiceOutput: { play: (u) => (played.push(u), true), stop: () => void stops++ },
      openMicrophone: async () => fakeMic(),
    });
    world.runtime.dispatch({ type: 'command.wake' });
    for (let i = 0; i < 250; i++) world.tick(16);
    return { world, played, stops: () => stops, micOn };
  }

  it('is off by default: delight makes no sound and no vocal motion', () => {
    const { world, played } = makeWorld();
    world.dispatch({ type: 'command.delight' });
    for (let i = 0; i < 10; i++) world.tick(16);
    expect(played).toEqual([]);
    expect(world.body.vocalFrame.level).toBe(0);
  });

  it('when on, a response sounds and the body moves with it', () => {
    const { world, played } = makeWorld();
    world.setVoiceEnabled(true);
    world.dispatch({ type: 'command.delight' });
    for (let i = 0; i < 12; i++) world.tick(16);
    expect(played).toHaveLength(1);
    expect(['celebrate', 'wow']).toContain(played[0]!.kind);
    expect(world.body.vocalFrame.level).toBeGreaterThan(0);
  });

  it('privacy stop silences sound and motion at once', () => {
    const { world, stops } = makeWorld();
    world.setVoiceEnabled(true);
    world.dispatch({ type: 'command.delight' });
    for (let i = 0; i < 12; i++) world.tick(16);
    const before = stops();
    world.dispatch({ type: 'privacy.stop' });
    expect(stops()).toBeGreaterThan(before);
    expect(world.body.vocalFrame.level).toBe(0);
  });

  it('stays silent while the microphone is open', async () => {
    const { world, played } = makeWorld();
    world.setVoiceEnabled(true);
    await world.startMicrophone();
    world.dispatch({ type: 'command.delight' });
    for (let i = 0; i < 12; i++) world.tick(16);
    expect(played).toEqual([]);
    expect(world.voiceQuietReason()).toMatch(/microphone/);
  });
});

function fakeMic(): AudioSource {
  const src = new SyntheticMusicSource({ leadInS: 0.3 });
  return { kind: 'microphone', label: 'Fake mic', mock: false, ended: false, read: (dt) => src.read(dt), stop: () => src.stop() };
}
