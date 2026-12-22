import { describe, expect, it } from 'vitest';
import { createRng } from '../src/core';
import { cleanNote, parseTravelMessage, parseTravelRequest, SimNetwork, Traveler, type Block, type TravelEvent } from '../src/travel';

const STEP = 50;
const START = 1_800_000_000_000;

/** Several devices on a pretend network, stepped together. */
function fleet(ids: string[], opts: { lost?: () => boolean; delayMs?: () => number; clockOff?: Record<string, number> } = {}) {
  let now = START;
  let n = 0;
  const blocked: Record<string, Block | null> = {};
  const busy: Record<string, boolean> = {};
  const events: Array<{ at: string } & TravelEvent> = [];
  const dev: Record<string, Traveler> = {};
  const net = new SimNetwork((to, from, m) => dev[to]!.receive(from, m), opts.delayMs, opts.lost);
  const disk: Record<string, string> = {};
  /** Start a device's half, from what it saved. */
  const boot = (id: string) => {
    dev[id] = new Traveler({
      id,
      peers: ids.filter((x) => x !== id),
      send: (to, m) => net.send(now, id, to, m),
      newId: () => `${id}-${n++}`,
      leaveMs: 1000,
      blocked: () => blocked[id] ?? null,
      busy: () => busy[id] ?? false,
      on: (e) => void events.push({ at: id, ...e }),
      restore: disk[id] ?? null,
      saved: (s) => void (disk[id] = s),
    });
  };
  ids.forEach(boot);
  const shown = () => ids.filter((id) => dev[id]!.here);
  const run = (ms: number, each?: () => void) => {
    for (let t = 0; t < ms; t += STEP) {
      now += STEP;
      for (const id of ids) dev[id]!.update(now + (opts.clockOff?.[id] ?? 0));
      net.update(now);
      each?.();
    }
  };
  const notes = (id: string) => events.flatMap((e) => (e.at === id && (e.type === 'arrive' || e.type === 'notes') ? e.notes.map((x) => x.text) : []));
  run(3000);
  return { dev, net, run, shown, events, notes, blocked, busy, disk, boot };
}

describe('one Mote between connected devices', () => {
  it('summoning it elsewhere moves it, and never shows two', () => {
    const f = fleet(['mac', 'laptop']);
    f.dev.mac!.summon();
    f.run(500);
    expect(f.shown()).toEqual(['mac']);
    f.dev.laptop!.summon();
    f.run(4000, () => expect(f.shown().length).toBeLessThanOrEqual(1));
    expect(f.shown()).toEqual(['laptop']);
    expect(f.events.filter((e) => e.type === 'leave')).toMatchObject([{ at: 'mac', to: 'laptop' }]);
    expect(f.events.at(-1)).toMatchObject({ at: 'laptop', type: 'arrive', from: 'mac' });
  });

  it('goes where it is told, or stays and says why not', () => {
    const f = fleet(['mac', 'laptop']);
    f.dev.mac!.summon();
    f.run(200);
    expect(f.dev.mac!.go('laptop')).toBeNull();
    f.run(4000);
    expect(f.shown()).toEqual(['laptop']);
    for (const why of ['locked', 'asleep', 'quiet', 'focus', 'stopped'] as const) {
      f.blocked.mac = why;
      f.dev.mac!.changed();
      f.run(200);
      expect(f.dev.laptop!.go('mac')).toBe(why);
    }
    expect(f.dev.laptop!.go('phone')).toBe('unknown');
    expect(f.dev.mac!.go('laptop')).toBe('not-here');
    expect(f.shown()).toEqual(['laptop']);
  });

  it("doesn't visit a device it was dismissed from, until it's summoned there", () => {
    const f = fleet(['mac', 'laptop']);
    f.dev.mac!.summon();
    f.run(200);
    f.dev.mac!.dismiss();
    f.dev.laptop!.summon();
    f.run(2000);
    expect(f.dev.laptop!.go('mac')).toBe('dismissed');
    f.dev.mac!.summon();
    f.run(4000);
    expect(f.shown()).toEqual(['mac']);
    expect(f.dev.mac!.go('laptop')).toBeNull();
  });

  it('a device that locks after saying yes turns it away, and it comes back', () => {
    const f = fleet(['mac', 'laptop']);
    f.dev.mac!.summon();
    f.run(200);
    f.dev.mac!.go('laptop');
    f.run(400);
    f.blocked.laptop = 'locked';
    f.run(3000);
    expect(f.shown()).toEqual(['mac']);
    expect(f.events.at(-1)).toMatchObject({ at: 'mac', type: 'back', from: 'laptop', why: 'locked' });
  });

  it('summoned on two devices at once: one of them keeps it', () => {
    const f = fleet(['mac', 'laptop']);
    f.dev.mac!.summon();
    f.dev.laptop!.summon();
    f.run(4000);
    expect(f.shown()).toHaveLength(1);
  });
});

