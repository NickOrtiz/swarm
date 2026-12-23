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
    const d = { here: false, blocked: null as Block | null, busy: false, locked: false, on: true, events: [] as TravelEvent[], disk: null as string | null, fails: false, shares: false, reminders: false, dark: false, memory: false, knows: new Set<string>(), sentMemory: 0, idle: null as number | null, told: [] as string[], reminded: [] as number[] };
    const host = new TravelHost({
      send: (to, m) => {
        if (m.includes('"t":"memory"')) d.sentMemory++;
        queue.push([to, me, m]);
      },
      memory: { state: () => [...d.knows].sort().join(), merge: (s) => (s.split(',').forEach((x) => x && d.knows.add(x)), true) },
      save: async (s) => {
        if (d.fails) throw new Error('disk full');
        d.disk = s;
      },
      newId: () => `n${n++}`,
      leaveMs: 1300,
      blocked: () => d.blocked,
      busy: () => d.busy,
      here: () => d.here,
      news: (e, machine) => void d.told.push(`${e.type} ${e.project} ${machine ? `${machine.name}${machine.here ? ' (here)' : ''}` : '-'}`),
      unseen: () => d.dark,
      comeOut: () => host.summon(now),
      remind: (due, from) => void d.told.push(...due.map((r) => `${r.text} (${from ?? 'here'})`)),
      reminded: (ids) => void d.reminded.push(...ids),
      on: (e) => {
        d.events.push(e);
        if (e.type === 'arrive' || e.type === 'back') d.here = true;
        if (e.type === 'leave') d.here = false;
      },
    });
    host.ready(null);
    const state = () => host.state({ on: d.on, locked: d.locked, me, name: other.name === 'Mac' ? 'Linux laptop' : 'Mac', news: d.shares, reminders: d.reminders, memory: d.memory, own: d.idle !== null, idle: d.idle, devices: [other] }, now);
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
  return { a, b, run, now: () => now, summon: (d: typeof a) => d.host.summon(now) };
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

  it('Claude Code updates: told where Mote is, only when both devices share them', async () => {
    const claude = (d: { host: TravelHost }, type: 'completed' | 'approval', session = 's1') => d.host.event({ source: 'claude-code', type, session, project: 'SWARM' }, now());
    const { a, b, run, now, summon } = await two();
    summon(b);
    await run(3000);
    claude(a, 'completed');
    expect(a.told).toEqual(['completed SWARM -']); // not shared: here, as always
    a.shares = true;
    await run(6000);
    claude(a, 'completed', 's2');
    await run(6000);
    expect(b.told).toEqual([]); // the other one isn't sharing: kept, until Mote is here
    b.shares = true;
    await run(6000);
    expect(b.told).toEqual(['completed SWARM Mac']);
    expect(a.told).toHaveLength(1);
    claude(b, 'completed', 's3');
    await run(3000);
    expect(b.told.at(-1)).toBe('completed SWARM Linux laptop (here)');
    // Sharing off with something waiting: told here after all.
    b.on = false;
    await run(20_000);
    claude(a, 'approval', 's4');
    a.shares = false;
    await run(2000);
    expect(a.told.at(-1)).toBe('approval SWARM Mac (here)');
  });

  it('what needs you brings Mote to you; what is done waits', async () => {
    const { a, b, run, now, summon } = await two();
    a.shares = b.shares = true;
    summon(a);
    a.idle = 300;
    b.idle = 0;
    await run(6000);
    a.host.event({ source: 'claude-code', type: 'completed', session: 's1', project: 'SWARM' }, now());
    await run(10_000);
    expect([a.here, a.told, b.told]).toEqual([true, [], []]);
    a.host.event({ source: 'claude-code', type: 'approval', session: 's2', project: 'blog' }, now());
    await run(12_000);
    expect([a.here, b.here]).toEqual([false, true]);
    expect(a.told).toEqual([]);
    expect(b.told.sort()).toEqual(['approval blog Mac', 'completed SWARM Mac']);
  });

  it('a reminder is told where Mote is, only when both devices share them; you being here calls Mote back', async () => {
    const { a, b, run, now, summon } = await two();
    const due = (id: number, text: string) => a.host.remindersDue([{ id, at: now(), text }], now());
    summon(b);
    a.reminders = b.reminders = true;
    await run(6000);
    due(1, 'stretch');
    await run(3000);
    expect([a.told, b.told, a.reminded, b.here]).toEqual([[], ['stretch (Mac)'], [1], true]);
    b.reminders = false;
    await run(6000);
    due(2, 'tea');
    await run(4000);
    expect([a.told, b.told.length, a.reminded, a.here, b.here]).toEqual([['tea (here)'], 1, [1, 2], true, false]);
    b.reminders = true;
    summon(b);
    a.idle = 5;
    await run(6000);
    due(3, 'call');
    await run(4000);
    expect([a.told.at(-1), a.here]).toEqual(['call (here)', true]);
  });

  it('a dark screen is no place for a reminder: shown at home instead, or kept until the screen is on', async () => {
    const { a, b, run, now, summon } = await two();
    a.reminders = b.reminders = true;
    summon(b);
    b.dark = true;
    await run(6000);
    a.host.remindersDue([{ id: 1, at: now(), text: 'stretch' }], now());
    await run(16_000);
    expect([a.told, b.told, a.reminded]).toEqual([['stretch (here)'], [], [1]]);
    a.dark = true;
    a.host.remindersDue([{ id: 2, at: now(), text: 'tea' }], now());
    await run(20_000);
    expect(a.told).toHaveLength(1);
    a.dark = false;
    await run(1000);
    expect(a.told.at(-1)).toBe('tea (here)');
  });

  it('a reminder on a computer you left goes to you, with Mote, even with its screen locked', async () => {
    const { a, b, run, now, summon } = await two();
    a.reminders = b.reminders = true;
    summon(a);
    a.idle = 300;
    b.idle = 0;
    a.locked = true;
    await run(6000);
    a.host.remindersDue([{ id: 1, at: now(), text: 'stretch' }], now());
    await run(8000);
    expect([a.here, b.here, a.told, b.told, a.reminded]).toEqual([false, true, [], ['stretch (Mac)'], [1]]);
  });

  it('what it remembers becomes the same on both, only when both share it, without chatter', async () => {
    const { a, b, run } = await two();
    a.knows.add('x');
    b.knows.add('y');
    a.memory = true;
    await run(10_000);
    expect([a.sentMemory, b.sentMemory, b.knows.has('x')]).toEqual([0, 0, false]);
    b.memory = true;
    await run(12_000);
    expect([[...a.knows].sort(), [...b.knows].sort()]).toEqual([['x', 'y'], ['x', 'y']]);
    const sent = a.sentMemory + b.sentMemory;
    await run(120_000);
    expect(a.sentMemory + b.sentMemory).toBe(sent);
    b.on = false;
    a.knows.add('z');
    await run(60_000);
    b.on = true;
    await run(25_000);
    expect(b.knows.has('z')).toBe(true);
  });

  it('device names: the whole name, or a word only one of them has', () => {
    const p = placesFrom([{ id: '1', name: 'Work Mac' }, { id: '2', name: 'Old Mac' }, { id: '3', name: 'Linux laptop' }]);
    expect(p.map((x) => x.names)).toEqual([['work mac'], ['old mac', 'old'], ['linux laptop', 'linux', 'laptop']]);
  });
});
