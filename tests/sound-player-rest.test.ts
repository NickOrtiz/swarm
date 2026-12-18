import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SoundPlayer } from '../src/hosts/browser/sound-player';
import type { Utterance } from '../src/communication/sound';

/** A stand-in for Web Audio: any node, parameter or method is accepted; the context's state is real. */
function anything(): unknown {
  const fn = () => anything();
  return new Proxy(fn, {
    get: (_t, key) => (key === 'value' || key === 'length' ? 0 : key === Symbol.toPrimitive ? () => 0 : anything()),
    set: () => true,
    apply: () => anything(),
  });
}

class FakeAudioContext {
  state: 'running' | 'suspended' | 'closed' = 'suspended';
  currentTime = 0;
  sampleRate = 48000;
  destination = anything();
  suspends = 0;
  async resume() {
    this.state = 'running';
  }
  async suspend() {
    this.suspends++;
    this.state = 'suspended';
  }
  async close() {
    this.state = 'closed';
  }
  createBuffer(_channels: number, length: number) {
    return { getChannelData: () => new Float32Array(length), duration: length / this.sampleRate };
  }
  createDynamicsCompressor = () => anything();
  createGain = () => anything();
  createBufferSource = () => anything();
  createBiquadFilter = () => anything();
  createOscillator = () => anything();
  createStereoPanner = () => anything();
  createWaveShaper = () => anything();
}

let made: FakeAudioContext[] = [];
const ctx = () => made[made.length - 1]!;
const chirp: Utterance = { durationMs: 400, grains: [] } as unknown as Utterance;

beforeEach(() => {
  made = [];
  vi.useFakeTimers();
  vi.stubGlobal(
    'AudioContext',
    class extends FakeAudioContext {
      constructor() {
        super();
        made.push(this);
      }
    },
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('SoundPlayer rest (audio put away while the character is away)', () => {
  it('suspends the context once the current sound has finished, and plays nothing meanwhile', async () => {
    const p = new SoundPlayer();
    await p.enable();
    expect(ctx().state).toBe('running');
    expect(p.play(chirp)).toBe(true);
    p.rest();
    expect(p.isResting).toBe(true);
    expect(p.play(chirp)).toBe(false); // nothing new while resting
    await vi.advanceTimersByTimeAsync(100);
    expect(ctx().state).toBe('running'); // the chirp is still sounding
    await vi.advanceTimersByTimeAsync(600);
    expect(ctx().state).toBe('suspended');
  });

  it('rest({ now: true }) silences and suspends at once (privacy stop)', async () => {
    const p = new SoundPlayer();
    await p.enable();
    p.play(chirp);
    p.rest({ now: true });
    expect(p.playing).toBe(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx().state).toBe('suspended');
  });

  it('enable() wakes it: the same context resumes and plays again', async () => {
    const p = new SoundPlayer();
    await p.enable();
    p.rest({ now: true });
    await vi.advanceTimersByTimeAsync(0);
    await p.enable();
    expect(made).toHaveLength(1);
    expect(ctx().state).toBe('running');
    expect(p.isResting).toBe(false);
    expect(p.play(chirp)).toBe(true);
  });

  it('waking before the rest takes effect cancels it', async () => {
    const p = new SoundPlayer();
    await p.enable();
    p.play(chirp);
    p.rest();
    await p.enable();
    await vi.advanceTimersByTimeAsync(1000);
    expect(ctx().state).toBe('running');
    expect(ctx().suspends).toBe(0);
  });

  it('resting before any audio exists does nothing, and disable() clears a pending rest', async () => {
    const p = new SoundPlayer();
    p.rest();
    expect(made).toHaveLength(0);
    await p.enable();
    p.play(chirp);
    p.rest();
    await p.disable();
    await vi.advanceTimersByTimeAsync(1000);
    expect(ctx().state).toBe('closed');
    expect(ctx().suspends).toBe(0);
  });
});
