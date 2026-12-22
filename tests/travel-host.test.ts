import { describe, expect, it } from 'vitest';
import { parseTravelState, TravelHost } from '../src/companion/travel';
import { placesFrom, type Block, type TravelEvent } from '../src/travel';

const A = 'a'.repeat(16);
const B = 'b'.repeat(16);

/** Two companions, as the desktop app drives them: a state once a second, messages as text. */
async function two() {
  let now = 1_800_000_000_000;
  let n = 0;
  const queue: Array<[string, string, string]> = [];
  const make = (me: string, other: { id: string; name: string }) => {
    const d = { here: false, blocked: null as Block | null, busy: false, locked: false, on: true, events: [] as TravelEvent[], disk: null as string | null, fails: false };
    const host = new TravelHost({
      send: (to, m) => void queue.push([to, me, m]),
      save: async (s) => {
        if (d.fails) throw new Error('disk full');
        d.disk = s;
      },
      newId: () => `n${n++}`,
      leaveMs: 1300,
      blocked: () => d.blocked,
      busy: () => d.busy,
      here: () => d.here,
      on: (e) => {
        d.events.push(e);
        if (e.type === 'arrive' || e.type === 'back') d.here = true;
        if (e.type === 'leave') d.here = false;
      },
    });
    host.ready(null);
    const state = () => host.state({ on: d.on, locked: d.locked, me, devices: [other] }, now);
    return Object.assign(d, { host, state });
  };
  const a = make(A, { id: B, name: 'Linux laptop' });
  const b = make(B, { id: A, name: 'Mac' });
  const run = async (ms: number) => {
    for (let t = 0; t < ms; t += 100) {
      now += 100;
      if ((now / 100) % 10 === 0) for (const d of [a, b]) d.state();
      for (const d of [a, b]) if (d.here) d.host.tick(now);
      await Promise.resolve();
      for (const [to, from, m] of queue.splice(0)) (to === A ? a : b).host.message(from, m, now);
    }
  };
  await run(2000);
  return { a, b, run, summon: (d: typeof a) => d.host.summon(now) };
}

describe('travelling, in the companion', () => {
  it('goes when asked, and comes back when summoned, ticking once a second while away', async () => {
    const { a, b, run, summon } = await two();
    summon(a);
    expect(a.here).toBe(true);
    await run(1000);
    expect(a.host.request('go to the laptop')).toEqual({ text: 'Off to the Linux laptop.', no: false });
    await run(4000);
    expect([a.here, b.here]).toEqual([false, true]);
    summon(a);
    await run(4000);
    expect([a.here, b.here]).toEqual([true, false]);
  });

  it('carries a message, and says why when it can’t', async () => {
    const { a, b, run, summon } = await two();
    summon(a);
    b.locked = true;
    await run(6000);
    expect(a.host.request('go to the laptop')).toEqual({ text: 'The Linux laptop is locked.', no: true });
    expect(a.host.request('tell the laptop: back up the photos')?.text).toMatch(/is locked.*when it can/);
    expect(a.host.waiting).toHaveLength(1);
    b.locked = false;
    await run(16_000);
    expect(b.host.unread.map((n) => n.text)).toEqual(['back up the photos']);
    b.host.read();
    expect(b.host.unread).toEqual([]);
  });

  it('confirms a message only once it is saved: until then the sender keeps it', async () => {
    const { a, b, run, summon } = await two();
    summon(a);
    await run(500);
    b.fails = true;
    a.host.request('tell the laptop: hi');
    await run(20_000);
    expect(b.disk).toBeNull();
    expect(a.disk).toContain('hi');
    expect(JSON.parse(a.disk!).waiting).toHaveLength(1);
  });

  it('leaves everything else to Mote', async () => {
    const { a, summon } = await two();
    summon(a);
    for (const t of ['go to sleep', 'tell me a joke', 'what time is it']) expect(a.host.request(t)).toBeNull();
  });

  it('without a connection there is nothing to ask; when it opens, a Mote that is out is known', async () => {
    const { a, b, run } = await two();
    a.on = b.on = false;
    await run(1100);
    expect(a.host.linked).toBe(false);
    expect(a.host.request('go to the laptop')).toBeNull();
    a.here = true;
    a.on = b.on = true;
    await run(3000);
    expect(a.host.request('go to the laptop')).toMatchObject({ no: false });
    await run(4000);
    expect([a.here, b.here]).toEqual([false, true]);
  });

  it('put away, it stays unvisited across a lost connection', async () => {
    const { a, b, run, summon } = await two();
    summon(b);
    b.host.dismiss();
    b.here = false;
    b.on = false;
    await run(1100);
    b.on = true;
    summon(a);
    await run(5000);
    expect(a.host.request('go to the laptop')).toMatchObject({ no: true });
  });

  it('checks what the shell and other devices say', async () => {
    expect(parseTravelState(null)).toBeNull();
    expect(parseTravelState({ on: true, me: 'x', devices: [] })).toMatchObject({ on: false, me: null });
    expect(parseTravelState({ on: true, me: A, devices: [null, { id: '../', name: 'x' }, { id: B, name: 'ok', key: 'k' }] })?.devices).toEqual([{ id: B, name: 'ok' }]);
    const { a } = await two();
    for (const m of ['{', 'null', 7, '{"v":1,"t":"depart"}']) a.host.message(B, m, 0);
    expect(a.events).toEqual([]);
  });

  it('device names: the whole name, or a word only one of them has', () => {
    const p = placesFrom([{ id: '1', name: 'Work Mac' }, { id: '2', name: 'Old Mac' }, { id: '3', name: 'Linux laptop' }]);
    expect(p.map((x) => x.names)).toEqual([['work mac'], ['old mac', 'old'], ['linux laptop', 'linux', 'laptop']]);
  });
});
