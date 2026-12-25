import { describe, expect, it, vi } from 'vitest';
import { loudness, NaturalSpeech, readClip, sentences, type ClipPlayer } from '../src/hosts/desktop/natural-voice';
import type { SpeakHooks, SpeechOutput, SpeechStyle } from '../src/communication/speech-out';
import { GuestStage, type GuestPack } from '../src/app/guest';
import { IRIS_SPEECH } from '../src/characters/iris';
import { VOID_SPEECH } from '../src/characters/void';

const block = (rate = 24000, n = 2400) => {
  const b = new ArrayBuffer(4 + n * 2);
  const v = new DataView(b);
  v.setUint32(0, rate, true);
  for (let i = 0; i < n; i++) v.setInt16(4 + i * 2, i % 2 ? 6000 : -6000, true);
  return b;
};
const settle = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

function setup(opts: { on?: boolean; say?: (text: string) => Promise<unknown> } = {}) {
  const asked: Array<Record<string, unknown>> = [];
  const heard: Array<() => void> = [];
  const system: Array<{ text: string; hooks: SpeakHooks }> = [];
  let closed = 0;
  const sys: SpeechOutput = { speak: (text, _s, hooks = {}) => (system.push({ text, hooks }), true), stop: () => undefined, voiceFor: () => 'Daniel' };
  const player: ClipPlayer = { play: () => new Promise((ok) => heard.push(ok)), position: () => 0.02, close: () => void closed++ };
  const speech = new NaturalSpeech(
    async (cmd, args) => {
      expect(cmd).toBe('voice_say');
      asked.push(args!);
      return opts.say ? opts.say(String(args!.text)) : block();
    },
    sys,
    () => opts.on ?? true,
    () => player,
  );
  return { speech, asked, heard, system, closed: () => closed };
}
const hooks = () => {
  const log: string[] = [];
  return { log, h: { onWait: () => log.push('wait'), onWord: (c: number) => log.push(`word ${c}`), onEnd: () => log.push('end') } as SpeakHooks };
};

