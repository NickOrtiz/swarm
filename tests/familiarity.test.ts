import { describe, expect, it } from 'vitest';
import { World } from '../src/app/world';
import { DEFAULT_TUNING, MOTE } from '../src/characters/mote';
import { createRng, DEFAULT_AUTONOMY, HabitMemory, scoreHabits } from '../src/core';
import { dayOf, daysTogether, describeFamiliarity, fresh, GREET_AFTER_MS, greets, interacted, interactionsOf, KEPT_DAYS, KEPT_MET, merge, met, parseFamiliarity, parseShared, type Familiarity, type Pastime } from '../src/familiarity';

const day = (n: number, hour = 12) => new Date(2026, 0, 1 + n, hour);
const play = (f: Familiarity, from: number, count: number, what: Pastime, on = 'mac') => Array.from({ length: count }, (_, i) => from + i).reduce((x, n) => interacted(x, day(n), on, what), f);

describe('familiarity: counts and dates', () => {
  it('a favourite is earned over days, not in one long afternoon', () => {
    let f = fresh();
    for (let i = 0; i < 50; i++) f = interacted(f, day(0), 'mac', 'ball');
    expect([f.favourite, interactionsOf(f), f.days.length]).toEqual([null, 50, 1]);
    f = play(f, 1, 2, 'ball');
    expect(f.favourite).toBeNull();
    expect(play(f, 3, 1, 'ball').favourite).toBe('ball');
  });

  it('changes only when something else is clearly ahead', () => {
    let f = play(play(fresh(), 0, 4, 'ball'), 4, 5, 'calm');
    expect(f.favourite).toBe('ball');
    f = play(f, 9, 1, 'calm');
    expect(f.favourite).toBe('calm');
  });

  it('being away costs nothing, and only a long gap earns a greeting', () => {
    const f = met(play(fresh(), 0, 5, 'ball'), day(5));
    const later = met(f, day(400));
    expect({ ...later, lastSeen: 0, met: [] }).toEqual({ ...f, lastSeen: 0, met: [] });
    expect(daysTogether(later)).toBe(daysTogether(f) + 1);
    expect(greets(fresh(), day(0))).toBe(false); // never met: nothing to come back to
    expect(greets(f, new Date(day(5).getTime() + GREET_AFTER_MS - 1))).toBe(false);
    expect(greets(f, new Date(day(5).getTime() + GREET_AFTER_MS))).toBe(true);
  });

  it('survives being saved; what is damaged starts over, what is unknown is dropped', () => {
    const f = { ...play(met(fresh(), day(0)), 0, KEPT_DAYS + 9, 'lively'), habits: { ball: 5 } };
    expect(f.days).toHaveLength(KEPT_DAYS);
    expect(parseFamiliarity(JSON.stringify(f))).toEqual(f);
    for (const bad of [null, '', '{', '[]', '7', '{"v":3,"lastSeen":5}']) expect(parseFamiliarity(bad)).toEqual(fresh());
    const odd = { ...f, interactions: { mac: -1 }, favourite: 'you', days: [{ day: 'x', played: ['ball'] }, { day: '2026-01-02', played: ['ball', 'app'] }, null], habits: { 'Mail.app': 5, ball: 'x' }, secret: 'text' };
    expect(parseFamiliarity(JSON.stringify(odd))).toEqual({ ...f, interactions: {}, favourite: null, days: [{ day: '2026-01-02', played: ['ball'] }], habits: {} });
  });

  it('says everything it keeps, in words', () => {
    expect(describeFamiliarity(fresh(), dayOf)).toEqual(['Nothing yet.']);
    const said = describeFamiliarity({ ...play(fresh(), 0, 5, 'ball'), habits: { ball: 1 } }, dayOf).join(' ');
    expect(said).toBe('Last with you: 2026-01-05. 5 days together. You did something with it about 5 times. Of the last 5 days with play: playing catch on 5. Its favourite: playing catch. When it last did each of 1 thing it does by itself, so it doesn’t repeat them.');
  });
});

