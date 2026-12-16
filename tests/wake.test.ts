import { describe, expect, it } from 'vitest';
import { DEFAULT_TUNING } from '../src/characters/mote';
import { World } from '../src/app/world';
import { isTunerCommand, parseWake, stopCommand } from '../src/perception/wake';
import type { AudioSource } from '../src/perception/audio';
import type { ListenerFeedback, OpenListener } from '../src/perception/speech';

const NAMES = ['mote', 'moat', 'mode'];

describe('hearing the name', () => {
  it.each([
    ['Mote, lets tune my guitar', 'lets tune my guitar'],
    ['mote look up OpenAI announcements', 'look up OpenAI announcements'],
    ['Hey Mote! what time is it?', 'what time is it?'],
    ['okay, moat, play catch', 'play catch'],
    ['Mote', ''],
    ['Mote.', ''],
  ])('“%s” → “%s”', (heard, command) => {
    expect(parseWake(heard, NAMES)?.command).toBe(command);
  });

  it.each(['I named it Mote', 'remote control', 'motel rooms are cheap', "Mote's tail is cute", 'emote', 'the dark mode toggle', ''])('ignores “%s”', (heard) => {
    expect(parseWake(heard, NAMES)).toBeNull();
  });

  it('recognises tuner and stop commands', () => {
    expect(isTunerCommand("let's tune my guitar")).toBe(true);
    expect(isTunerCommand('tuner')).toBe(true);
    expect(isTunerCommand('look up tuna recipes')).toBe(false);
    expect(stopCommand('stop')).toBe('audio');
    expect(stopCommand('stop the tuner')).toBe('audio');
    expect(stopCommand('stop listening')).toBe('listening');
    expect(stopCommand('stop motion animation history')).toBeNull();
  });
});

function setup(opts: { listen?: boolean; mic?: boolean } = {}) {
  const m = new Map<string, string>();
  if (opts.listen !== false) m.set('swarm.listen.name.v1', 'on');
  const storage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
  const ear = { say: (_: string) => {}, end: (_: string) => {}, opened: 0, stopped: 0, fb: {} as ListenerFeedback };
  const openListener: OpenListener = async (onPhrase, onEnd, feedback) => {
    ear.opened++;
    ear.say = onPhrase;
    ear.end = onEnd;
    ear.fb = feedback ?? {};
    return { stop: () => void ear.stopped++ };
  };
  const mic: AudioSource = { kind: 'microphone', purpose: 'tuner', label: 'test mic', mock: false, ended: false, read: () => null, stop: () => {} } as unknown as AudioSource;
  const w = new World({
    seed: 1,
    tuning: { ...DEFAULT_TUNING },
    storage,
    openListener,
    ...(opts.mic !== false ? { openMicrophone: async () => mic } : {}),
  });
  w.setViewport(1200, 800);
  const tick = (ms: number) => {
    for (let t = 0; t < ms; t += 16) w.tick(16);
  };
  return { w, ear, tick, storage: m };
}
const flush = () => new Promise((r) => setTimeout(r, 0));

describe('live captions (testing: can it hear me?)', () => {
  it('off by default: nothing shown, and the recognizer is not even asked for words in progress', async () => {
    const { w, ear } = setup();
    w.dispatch({ type: 'command.wake' });
    await flush();
    expect(w.liveCaption).toBeNull();
    expect(ear.fb.interim).toBeUndefined();
  });

  it('on: shows whether it can hear, the words as they come, and every phrase — but acts on none and keeps none', async () => {
    const { w, ear, tick, storage } = setup();
    w.dispatch({ type: 'command.wake' });
    await flush();
    w.setLiveCaptions(true);
    await flush();
    expect(storage.get('swarm.listen.captions.v1')).toBe('on');
    expect(ear.opened).toBe(2); // restarted so it asks for words in progress
    expect(w.liveCaption).toMatchObject({ canHear: false, source: 'name' }); // not capturing yet
    ear.fb.capturing!(true);
    expect(w.liveCaption).toMatchObject({ canHear: true, text: '' });
    ear.fb.interim!('nice weather');
    expect(w.liveCaption).toMatchObject({ text: 'nice weather', final: false });
    ear.say('nice weather today');
    expect(w.liveCaption).toMatchObject({ text: 'nice weather today', final: true });
    expect(w.conversation).toHaveLength(0); // shown, not acted on, not logged
    ear.fb.capturing!(false); // restarting after a pause: deaf for a moment
    expect(w.liveCaption!.canHear).toBe(false);
    tick(4200);
    expect(w.liveCaption!.text).toBe(''); // gone after a few seconds
  });

  it('privacy stop clears the caption and ignores late words', async () => {
    const { w, ear } = setup();
    w.dispatch({ type: 'command.wake' });
    await flush();
    w.setLiveCaptions(true);
    await flush();
    ear.fb.interim!('something private');
    w.dispatch({ type: 'privacy.stop' });
    expect(w.liveCaption).toMatchObject({ text: '', canHear: false });
    ear.fb.interim!('more words');
    expect(w.liveCaption!.text).toBe('');
  });

  it('off again: stops asking for words in progress', async () => {
    const { w, ear } = setup();
    w.dispatch({ type: 'command.wake' });
    await flush();
    w.setLiveCaptions(true);
    await flush();
    w.setLiveCaptions(false);
    await flush();
    expect(w.liveCaption).toBeNull();
    expect(ear.fb.interim).toBeUndefined();
  });
});