describe('natural voices', () => {
  it('Iris is George and Void is Bella (director, 2026-12-23)', () => {
    expect(IRIS_SPEECH.natural?.voice).toBe('bm_george');
    expect(VOID_SPEECH.natural?.voice).toBe('af_bella');
  });

  it('splits into whole sentences, keeping their places and every word', () => {
    const text = 'Status report. I found 2.5 matches for “why?” It may be old… No end';
    const parts = sentences(text);
    expect(parts.map((p) => p.text)).toEqual(['Status report.', 'I found 2.5 matches for “why?”', 'It may be old…', 'No end']);
    for (const p of parts) expect(text.slice(p.at, p.at + p.text.length)).toBe(p.text);
    expect(sentences('  ')).toEqual([]);
  });

  it('reads samples, refuses anything else, and measures loudness', () => {
    const clip = readClip(block());
    expect([clip.rate, clip.samples.length]).toEqual([24000, 2400]);
    expect(loudness(clip, 0.05)).toBeGreaterThan(0.5);
    expect(loudness(clip, 9)).toBe(0);
    for (const bad of [null, 'x', new ArrayBuffer(4), { rate: 1 }]) expect(() => readClip(bad)).toThrow();
  });

  it('plays sentence by sentence, making the next one meanwhile, and ends once', async () => {
    vi.useFakeTimers();
    try {
      const { speech, asked, heard, system, closed } = setup();
      const { log, h } = hooks();
      expect(speech.speak('One here. Two here.', IRIS_SPEECH, h)).toBe(true);
      expect(log).toEqual(['wait']);
      await settle();
      expect(log).toEqual(['wait', 'word 0']);
      expect(asked).toEqual([{ text: 'One here.', voice: 'bm_george', speed: 0.92 }, { text: 'Two here.', voice: 'bm_george', speed: 0.92 }]);
      expect(speech.level()).toBeGreaterThan(0);
      heard[0]!();
      await settle();
      await vi.advanceTimersByTimeAsync(300);
      heard[1]!();
      await settle();
      expect(log).toEqual(['wait', 'word 0', 'word 10', 'end']);
      expect([system.length, closed()]).toEqual([0, 1]);
      // The same words again are not made again.
      speech.prepare('One here. Two here.', IRIS_SPEECH);
      expect(asked).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('off, or not set up: the system voice, and nothing is asked of the model', () => {
    const { speech, asked, system } = setup({ on: false });
    speech.prepare('Hello.', VOID_SPEECH);
    speech.speak('Hello.', VOID_SPEECH);
    expect([system.length, asked.length, speech.voiceFor(VOID_SPEECH)]).toEqual([1, 0, 'Daniel']);
  });

  it('opening Ask loads the model, not at every opening, and only when it is on', () => {
    const { speech, asked } = setup();
    speech.warm(IRIS_SPEECH, 1000);
    speech.warm(IRIS_SPEECH, 50_000);
    expect(asked).toHaveLength(1);
    speech.warm(IRIS_SPEECH, 102_000);
    expect(asked).toHaveLength(2);
    const off = setup({ on: false });
    off.speech.warm(IRIS_SPEECH, 1000);
    expect(off.asked).toHaveLength(0);
  });

  it('a sentence that fails: the system voice says it and the rest', async () => {
    const { speech, heard, system } = setup({ say: (t) => (t.startsWith('Two') ? Promise.reject(new Error('stopped')) : Promise.resolve(block())) });
    const { log, h } = hooks();
    speech.speak('One here. Two here. Three.', IRIS_SPEECH, h);
    await settle();
    heard[0]!();
    await vi.waitFor(() => expect(system).toHaveLength(1));
    expect(system[0]!.text).toBe('Two here. Three.');
    system[0]!.hooks.onWord!(10);
    expect(log.at(-1)).toBe('word 20');
    expect(log).not.toContain('end');
  });

  it('stopped while it was being made: silence, whatever arrives later', async () => {
    let arrive!: (v: unknown) => void;
    const { speech, heard, system, closed } = setup({ say: () => new Promise((r) => (arrive = r)) });
    const { log, h } = hooks();
    speech.speak('One here.', IRIS_SPEECH, h);
    speech.stop();
    arrive(block());
    await settle();
    expect([heard.length, system.length, closed()]).toEqual([0, 0, 1]);
    expect(log).toEqual(['wait']);
  });
});

describe('a guest whose voice takes a moment', () => {
  it('gets it started early, stays still while waiting, and is not cut off', () => {
    let now = 0;
    let state = 'idle';
    let level = -1;
    let h: SpeakHooks = {};
    const prepared: string[] = [];
    const speech = { prepare: (t: string) => void prepared.push(t), speak: (_t: string, _s: SpeechStyle, k: SpeakHooks = {}) => ((h = k), k.onWait?.(), true), stop: () => undefined, voiceFor: () => 'x', level: () => 0.7 } satisfies SpeechOutput;
    const pack = { definition: { id: 'g', displayName: 'G' }, formation: {}, speech: IRIS_SPEECH, online: () => ({}), offline: () => ({}) } as unknown as GuestPack;
    const stage = new GuestStage(
      {
        dispatch: (e) => void (state = e.type === 'guest.front' ? 'guest' : 'idle'),
        snapshot: () => ({ now, state, stateSince: 0 }) as never,
        body: () => ({ setFormation: () => undefined, setFormationLevel: (l) => (level = l) }),
        say: () => undefined,
        voiceAllowed: () => true,
        playSound: () => undefined,
        speech,
        replaying: () => false,
      },
      pack,
    );
    const run = (ms: number) => {
      for (const end = now + ms; now < end; now += 100) stage.tick();
    };
    stage.report('Hello there.');
    expect(prepared).toEqual(['Hello there.']);
    run(12_000); // far longer than the words would take
    expect([state, level]).toEqual(['guest', 0]);
    h.onWord!(0);
    run(200);
    expect([state, level]).toEqual(['guest', 0.7]);
    h.onEnd!();
    run(200);
    expect(state).toBe('idle');
  });
});