describe('losing touch', () => {
  it('each device works alone, and the one used last keeps it afterwards', () => {
    const f = fleet(['mac', 'laptop']);
    f.dev.mac!.summon();
    f.run(500);
    f.net.setCut('laptop', true);
    f.run(6000);
    expect(f.dev.mac!.go('laptop')).toBe('out-of-touch');
    f.dev.laptop!.summon();
    f.run(500);
    expect(f.shown()).toEqual(['mac', 'laptop']);
    f.dev.mac!.used();
    f.net.setCut('laptop', false);
    f.run(4000);
    expect(f.shown()).toEqual(['mac']);
  });

  it('comes back when nothing is heard of its arrival', () => {
    const f = fleet(['mac', 'laptop']);
    f.dev.mac!.summon();
    f.run(200);
    f.dev.mac!.go('laptop');
    f.run(400); // agreed, and leaving
    f.net.setCut('laptop', true);
    f.run(6000);
    expect(f.shown()).toEqual(['mac']);
    expect(f.events.at(-1)).toMatchObject({ at: 'mac', type: 'back' });
  });

  it('a summons nobody answers still brings it out', () => {
    const f = fleet(['mac', 'laptop']);
    f.dev.mac!.summon();
    f.run(200);
    f.net.setCut('mac', true);
    f.dev.laptop!.summon();
    f.run(1500);
    expect(f.dev.laptop!.here).toBe(true);
  });

  it('a wrong clock on one device does not trap it there', () => {
    const f = fleet(['mac', 'laptop'], { clockOff: { laptop: 86_400_000 } });
    f.dev.laptop!.summon();
    f.run(500);
    f.dev.mac!.summon();
    f.run(4000);
    expect(f.shown()).toEqual(['mac']);
    f.run(10_000);
    expect(f.shown()).toEqual(['mac']);
  });

  it('switched off, it neither listens nor sends', () => {
    const f = fleet(['mac', 'laptop']);
    f.dev.mac!.summon();
    f.run(200);
    f.dev.mac!.setOpen(false);
    f.run(200);
    expect(f.shown()).toEqual([]);
    expect(f.dev.laptop!.others()[0]!.here).toBe(false);
    f.run(6000);
    expect(f.dev.laptop!.others()[0]!.inTouch).toBe(false);
    expect(f.dev.mac!.others()[0]!.inTouch).toBe(false);
  });

  it.each([1, 2, 3, 4, 5, 6, 7, 8])('always settles to exactly one, whatever happened (seed %i)', (seed) => {
    const rng = createRng(seed);
    let bad = true;
    const ids = ['mac', 'laptop', 'phone'];
    const f = fleet(ids, { lost: () => bad && rng.next() < 0.3, delayMs: () => 20 + rng.next() * 600 });
    f.dev.mac!.summon();
    for (let i = 0; i < 60; i++) {
      const id = ids[Math.floor(rng.next() * 3)]!;
      const to = ids[Math.floor(rng.next() * 3)]!;
      const what = rng.next();
      if (what < 0.35) f.dev[id]!.summon();
      else if (what < 0.6) f.dev[id]!.go(to);
      else if (what < 0.75) f.dev[id]!.tell(to, `note ${i}`);
      else if (what < 0.85) f.net.setCut(id, !f.net.isCut(id));
      else if (what < 0.92) f.boot(id);
      else f.dev[id]!.used();
      f.run(rng.next() * 3000);
    }
    bad = false;
    for (const id of ids) f.net.setCut(id, false);
    f.run(20_000);
    f.dev.laptop!.summon();
    f.run(6000);
    // Waiting messages may still send it travelling; once they're gone it is in one place.
    f.run(60_000);
    expect(f.shown()).toHaveLength(1);
    for (const id of ids) {
      const seen = f.notes(id);
      expect(new Set(seen).size).toBe(seen.length); // never shown twice
    }
  });
});

