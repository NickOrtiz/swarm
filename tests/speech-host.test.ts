import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { onDeviceSpeech } from '../src/hosts/browser/speech';

/**
 * Push-to-talk against a fake on-device recognizer (no microphone, no browser): the timing
 * of start, release and the last words, which is where it felt slow and cut off.
 */
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Result = { isFinal: boolean; 0: { transcript: string } };
let instances: FakeSR[] = [];
let availableCalls = 0;
/** How each new recognizer behaves: ms until the microphone is capturing, or 'fail' to end at once. */
let plan: (number | 'fail')[] = [];

class FakeSR {
  lang = '';
  continuous = false;
  interimResults = false;
  processLocally = false;
  onresult: ((e: { resultIndex: number; results: Result[] }) => void) | null = null;
  onerror: ((e: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  onaudiostart: (() => void) | null = null;
  stopCalledAt = -1;
  private results: Result[] = [];
  private ended = false;
  static t0 = 0;
  static available = async () => {
    availableCalls++;
    return 'available' as const;
  };
  constructor() {
    instances.push(this);
  }
  start(): void {
    const how = plan.shift() ?? 30;
    if (how === 'fail') {
      setTimeout(() => {
        this.onerror?.({ error: 'audio-capture' });
        this.end();
      }, 5);
      return;
    }
    setTimeout(() => this.onaudiostart?.(), how);
  }
  /** The recognizer hears something (interim, or final). */
  hear(transcript: string, isFinal: boolean): void {
    if (this.results.length && !this.results.at(-1)!.isFinal) this.results.pop();
    this.results.push({ isFinal, 0: { transcript } });
    this.onresult?.({ resultIndex: 0, results: this.results });
  }
  stop(): void {
    this.stopCalledAt = Date.now() - FakeSR.t0;
    // Like a real recognizer: the final words arrive a little after stop, then it ends.
    setTimeout(() => {
      const last = this.results.at(-1);
      if (last && !last.isFinal) this.hear(last[0].transcript, true);
      this.end();
    }, 60);
  }
  abort(): void {
    this.end();
  }
  private end(): void {
    if (this.ended) return;
    this.ended = true;
    this.onend?.();
  }
}
// The adapter checks this to confirm the browser supports on-device recognition.
(FakeSR.prototype as unknown as { processLocally: boolean }).processLocally = false;

beforeEach(() => {
  instances = [];
  availableCalls = 0;
  plan = [];
  (globalThis as unknown as { window: unknown }).window = { SpeechRecognition: FakeSR };
});
afterEach(() => {
  delete (globalThis as unknown as { window?: unknown }).window;
});

describe('push-to-talk timing (on-device)', () => {
  it('says it is listening only once the microphone is capturing', async () => {
    plan = [120];
    const open = onDeviceSpeech('en-x-start', { tailMs: 50 });
    let ready = false;
    const p = open().then((c) => ((ready = true), c));
    await wait(60);
    expect(ready).toBe(false); // asked to start, not yet hearing
    const capture = await p;
    expect(ready).toBe(true);
    capture.abort();
  });

  it('asks the browser whether speech stays on-device only once, not on every key press', async () => {
    const open = onDeviceSpeech('en-x-cache', { tailMs: 10 });
    (await open()).abort();
    (await open()).abort();
    expect(availableCalls).toBe(1);
  });

  it('keeps listening after release, so the last words are not cut off', async () => {
    const open = onDeviceSpeech('en-x-tail', { tailMs: 300, finishMs: 1000 });
    const capture = await open();
    const rec = instances.at(-1)!;
    FakeSR.t0 = Date.now();
    rec.hear('tell me about', false);
    const stopped = capture.stop(); // Space released
    await wait(150);
    rec.hear('tell me about pink floyd', false); // still speaking just after release
    expect(rec.stopCalledAt).toBe(-1); // not stopped during the tail
    expect(await stopped).toBe('tell me about pink floyd');
    expect(rec.stopCalledAt).toBeGreaterThanOrEqual(280);
  });

  it('abort during the tail ends at once and keeps nothing', async () => {
    const open = onDeviceSpeech('en-x-abort', { tailMs: 400 });
    const capture = await open();
    instances.at(-1)!.hear('something private', false);
    const stopped = capture.stop();
    const t = Date.now();
    capture.abort(); // privacy stop
    expect(await stopped).toBe('');
    expect(Date.now() - t).toBeLessThan(100);
  });

  it('tries again if the previous recognizer has not let go yet', async () => {
    plan = ['fail', 20];
    const capture = await onDeviceSpeech('en-x-retry', { tailMs: 10 })();
    expect(instances).toHaveLength(2);
    capture.abort();
  });

  it('says why if it cannot start at all', async () => {
    plan = ['fail', 'fail', 'fail'];
    await expect(onDeviceSpeech('en-x-fail', { tailMs: 10 })()).rejects.toThrow(/audio-capture/);
  });
});
