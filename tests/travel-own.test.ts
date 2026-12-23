import { describe, expect, it } from 'vitest';
import { AWAY_MS, MOOD_MS, parseTravelMessage, RECENT_MS, STAY_MS, Traveler, type Block, type TravelEvent, type TravelMessage } from '../src/travel';

const MIN = 60_000;

/** Two devices; `usedAgo` is how long since the owner touched each (null: the setting is off there). */
function two(o: { a?: number | null; b?: number | null } = {}) {
  let now = 1_800_000_000_000;
  let n = 0;
  let seed = 7;
  const random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  const queue: Array<[string, string, TravelMessage]> = [];
  const make = (id: string, peer: string, usedAgo: number | null) => {
    const d = { usedAgo, blocked: null as Block | null, busy: false, tied: false, deaf: false, events: [] as TravelEvent[], sent: [] as TravelMessage[] };
    const t = new Traveler({
      id,
      peers: [peer],
      send: (to, m) => {
        d.sent.push(m);
        queue.push([to, id, m]);
      },
      newId: () => `n${n++}`,
      leaveMs: 1300,
      blocked: () => d.blocked,
      busy: () => d.busy,
      idle: () => d.usedAgo,
      tied: () => d.tied,
      random,
      on: (e) => void d.events.push(e),
    });
    return Object.assign(d, { t });
  };
  const a = make('a', 'b', o.a === undefined ? 5 * MIN : o.a);
  const b = make('b', 'a', o.b === undefined ? 0 : o.b);
  const run = (ms: number) => {
    for (let t = 0; t < ms; t += 250) {
      now += 250;
      for (const d of [a, b]) d.t.update(now);
      for (const [to, from, m] of queue.splice(0)) {
        const d = to === 'a' ? a : b;
        if (!d.deaf) d.t.receive(from, JSON.parse(JSON.stringify(m)));
      }
    }
  };
  run(3000);
  a.t.summon();
  run(1000);
  a.events.length = 0;
  return { a, b, run };
}
/** Long enough that it surely would have gone. */
const LONG = STAY_MS + 12 * MOOD_MS;

describe('travelling on its own', () => {
  it('goes to the device in use once the owner has stepped away, after staying a while', () => {
    const { a, b, run } = two();
    run(STAY_MS - 5000);
    expect(a.t.here).toBe(true);
    run(LONG);
    expect([a.t.here, b.t.here]).toEqual([false, true]);
    expect(b.events).toMatchObject([{ type: 'arrive', from: 'a', notes: [] }]);
  });

  it('needs the setting on both devices', () => {
    for (const off of [{ a: null }, { b: null }]) {
      const { a, run } = two(off);
      run(LONG);
      expect(a.t.here).toBe(true);
    }
  });

  it('stays while this device is in use, or the other has not been used lately', () => {
    for (const o of [{ a: AWAY_MS - 1 }, { b: RECENT_MS }]) {
      const { a, run } = two(o);
      run(LONG);
      expect(a.t.here).toBe(true);
    }
  });

  it('stays while busy, tied, quiet or in focus, and never visits a device that can’t take it', () => {
    const cases: Array<(d: ReturnType<typeof two>) => void> = [
      ({ a }) => (a.busy = true),
      ({ a }) => (a.tied = true),
      ({ a }) => (a.blocked = 'quiet'),
      ({ a }) => (a.blocked = 'focus'),
      ({ b }) => (b.blocked = 'quiet'),
      ({ b }) => b.t.dismiss(),
    ];
    for (const set of cases) {
      const d = two();
      set(d);
      d.run(LONG);
      expect(d.a.t.here).toBe(true);
      expect(d.a.events).toEqual([]);
    }
  });

  it('leaves a locked screen for the one in use', () => {
    const { a, b, run } = two();
    a.blocked = 'locked';
    run(LONG);
    expect(b.t.here).toBe(true);
  });

  it('stays with a message until it has been read', () => {
    const { a, b, run } = two({ a: 0, b: 5 * MIN });
    a.t.tell('b', 'hello');
    run(5000);
    expect(b.t.here).toBe(true);
    run(LONG);
    expect(b.t.here).toBe(true);
    b.t.read();
    run(LONG);
    expect(a.t.here).toBe(true);
  });

  it('a trip of its own that comes to nothing is not announced', () => {
    const { a, b, run } = two();
    run(STAY_MS - 5000);
    // The other device still says hello but hears nothing.
    b.deaf = true;
    run(LONG);
    expect(a.sent.some((m) => m.t === 'offer')).toBe(true);
    expect(a.events).toEqual([]);
    expect(a.t.here).toBe(true);
  });

  it('tells others only "used recently" or not; an older version says nothing and is left alone', () => {
    const { a } = two();
    const hello = a.sent.find((m) => m.t === 'hello')!;
    expect(Object.keys(hello).sort()).toEqual(['arrived', 'at', 'blocked', 'here', 'memory', 'news', 'reminders', 't', 'v', 'welcome']);
    expect(hello).toMatchObject({ welcome: true });
    expect(parseTravelMessage({ v: 1, t: 'hello', here: false, at: 0, blocked: null, arrived: null })).toMatchObject({ welcome: false });
    expect(parseTravelMessage({ v: 1, t: 'hello', here: false, at: 0, blocked: null, arrived: null, welcome: 'yes' })).toMatchObject({ welcome: false });
  });
});