describe('familiarity, on two devices', () => {
  it('a day on both counts once; what was done on each is added up', () => {
    const mac = play(fresh(), 0, 3, 'ball');
    const laptop = play(fresh(), 2, 3, 'ball', 'laptop');
    const both = merge(mac, laptop);
    expect([daysTogether(both), interactionsOf(both), both.days.length]).toEqual([5, 6, 5]);
    expect([mac.favourite, laptop.favourite, both.favourite]).toEqual([null, null, 'ball']); // earned together
    expect(both.lastSeen).toBe(laptop.lastSeen);
  });

  it('forgetting wins over anything older, and new things count again', () => {
    const old = play(fresh(), 0, 9, 'calm');
    const gone = fresh(day(9).getTime());
    expect(merge(old, gone)).toEqual(gone);
    expect(merge(gone, old)).toEqual(gone);
    const again = interacted(gone, day(10), 'mac', 'ball');
    expect(merge(again, gone)).toEqual(again);
    expect(merge(again, old)).toEqual(again);
  });

  it('whatever happens on each, in whatever order they merge, they end up the same', () => {
    for (let seed = 1; seed <= 150; seed++) {
      const rng = createRng(seed);
      const pick = (n: number) => Math.floor(rng.next() * n);
      const d = [fresh(), fresh()];
      let n = 0;
      for (let k = 0; k < 160; k++) {
        n += pick(3) ? 0 : 1 + pick(2);
        const x = pick(2);
        const what = (['ball', 'lively', 'calm', undefined] as const)[pick(4)];
        d[x] = interacted(d[x]!, day(n, 8 + pick(12)), `d${x}`, what);
        if (!pick(9)) d[x] = merge(d[x]!, { ...d[x]!, habits: { ball: day(n).getTime() } });
        if (!pick(120)) d[x] = fresh(Math.max(day(n).getTime(), d[x]!.epoch + 1));
        if (!pick(6)) d[x] = merge(d[x]!, parseShared(JSON.stringify(d[1 - x]), day(n, 23).getTime())!);
      }
      const [a, b] = d as [Familiarity, Familiarity];
      const ab = JSON.stringify(merge(a, b));
      expect(JSON.stringify(merge(b, a)), `seed ${seed}, order`).toBe(ab);
      for (const x of [a, b, JSON.parse(ab) as Familiarity]) expect(JSON.stringify(merge(JSON.parse(ab) as Familiarity, x)), `seed ${seed}, again`).toBe(ab);
      expect(ab.length).toBeLessThan(6000);
    }
  });

  it('counts days that have left the list, once', () => {
    let mac = fresh();
    let laptop = fresh();
    for (let i = 0; i < KEPT_MET + 20; i++) {
      mac = met(mac, day(i));
      if (i % 2) laptop = met(laptop, day(i));
      if (i % 7 === 0) [mac, laptop] = [merge(mac, laptop), merge(laptop, mac)];
    }
    expect(daysTogether(merge(mac, laptop))).toBe(KEPT_MET + 20);
  });

  it('reads the first version, and nothing from the future or an unknown version', () => {
    const old = '{"v":1,"lastSeen":1767290400000,"daysTogether":3,"lastDay":"2026-01-01","interactions":7,"days":[{"day":"2026-01-01","played":["ball"]}],"favourite":null,"habits":{}}';
    const f = parseFamiliarity(old);
    expect([daysTogether(f), interactionsOf(f), f.days.length]).toEqual([3, 7, 1]);
    const now = day(3).getTime();
    expect(parseShared(old, now)).toBeNull();
    expect(parseShared(JSON.stringify(fresh(now + 9e8)), now)).toBeNull();
    const ahead = parseShared(JSON.stringify({ ...play(fresh(), 0, 9, 'ball'), habits: { ball: now + 9e9 } }), now)!;
    expect([ahead.lastSeen, ahead.habits.ball, ahead.days.length]).toEqual([now, now, 5]);
  });
});

