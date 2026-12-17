import { describe, expect, it } from 'vitest';
import { DEFAULT_TUNING } from '../src/characters/mote';
import type { SpeakHooks, SpeechOutput, SpeechStyle } from '../src/communication/speech-out';
import type { Responder } from '../src/cognition/responder';
import { speakable, MAX_SPOKEN_CHARS } from '../src/app/guest';
import { World } from '../src/app/world';

class FakeSpeech implements SpeechOutput {
  spoken: Array<{ text: string; style: SpeechStyle }> = [];
  hooks: SpeakHooks | null = null;
  constructor(private readonly voice: string | null = 'Test Voice') {}
  speak(text: string, style: SpeechStyle, hooks?: SpeakHooks): boolean {
    this.spoken.push({ text, style });
    this.hooks = hooks ?? null;
    return true;
  }
  stop(): void {
    this.hooks = null;
  }
  voiceFor(): string | null {
    return this.voice;
  }
}

const LONG =
  'Canvas looks blurry on high-density screens because it is drawn at CSS pixel size and then stretched. ' +
  'Set the canvas width and height to the CSS size times devicePixelRatio, then scale the context by the same factor.';

function setup(opts: { reply?: string; tone?: 'answer' | 'greeting'; read?: string; voice?: boolean; speech?: FakeSpeech | null } = {}) {
  const mem = new Map<string, string>([['swarm.mote.ritual.daily-word.v1', 'off']]);
  if (opts.read) mem.set('swarm.guest.iris.read.v1', opts.read);
  const speech = opts.speech === undefined ? new FakeSpeech() : opts.speech;
  const responder: Responder = { respond: async () => ({ result: { tone: opts.tone ?? 'answer', message: opts.reply ?? LONG, source: 'scripted' } }) };
  const w = new World({
    seed: 5,
    tuning: { ...DEFAULT_TUNING },
    storage: { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => void mem.set(k, v) },
    responder,
    ...(speech ? { speechOutput: speech } : {}),
  });
  if (opts.voice !== false) w.setVoiceEnabled(true);
  w.dispatch({ type: 'command.wake' });
  for (let i = 0; i < 200; i++) w.tick(16);
  const run = (ms: number) => {
    for (let t = 0; t < ms; t += 16) w.tick(16);
  };
  return { w, speech, run, mem };
}

const ask = async (w: World, run: (ms: number) => void, text = 'why is my canvas blurry?') => {
  w.submitPrompt(text);
  await Promise.resolve();
  run(6000);
};

describe('what Iris reads aloud', () => {
  it('the answer as a voice should say it: no links, markdown or references', () => {
    expect(speakable('See **[the MDN page](https://developer.mozilla.org/x)** [1] for `devicePixelRatio`.')).toBe('See the MDN page for devicePixelRatio.');
  });

  it('a long answer: whole sentences up to the limit, then "The rest is on screen."', () => {
    const many = Array.from({ length: 30 }, (_, i) => `Sentence number ${i} explains one more step.`).join(' ');
    const s = speakable(many);
    expect(s.length).toBeLessThanOrEqual(MAX_SPOKEN_CHARS + 30);
    expect(s).toMatch(/step\. The rest is on screen\.$/);
  });
});

describe('the interpreter: Mote finds and shows the answer, Iris reads it aloud', () => {
  it('long answers by default (approved 2026-12-16); "never" turns it off', async () => {
    expect(setup().w.readAloud).toBe('long');
    const { w, speech, run } = setup({ read: 'off' });
    await ask(w, run);
    expect(speech!.spoken).toHaveLength(0);
  });

  it('long answers: after Mote shows it, the dots become the eye and Iris reads it, logged once', async () => {
    const { w, speech, run, mem } = setup();
    w.setReadAloud('long');
    expect(mem.get('swarm.guest.iris.read.v1')).toBe('long');
    w.submitPrompt('why is my canvas blurry?');
    await Promise.resolve();
    let sawPresenting = false;
    let sawIris = false;
    for (let t = 0; t < 6000; t += 16) {
      w.tick(16);
      const s = w.snapshot().state;
      if (s === 'presenting') sawPresenting = true;
      if (s === 'guest') sawIris ||= sawPresenting; // Mote's answer first
    }
    expect(sawIris).toBe(true);
    expect(speech!.spoken.map((x) => x.text)).toEqual([LONG]);
    // The words are in the conversation once, as Mote's answer; Iris doesn't repeat them.
    expect(w.conversation.filter((e) => e.text === LONG)).toHaveLength(1);
    expect(w.conversation.some((e) => e.speaker === 'Iris')).toBe(false);
  });

  it('short answers stay Mote’s (sounds, signs, the text) unless set to every answer', async () => {
    const short = setup({ reply: 'Yes, it is.', read: 'long' });
    await ask(short.w, short.run, 'is it on?');
    expect(short.speech!.spoken).toHaveLength(0);
    const all = setup({ reply: 'Yes, it is.', read: 'all' });
    await ask(all.w, all.run, 'is it on?');
    expect(all.speech!.spoken.map((x) => x.text)).toEqual(['Yes, it is.']);
  });

  it('never without the voice on or an on-device voice, and never for greetings', async () => {
    const quiet = setup({ read: 'all', voice: false });
    await ask(quiet.w, quiet.run);
    expect(quiet.speech!.spoken).toHaveLength(0);
    expect(quiet.w.snapshot().state).not.toBe('guest');
    const noVoice = setup({ read: 'all', speech: new FakeSpeech(null) });
    await ask(noVoice.w, noVoice.run);
    expect(noVoice.speech!.spoken).toHaveLength(0);
    const hi = setup({ read: 'all', tone: 'greeting', reply: 'Hello there, nice to see you again after so long; I have been tidying up my dots all afternoon.' });
    await ask(hi.w, hi.run, 'hi');
    expect(hi.speech!.spoken).toHaveLength(0);
  });

  it('a new question or privacy stop cuts it off', async () => {
    const { w, speech, run } = setup({ read: 'long' });
    const toIris = async () => {
      w.submitPrompt('why is my canvas blurry?');
      await Promise.resolve();
      for (let t = 0; t < 8000 && w.snapshot().state !== 'guest'; t += 16) w.tick(16);
      expect(w.snapshot().state).toBe('guest');
    };
    await toIris();
    w.submitPrompt('and on phones?'); // a new question: Iris steps back at once
    expect(w.snapshot().state).toBe('thinking');
    w.tick(16);
    expect(w.guest.active).toBe(false);
    run(6000);
    await toIris();
    w.dispatch({ type: 'privacy.stop' });
    expect(w.snapshot().state).toBe('stopped');
    expect(w.guest.active).toBe(false);
    const heard = speech!.spoken.length;
    run(3000);
    expect(speech!.spoken).toHaveLength(heard); // nothing more is said after the stop
  });
});
