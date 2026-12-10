import { describe, expect, it } from 'vitest';
import type { FigureFrame, FormationSlot } from '../src/core';
import { DEFAULT_TUNING, MoteBody } from '../src/characters/mote';
import { EYE } from '../src/characters/iris';
import { BLACK_HOLE, DISK, diskMotion, diskSlots, introduction, VOID, VOID_SPEECH } from '../src/characters/void';
import { IRIS_SPEECH } from '../src/characters/iris';
import { isAllowedAction } from '../src/cognition/responder';
import { respondTo } from '../src/cognition/scripted-responder';
import { describeIntent } from '../src/communication/text-embodiment';
import type { SpeakHooks, SpeechOutput, SpeechStyle } from '../src/communication/speech-out';
import { loadFixtureVault } from '../src/app/fixture-vault';
import { World } from '../src/app/world';

const NOW = new Date('2026-12-10T12:00:00');
const frame = (t: number, extra: Partial<FigureFrame> = {}): FigureFrame => ({ t, voice: 0, motion: 1, id: 7, ...extra });
const radius = (s: FormationSlot) => Math.hypot(s.x, s.y / DISK.tilt);

describe("Void's black hole", () => {
  it('has a thin ring, a tilted disk and an empty shadow, for any particle count', () => {
    for (const n of [60, 220, 400]) {
      const s = diskSlots(n);
      expect(s).toHaveLength(n);
      // The ring comes first and hugs the shadow.
      const ring = s.slice(0, Math.round(n * 0.16));
      for (const r of ring) expect(Math.hypot(r.x, r.y)).toBeCloseTo(DISK.ring, 5);
      // No dot rests inside the ring's radius on the disk's own plane: the centre is empty.
      for (const d of s.slice(ring.length)) expect(radius(d)).toBeGreaterThanOrEqual(DISK.inner - 1e-9);
      // The disk is tilted: wider than tall.
      const w = Math.max(...s.map((d) => Math.abs(d.x)));
      const h = Math.max(...s.map((d) => Math.abs(d.y)));
      expect(h).toBeLessThan(w * 0.5);
    }
    expect(BLACK_HOLE.hole).toBe(DISK.shadow);
    expect(DISK.shadow).toBeLessThan(DISK.ring);
  });

  it('inner dots orbit faster than outer ones', () => {
    const s = diskSlots(300);
    // Order: ring (16%), disk inner → outer, drift (6%).
    const inner = s[Math.round(300 * 0.16)]!;
    const outer = s[300 - Math.round(300 * 0.06) - 1]!;
    const turn = (slot: FormationSlot) => {
      const a = diskMotion(slot, frame(10));
      const b = diskMotion(slot, frame(10.5));
      let d = Math.atan2(b.y / DISK.tilt, b.x) - Math.atan2(a.y / DISK.tilt, a.x);
      d = Math.atan2(Math.sin(d), Math.cos(d));
      return Math.abs(d);
    };
    expect(turn(inner)).toBeGreaterThan(turn(outer) * 2);
  });

  it('the far side passes behind the shadow; the near side crosses in front of it', () => {
    const s = diskSlots(400);
    let behind = 0;
    let inFront = 0;
    for (let t = 0; t < 20; t += 0.5) {
      for (const slot of s) {
        const p = diskMotion(slot, frame(t, { id: 3 }));
        if (Math.hypot(p.x, p.y) >= DISK.shadow) continue;
        if (p.y < 0) {
          expect(p.lum).toBeLessThan(0.15);
          behind++;
        } else if (p.lum > 0.3) inFront++;
      }
    }
    expect(behind).toBeGreaterThan(0);
    expect(inFront).toBeGreaterThan(0);
  });

  it('a few dots drift slowly inward and fade at the ring', () => {
    const s = diskSlots(300);
    const drift = s.slice(-Math.round(300 * 0.06));
    const id = 11;
    const rAt = (t: number) => {
      const p = diskMotion(drift[0]!, frame(t, { id }));
      return { r: Math.hypot(p.x, p.y / DISK.tilt), lum: p.lum };
    };
    // Sample one full cycle: the radius falls steadily from the edge toward the ring, then restarts.
    const samples = Array.from({ length: 300 }, (_, i) => rAt(i * 0.05));
    const falls = samples.filter((x, i) => i > 0 && x.r < samples[i - 1]!.r).length;
    expect(falls).toBeGreaterThan(samples.length * 0.9);
    const nearRing = samples.filter((x) => x.r < DISK.ring + 0.15);
    for (const x of nearRing) expect(x.lum).toBeLessThan(0.9);
  });

  it('speaking swells the disk and brightens it; reduced motion moves much less; same input, same output', () => {
    const s = diskSlots(200);
    const spread = (voice: number) => s.reduce((a, slot) => a + Math.hypot(diskMotion(slot, frame(4, { voice })).x, 0), 0);
    const light = (voice: number) => s.reduce((a, slot) => a + diskMotion(slot, frame(4, { voice })).lum, 0);
    expect(spread(1)).toBeGreaterThan(spread(0) * 1.03);
    expect(light(1)).toBeGreaterThan(light(0) * 1.2);
    const travel = (motion: number) =>
      s.reduce((a, slot) => {
        const p = diskMotion(slot, frame(2, { motion }));
        const q = diskMotion(slot, frame(3, { motion }));
        return a + Math.hypot(p.x - q.x, p.y - q.y);
      }, 0);
    expect(travel(0.2)).toBeLessThan(travel(1) * 0.35);
    expect(diskMotion(s[50]!, frame(5.25))).toEqual(diskMotion(s[50]!, frame(5.25)));
  });

  it("Mote's body forms the black hole: warm colours, an unlit centre, and back home after", () => {
    const body = new MoteBody(3, DEFAULT_TUNING);
    body.setFormation(BLACK_HOLE);
    body.perform({ requestId: 'g', kind: 'guest', intensity: 0.6, variant: 'void', speaker: 'Void' });
    for (let i = 0; i < 180; i++) body.step(16);
    expect(body.formationAmount).toBeGreaterThan(0.95);
    expect(body.formationHole).toBe(DISK.shadow);
    const c = body.center;
    const shown = body.particles.filter((p) => p.vis > 0.5 && p.lum > 0.3);
    // Nothing bright sits in the upper half of the shadow (the far side is hidden behind it).
    const hidden = shown.filter((p) => Math.hypot(p.x - c.x, p.y - c.y) < DISK.shadow * 0.8 && p.y < c.y - 0.05);
    expect(hidden.length).toBe(0);
    expect(Math.max(...shown.map((p) => Math.abs(p.x - c.x)))).toBeLessThan(DISK.outer + 0.3);
    const warm = body.particles.filter((p) => (body.formationColor(p.id)?.[0] ?? 0) > 240);
    expect(warm.length).toBeGreaterThan(body.particles.length / 4);
    body.setFormation(null);
    expect(body.formationHole).toBe(0);
  });

  it('Iris keeps its own eye (no hole); the text alternative names Void', () => {
    expect(EYE.hole ?? 0).toBe(0);
    expect(describeIntent({ requestId: 'g', kind: 'guest', intensity: 0.6, variant: 'void', speaker: 'Void' }, 'Mote')).toBe('The swarm circles up and becomes Void.');
  });
});