describe('familiarity, in Mote', () => {
  it('a favourite nudges the habits that go with it, and only a little', () => {
    const habits = MOTE.ambientHabits.filter((h) => !h.when);
    const score = (fav: string | null) => scoreHabits(habits, { energy: 0.5, boredom: 0, social: 0 }, 0, new HabitMemory(), MOTE.traits, DEFAULT_AUTONOMY, fav);
    const [plain, liked] = [score(null), score('ball')];
    const share = (s: typeof plain, id: string) => s.find((h) => h.id === id)!.weight / s.reduce((t, h) => t + h.weight, 0);
    expect(share(liked, 'ball')).toBeGreaterThan(share(plain, 'ball'));
    expect(share(liked, 'ball')).toBeLessThan(share(plain, 'ball') * 1.6);
    expect(liked.filter((h, i) => h.weight !== plain[i]!.weight).map((h) => h.id)).toEqual(['ball']);
  });

  function mote(saved: string | null) {
    let time = day(10).getTime();
    let kept = '';
    const mem = new Map<string, string>();
    const world = new World({ seed: 5, tuning: DEFAULT_TUNING, storage: { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => void mem.set(k, v) }, clock: () => new Date(time), remember: (t) => (kept = t) });
    world.setViewport(1200, 800);
    world.setDailyWord(false);
    const run = (ms: number) => {
      for (let t = 0; t < ms; t += 50) {
        time += 50;
        world.tick(50);
      }
    };
    const greeted = () => world.conversation.some((e) => e.text === 'Good to see you!');
    return { world, run, greeted, kept: () => parseFamiliarity(kept), raw: () => kept, load: () => world.recall(saved) };
  }
  const known = (hoursAgo: number) => JSON.stringify(met(fresh(), new Date(day(10).getTime() - hoursAgo * 3_600_000)));

  it('greets you once when called after a long gap, also when its memory loads late', () => {
    const m = mote(known(20));
    m.world.dispatch({ type: 'command.wake' });
    m.world.here(true);
    m.run(500);
    m.load();
    m.run(8000);
    expect(m.greeted()).toBe(true);
    const n = m.world.conversation.length;
    m.world.here(true);
    m.run(8000);
    expect(m.world.conversation.slice(n).some((e) => e.text === 'Good to see you!')).toBe(false);
  });

  it('no greeting after a short gap, the first time ever, in quiet mode, or when it came for something else', () => {
    for (const [saved, greet, quiet] of [[known(2), true, false], [null, true, false], [known(20), true, true], [known(20), false, false]] as const) {
      const m = mote(saved);
      m.load();
      m.world.setQuiet(quiet);
      m.world.dispatch({ type: 'command.wake' });
      m.world.here(greet);
      m.run(20_000);
      expect(m.greeted()).toBe(false);
    }
  });

  it('petting ends, and counts, when the pointer goes without another word', () => {
    const m = mote(null);
    m.load();
    m.world.dispatch({ type: 'command.wake' });
    m.run(6000);
    const { w } = m.world.body.viewUnits;
    const c = m.world.body.surfaceCenter;
    for (let t = 0; t < 2000; t += 50) {
      m.run(50);
      m.world.pointer({ kind: 'move', t, x: c.x + (0.5 * Math.sin(t / 400)) / w, y: c.y });
    }
    expect(m.world.snapshot().current?.variant).toBe('pet');
    m.run(1000);
    expect(m.world.snapshot().state).not.toBe('touched');
    m.world.keepFamiliarity();
    expect(m.kept().days).toEqual([{ day: '2026-01-11', played: ['calm'] }]);
  });

  it('takes in what it remembers elsewhere: no greeting if you were just together there, and forgetting reaches here', () => {
    const m = mote(known(20));
    m.load();
    expect(m.world.joinFamiliarity(known(1))).toBe(true);
    m.world.dispatch({ type: 'command.wake' });
    m.world.here(true);
    m.run(10_000);
    expect(m.greeted()).toBe(false);
    expect(m.world.joinFamiliarity('{')).toBe(false);
    m.world.dispatch({ type: 'habit.trigger', habitId: 'ball' });
    m.run(8000);
    m.world.joinFamiliarity(JSON.stringify(fresh(day(10).getTime() + 60_000)));
    m.world.keepFamiliarity();
    expect(m.kept()).toEqual(fresh(day(10).getTime() + 60_000));
    expect(m.raw()).toContain('"device":"here"');
    expect(m.world.sharedFamiliarity()).not.toContain('device');
  });

  it('remembers play and habits, keeps nothing during privacy stop, and forgets when told', () => {
    const m = mote(null);
    m.load();
    m.world.dispatch({ type: 'command.wake' });
    m.run(4000);
    m.world.dispatch({ type: 'touch.start', touch: 'pet' });
    m.run(1000);
    m.world.dispatch({ type: 'touch.end', touch: 'pet' });
    m.run(5000);
    m.world.dispatch({ type: 'habit.trigger', habitId: 'ball' });
    m.run(500);
    m.world.keepFamiliarity();
    expect(m.kept()).toMatchObject({ metBefore: 0, met: ['2026-01-11'], days: [{ played: ['calm'] }] });
    expect(Object.keys(m.kept().habits)).toContain('ball');
    m.world.dispatch({ type: 'privacy.stop' });
    m.world.dispatch({ type: 'interaction.poke', x: 0.5, y: 0.5 });
    m.world.keepFamiliarity();
    expect(interactionsOf(m.kept())).toBe(1);
    m.world.forgetFamiliarity();
    m.world.keepFamiliarity();
    expect({ ...m.kept(), epoch: 0 }).toEqual(fresh()); // also not the habits from before
  });
});