describe('carrying a message', () => {
  it('takes it along, shows it there, and stays', () => {
    const f = fleet(['mac', 'laptop']);
    f.dev.mac!.summon();
    f.run(200);
    expect(f.dev.mac!.tell('laptop', 'back up the photos')).toMatchObject({ ok: true, going: true });
    f.run(4000);
    expect(f.notes('laptop')).toEqual(['back up the photos']);
    expect(f.events.find((e) => e.type === 'leave')).toMatchObject({ carrying: true });
    expect(f.dev.mac!.waiting).toEqual([]);
    f.run(20_000);
    expect(f.shown()).toEqual(['laptop']);
  });

  it('waits for a device that is locked, and while the owner is using Mote; can be taken back', () => {
    const f = fleet(['mac', 'laptop']);
    f.blocked.laptop = 'locked';
    f.dev.mac!.summon();
    f.run(2000);
    expect(f.dev.mac!.tell('laptop', 'one')).toMatchObject({ ok: true, going: false, why: 'locked' });
    f.dev.mac!.tell('laptop', 'two');
    expect(f.dev.mac!.waiting).toHaveLength(2);
    expect(f.dev.mac!.cancelNote(f.dev.mac!.waiting[0]!.id)).toBe(true);
    f.busy.mac = true;
    f.blocked.laptop = null;
    f.run(15_000);
    expect(f.shown()).toEqual(['mac']);
    f.busy.mac = false;
    f.run(5000);
    expect(f.notes('laptop')).toEqual(['two']);
  });

  it('a lost answer never shows it twice', () => {
    const f = fleet(['mac', 'laptop']);
    f.dev.mac!.summon();
    f.run(200);
    f.dev.mac!.tell('laptop', 'once');
    f.run(1200); // left, message on its way
    f.net.loseNext(1); // the "arrived"
    f.run(20_000);
    expect(f.notes('laptop')).toEqual(['once']);
    expect(f.dev.mac!.waiting).toEqual([]);
    expect(f.shown()).toEqual(['laptop']);
  });

  it('only from where Mote is, and only plain text of a sensible length', () => {
    const f = fleet(['mac', 'laptop']);
    expect(f.dev.mac!.tell('laptop', 'x')).toEqual({ ok: false, error: 'not-here' });
    f.dev.mac!.summon();
    expect(f.dev.mac!.tell('laptop', '   ')).toEqual({ ok: false, error: 'text' });
    expect(f.dev.mac!.tell('laptop', 'x'.repeat(501))).toEqual({ ok: false, error: 'text' });
    expect(cleanNote('a\u202eb\u0007c')).toBe('a b c');
  });
});