describe('talking to Void', () => {
  it('only when addressed by name; "void" as an ordinary word is not a summons', () => {
    for (const p of ['talk to void', 'hi void', 'Hey Void!', 'void', 'meet the void']) {
      expect(respondTo(p).action, p).toEqual({ type: 'guest.report', what: 'intro', guest: 'void' });
    }
    for (const p of ['what is a void pointer?', 'is that contract null and void', 'staring into the void']) {
      expect(respondTo(p).action, p).toBeUndefined();
    }
  });

  it('Void can only introduce itself; Iris keeps its reports', () => {
    expect(isAllowedAction({ type: 'guest.report', what: 'intro', guest: 'void' })).toBe(true);
    expect(isAllowedAction({ type: 'guest.report', what: 'status', guest: 'void' })).toBe(false);
    expect(isAllowedAction({ type: 'guest.report', what: 'search', guest: 'void' })).toBe(false);
    expect(isAllowedAction({ type: 'guest.report', what: 'status' })).toBe(true);
    expect(isAllowedAction({ type: 'guest.report', what: 'intro', guest: 'nobody' as never })).toBe(false);
  });

  it('its introduction is honest and short, and it does not sound like Iris', () => {
    const text = introduction();
    expect(text).toMatch(/no AI model connected/);
    expect(text.split(/(?<=[.?!])\s/).length).toBeLessThanOrEqual(4);
    expect(text).not.toMatch(/!/);
    expect(VOID.communication).toBe('verbal');
    expect(VOID_SPEECH.preferredVoices.some((v) => IRIS_SPEECH.preferredVoices.includes(v))).toBe(false);
  });
});

describe('Void in the World', () => {
  class FakeSpeech implements SpeechOutput {
    spoken: Array<{ text: string; style: SpeechStyle }> = [];
    hooks: SpeakHooks | null = null;
    speak(text: string, style: SpeechStyle, hooks?: SpeakHooks): boolean {
      this.spoken.push({ text, style });
      this.hooks = hooks ?? null;
      return true;
    }
    stop(): void {
      this.hooks = null;
    }
    voiceFor(): string | null {
      return 'Test Voice';
    }
  }
  const make = (speech?: FakeSpeech) => {
    const mem = new Map<string, string>([['swarm.mote.ritual.daily-word.v1', 'off']]);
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

  it('"talk to Void": the swarm becomes a black hole, Void speaks in its own voice, then Mote comes back', async () => {
    const speech = new FakeSpeech();
    const { w, run } = make(speech);
    w.setVoiceEnabled(true);
    w.submitPrompt('talk to void');
    await Promise.resolve();
    for (let t = 0; t < 8000 && !speech.spoken.length; t += 16) w.tick(16);
    expect(w.snapshot()).toMatchObject({ state: 'guest', guest: 'void' });
    expect(w.conversation.at(-1)).toMatchObject({ speaker: 'Void', text: introduction() });
    expect(speech.spoken[0]!.style).toBe(VOID_SPEECH);
    expect(w.body.formationHole).toBe(DISK.shadow);
    speech.hooks!.onEnd!();
    run(100);
    expect(w.snapshot().state).not.toBe('guest');
    run(2000);
    expect(w.body.formationAmount).toBe(0);
  });

  it('Iris still reports after a gap, in its eye, after Void has been', async () => {
    const { w, run } = make();
    w.voidIntro();
    run(30_000);
    expect(w.snapshot().state).not.toBe('guest');
    w.irisReport('status');
    let fronted = false;
    for (let t = 0; t < 4000 && !fronted; t += 16) {
      w.tick(16);
      fronted = w.snapshot().state === 'guest';
    }
    expect(w.snapshot()).toMatchObject({ guest: 'iris' });
    expect(w.body.formationHole).toBe(0);
    expect(w.conversation.at(-1)).toMatchObject({ speaker: 'Iris' });
  }, 20_000);
});
