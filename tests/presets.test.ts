import { describe, expect, it } from 'vitest';
import { APPROVED_PRESETS, DEFAULT_TUNING, PresetStore, sanitizeTuning, type KeyValueStore } from '../src/characters/mote';
import { parseScenario, parseInputEvent } from '../src/core';

function memoryStore(): KeyValueStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
}

describe('presets', () => {
  it('saves, lists and reloads a named preset', () => {
    const mem = memoryStore();
    const store = new PresetStore(mem, () => new Date('2026-12-08T12:00:00Z'));
    store.save('Bouncy', { ...DEFAULT_TUNING, elasticity: 0.9 });
    const again = new PresetStore(mem);
    const p = again.list().find((x) => x.name === 'Bouncy')!;
    expect(p.tuning.elasticity).toBe(0.9);
    expect(p.approved).toBe(false);
    expect(p.savedAt).toBe('2026-12-08T12:00:00.000Z');
  });

  it('approved presets are read-only and always listed first', () => {
    const store = new PresetStore(memoryStore());
    expect(() => store.save(APPROVED_PRESETS[0]!.name, DEFAULT_TUNING)).toThrow(/read-only/);
    expect(store.list().slice(0, APPROVED_PRESETS.length)).toEqual(APPROVED_PRESETS);
  });

  it('round-trips export/import and rejects invalid or colliding entries', () => {
    const a = new PresetStore(memoryStore());
    a.save('One', DEFAULT_TUNING);
    const b = new PresetStore(memoryStore());
    const payload = JSON.parse(a.exportJson());
    payload.push({ schema: 99, name: 'Future', tuning: {} });
    payload.push({ schema: 1, name: APPROVED_PRESETS[0]!.name, tuning: {} });
    payload.push({ schema: 1, name: '<script>', tuning: {} });
    expect(b.importJson(JSON.stringify(payload))).toEqual({ imported: 1, rejected: 3 });
    expect(b.saved().map((p) => p.name)).toEqual(['One']);
  });

  it('sanitizes out-of-range and malformed tuning', () => {
    const t = sanitizeTuning({ density: 99999, cohesion: -4, energy: 'loud', reducedMotion: 'yes' });
    expect(t.density).toBe(400);
    expect(t.cohesion).toBe(0);
    expect(t.energy).toBe(DEFAULT_TUNING.energy);
    expect(t.reducedMotion).toBe(false);
  });

  it('survives corrupted storage', () => {
    const mem = memoryStore();
    mem.setItem('swarm.mote.presets.v1', '{not json');
    expect(new PresetStore(mem).saved()).toEqual([]);
  });
});

describe('boundary validation', () => {
  it('rejects malformed events and non-mock scenarios', () => {
    expect(() => parseInputEvent({ type: 'pointer.move', x: 2, y: 0 })).toThrow();
    expect(() => parseInputEvent({ type: 'shell.exec', cmd: 'rm -rf /' })).toThrow(/unknown event/);
    expect(() => parseInputEvent({ type: 'reference.recognized', referenceId: '../etc', mock: true })).toThrow();
    expect(() =>
      parseScenario({ id: 'x', title: 'x', mock: false, seed: 1, durationMs: 10, events: [] }),
    ).toThrow(/mock/);
    expect(() =>
      parseScenario({
        id: 'x',
        title: 'x',
        mock: true,
        seed: 1,
        durationMs: 10,
        events: [
          { at: 5, event: { type: 'command.wake' } },
          { at: 1, event: { type: 'command.wake' } },
        ],
      }),
    ).toThrow(/out of order/);
  });
});