describe('restarting', () => {
  it('keeps waiting messages, and delivers them later', () => {
    const f = fleet(['mac', 'laptop']);
    f.blocked.laptop = 'locked';
    f.dev.mac!.summon();
    f.run(2000);
    f.dev.mac!.tell('laptop', 'one');
    f.dev.mac!.tell('laptop', 'two');
    f.dev.mac!.cancelNote(f.dev.mac!.waiting[0]!.id);
    f.boot('mac');
    expect(f.dev.mac!.waiting.map((n) => n.text)).toEqual(['two']);
    f.blocked.laptop = null;
    f.dev.mac!.summon();
    f.run(8000);
    expect(f.notes('laptop')).toEqual(['two']);
    f.boot('mac');
    expect(f.dev.mac!.waiting).toEqual([]);
  });

  it('the sender restarting mid-trip loses nothing and repeats nothing', () => {
    const f = fleet(['mac', 'laptop']);
    f.dev.mac!.summon();
    f.run(200);
    f.dev.mac!.tell('laptop', 'once');
    f.run(1200); // on its way: not confirmed yet
    f.boot('mac');
    f.run(3000);
    f.dev.mac!.summon();
    f.run(20_000);
    expect(f.notes('laptop')).toEqual(['once']);
    expect(f.dev.mac!.waiting).toEqual([]);
  });

  it('keeps what was brought until the owner has seen it, and knows it again', () => {
    const f = fleet(['mac', 'laptop']);
    f.dev.mac!.summon();
    f.run(200);
    f.dev.mac!.tell('laptop', 'hi');
    f.run(4000);
    f.boot('laptop');
    expect(f.dev.laptop!.unread.map((n) => n.text)).toEqual(['hi']);
    f.dev.laptop!.read();
    f.boot('laptop');
    expect(f.dev.laptop!.unread).toEqual([]);
  });

  it('starts afresh from something unreadable, and drops bad entries', () => {
    for (const bad of ['', '{', '[]', 'null', '{"v":2}', '{"v":1,"waiting":7,"got":{},"at":"x"}']) {
      const f = fleet(['mac', 'laptop']);
      f.disk.mac = bad;
      f.boot('mac');
      f.dev.mac!.summon();
      f.run(500);
      expect(f.shown()).toEqual(['mac']);
    }
    const f = fleet(['mac', 'laptop']);
    f.disk.mac = JSON.stringify({ v: 1, waiting: [{ id: 'a', to: 'laptop', text: 'ok' }, { id: 'b', to: 'gone', text: 'x' }, { id: '../', to: 'laptop', text: 'x' }, null] });
    f.boot('mac');
    expect(f.dev.mac!.waiting).toEqual([{ id: 'a', to: 'laptop', text: 'ok' }]);
  });
});

describe('what is received is not trusted', () => {
  it('refuses anything malformed and drops unknown fields', () => {
    const good = { v: 1, t: 'depart', trip: 'a-1', at: 5, notes: [{ id: 'n', text: 'hi', run: 'rm' }], open: 'x' };
    expect(parseTravelMessage(good)).toEqual({ v: 1, t: 'depart', trip: 'a-1', at: 5, notes: [{ id: 'n', text: 'hi' }] });
    for (const bad of [null, 'hello', [], {}, { ...good, v: 2 }, { ...good, t: 'run' }, { ...good, trip: '../x' }, { ...good, at: -1 }, { ...good, at: NaN }, { ...good, at: 1e300 }, { ...good, notes: 'hi' }, { ...good, notes: [null] }, { ...good, notes: Array(6).fill({ id: 'n', text: 'hi' }) }, { v: 1, t: 'hello', here: 1, at: 1, blocked: null }, { v: 1, t: 'hello', here: true, at: 1, blocked: 'run' }]) {
      expect(parseTravelMessage(bad)).toBeNull();
    }
  });

  it('a departure it never agreed to is turned away', () => {
    const f = fleet(['mac', 'laptop']);
    f.dev.laptop!.receive('mac', { v: 1, t: 'depart', trip: 'zz', at: START, notes: [{ id: 'n', text: 'hi' }] });
    f.dev.laptop!.receive('stranger', { v: 1, t: 'offer', trip: 'zz' });
    expect(f.dev.laptop!.here).toBe(false);
    expect(f.events).toEqual([]);
  });
});

describe('how you ask', () => {
  const places = [
    { id: 'a', names: ['laptop', 'linux', 'linux laptop'] },
    { id: 'b', names: ['mac'] },
  ];
  it.each([
    ['go to the laptop', { kind: 'go', to: 'a' }],
    ['Mote, please hop over to my Mac!', { kind: 'go', to: 'b' }],
    ['tell the laptop: back up the photos', { kind: 'tell', to: 'a', text: 'back up the photos' }],
    ['tell the linux laptop to back up', { kind: 'tell', to: 'a', text: 'back up' }],
    ['tell mac that dinner is ready', { kind: 'tell', to: 'b', text: 'dinner is ready' }],
    ['go to sleep', null],
    ['tell me a joke', null],
    ['tell the machine: hi', null],
    ['tell the laptop', null],
  ])('%s', (text, want) => expect(parseTravelRequest(text, places)).toEqual(want));
});
