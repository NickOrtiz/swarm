import { describe, expect, it } from 'vitest';
import { GIVE_UP_MS, parseReminderMessage, ReminderRelay, type DueReminder, type ReminderMessage } from '../src/travel';

const R = (id: number, text = `r${id}`): DueReminder => ({ id, at: 1_800_000_000_000, text });

/** Two devices with one character between them. As the shell does, each repeats what's due every 5 s until it's done. */
function net() {
  let now = 1_800_000_000_000;
  let n = 0;
  const w = { at: 'a' as string | null, moving: false, owner: null as string | null, welcome: false, locked: '', lost: (_m: ReminderMessage) => false, trips: 0 };
  const queue: Array<[string, string, ReminderMessage]> = [];
  const make = (id: string, other: string) => {
    const d = { list: [] as DueReminder[], shown: [] as string[], outs: 0, relay: null as unknown as ReminderRelay };
    d.relay = new ReminderRelay({
      newId: () => `m${n++}`,
      send: (to, m) => void (w.lost(m) || queue.push([to, id, m])),
      place: () => (w.moving ? 'moving' : w.at === id ? 'here' : 'away'),
      locked: () => w.locked === id,
      attended: () => w.owner === id,
      holder: () => (w.at === other && !w.moving && w.locked !== other ? other : null),
      seekOwner: () => {
        if (!w.welcome || w.owner === id) return false;
        w.trips++;
        w.moving = true;
        setTimeoutAt(now + 2000, () => ((w.moving = false), (w.at = other)));
        return true;
      },
      comeOut: () => (d.outs++, (w.at = id)),
      show: (due, from) => void d.shown.push(...due.map((r) => `${r.text}${from ? ` from ${from}` : ''}`)),
      done: (ids) => (d.list = d.list.filter((r) => !ids.includes(r.id))),
    });
    return d;
  };
  const later: Array<[number, () => void]> = [];
  const setTimeoutAt = (at: number, f: () => void) => later.push([at, f]);
  const all = { a: make('a', 'b'), b: make('b', 'a') };
  const run = (ms: number) => {
    for (let t = 0; t < ms; t += 250) {
      now += 250;
      for (const x of later.splice(0)) x[0] <= now ? x[1]() : later.push(x);
      for (const d of Object.values(all)) {
        if (now % 5000 === 0 && d.list.length) d.relay.due([...d.list], now);
        d.relay.update(now);
      }
      for (const [to, from, m] of queue.splice(0)) all[to as 'a' | 'b'].relay.receive(from, parseReminderMessage(JSON.parse(JSON.stringify(m)))!);
    }
  };
  return { ...all, w, run };
}

describe('reminders, shown where the character is', () => {
  it('shown on the other device, then gone from its own list', () => {
    const { a, b, run } = net();
    b.list = [R(1), R(2)];
    run(8000);
    expect(a.shown).toEqual(['r1 from b', 'r2 from b']);
    expect([b.shown, b.list, b.outs]).toEqual([[], [], 0]);
    run(60_000);
    expect(a.shown).toHaveLength(2);
  });

  it('a lost message is repeated; a lost answer doesn’t show it twice there', () => {
    for (const lose of ['remind', 'reminded']) {
      const { a, b, w, run } = net();
      let first = true;
      w.lost = (m) => m.t === lose && first && !(first = false);
      b.list = [R(1)];
      run(20_000);
      expect([a.shown, b.shown, b.list]).toEqual([['r1 from b'], [], []]);
    }
  });

  it('never confirmed: shown at home, and not before it had a fair chance', () => {
    const { b, w, run } = net();
    w.lost = () => true;
    b.list = [R(1)];
    run(5000);
    run(GIVE_UP_MS - 1000);
    expect(b.shown).toEqual([]);
    run(3000);
    expect([b.shown, b.list, w.at]).toEqual([['r1'], [], 'b']);
  });

  it('with the owner at the device it was set on, it calls the character there as before', () => {
    const { a, b, w, run } = net();
    w.owner = 'b';
    b.list = [R(1)];
    run(8000);
    expect([a.shown, b.shown, b.outs]).toEqual([[], ['r1'], 1]);
  });

  it('here with the owner elsewhere: the character goes to them, once, and tells them there', () => {
    const { a, b, w, run } = net();
    w.welcome = true;
    w.owner = 'b';
    a.list = [R(1)];
    run(12_000);
    expect([a.shown, b.shown, w.trips, a.outs]).toEqual([[], ['r1 from a'], 1, 0]);
  });

  it('behind a locked screen: told where the character is, otherwise it waits', () => {
    const { a, b, w, run } = net();
    w.locked = 'b';
    b.list = [R(1)];
    run(8000);
    expect(a.shown).toEqual(['r1 from b']);
    w.at = null;
    b.list = [R(2)];
    run(30_000);
    expect([b.shown, b.list.length, b.outs]).toEqual([[], 1, 0]);
    w.locked = '';
    run(6000);
    expect(b.shown).toEqual(['r2']);
  });

  it('nobody is looking where the character is: shown at home', () => {
    const { a, b, w, run } = net();
    w.locked = 'a';
    b.list = [R(1)];
    run(8000);
    expect([a.shown, b.shown]).toEqual([[], ['r1']]);
  });

  it('cancelled while it waits, it is not told', () => {
    const { a, b, w, run } = net();
    w.moving = true;
    b.list = [R(1), R(2)];
    run(6000);
    b.list = [R(2)];
    run(5000);
    w.moving = false;
    run(3000);
    expect(a.shown).toEqual(['r2 from b']);
  });

  it('checks what other devices say, and takes only text', () => {
    const ok = { v: 1, t: 'remind', id: 'x', items: [{ id: 1, at: 5, text: 'a\u202eb', run: 'rm' }] };
    expect(parseReminderMessage(ok)).toEqual({ v: 1, t: 'remind', id: 'x', items: [{ id: 1, at: 5, text: 'a b' }] });
    for (const items of [[], [null], [{ id: 1, at: 5, text: '' }], [{ id: -1, at: 5, text: 'x' }], [{ id: 1, at: 5, text: 'x'.repeat(201) }], Array(11).fill(R(1))]) expect(parseReminderMessage({ ...ok, items })).toBeNull();
    expect(parseReminderMessage({ v: 1, t: 'reminded', id: '../' })).toBeNull();
  });
});