describe('answering to its name in the World', () => {
  it('listens only while awake, with the owner’s setting on', async () => {
    const off = setup({ listen: false });
    off.w.dispatch({ type: 'command.wake' });
    await flush();
    expect(off.ear.opened).toBe(0);
    expect(off.w.nameListening).toMatchObject({ available: true, enabled: false, active: false });

    const { w, ear } = setup();
    await flush();
    expect(ear.opened).toBe(0); // dormant at start: nothing opened
    w.dispatch({ type: 'command.wake' });
    await flush();
    expect(ear.opened).toBe(1);
    expect(w.nameListening.active).toBe(true);
  });

  it('privacy stop and sleep stop listening at once; resume and wake bring it back', async () => {
    const { w, ear } = setup();
    w.dispatch({ type: 'command.wake' });
    await flush();
    w.dispatch({ type: 'privacy.stop' });
    expect(ear.stopped).toBe(1);
    expect(w.nameListening.active).toBe(false);
    ear.say('Mote, look up cats'); // a late phrase from a stopping recognizer does nothing
    expect(w.conversation.length).toBe(0);
    w.dispatch({ type: 'privacy.resume' });
    await flush();
    expect(ear.opened).toBe(2);
    w.dispatch({ type: 'command.sleep' });
    expect(ear.stopped).toBe(2);
  });

  it('phrases without the name are dropped unread', async () => {
    const { w, ear, tick } = setup();
    w.dispatch({ type: 'command.wake' });
    await flush();
    tick(3000);
    ear.say('so I was telling my friend about the weather');
    ear.say('I named it Mote');
    expect(w.conversation.length).toBe(0);
    expect(w.snapshot().state).not.toBe('thinking');
  });

  it('“Mote, …” becomes a spoken request, exactly like a typed one', async () => {
    const { w, ear, tick } = setup();
    w.dispatch({ type: 'command.wake' });
    await flush();
    tick(3000);
    ear.say('Mote, what time is it');
    const e = w.conversation;
    expect(e[0]).toMatchObject({ role: 'owner', text: 'what time is it', via: 'speech' });
    expect(w.snapshot().state).toBe('thinking');
  });

  it('just the name: Mote perks up and takes the next phrase as the request, or settles after a wait', async () => {
    const { w, ear, tick } = setup();
    w.dispatch({ type: 'command.wake' });
    await flush();
    tick(3000);
    ear.say('Mote?');
    expect(w.snapshot().state).toBe('attentive');
    ear.say('what time is it');
    expect(w.conversation[0]).toMatchObject({ text: 'what time is it', via: 'speech' });

    const b = setup();
    b.w.dispatch({ type: 'command.wake' });
    await flush();
    b.tick(3000);
    b.ear.say('Mote');
    b.tick(9000);
    expect(b.w.snapshot().state).not.toBe('attentive');
    b.ear.say('what time is it');
    expect(b.w.conversation.length).toBe(0);
  });

  it('“Mote, let’s tune my guitar” opens the tuner; “Mote, stop” closes it', async () => {
    const { w, ear, tick } = setup();
    w.dispatch({ type: 'command.wake' });
    await flush();
    tick(3000);
    ear.say("Mote, let's tune my guitar");
    await flush();
    expect(w.snapshot()).toMatchObject({ state: 'tuning', tunerMode: true });
    ear.say('Mote, stop');
    expect(w.snapshot().tunerMode).toBe(false);
  });

  it('“Mote, stop listening” turns the setting off and stops the recognizer', async () => {
    const { w, ear, storage } = setup();
    w.dispatch({ type: 'command.wake' });
    await flush();
    ear.say('Mote, stop listening');
    expect(ear.stopped).toBe(1);
    expect(w.nameListening.enabled).toBe(false);
    expect(storage.get('swarm.listen.name.v1')).toBe('off');
  });

  it('a recognizer that gives up is reported, not retried behind the owner’s back', async () => {
    const { w, ear } = setup();
    w.dispatch({ type: 'command.wake' });
    await flush();
    ear.end('Microphone permission was declined.');
    expect(w.nameListening).toMatchObject({ active: false, error: 'Microphone permission was declined.' });
  });
});
