import { describe, expect, it } from 'vitest';
import { World } from '../src/app/world';
import { DEFAULT_TUNING, MOTE } from '../src/characters/mote';
import { DEFAULT_AUTONOMY, HabitMemory, scoreHabits } from '../src/core';
import { dayOf, describeFamiliarity, fresh, GREET_AFTER_MS, greets, interacted, KEPT_DAYS, met, parseFamiliarity, type Familiarity, type Pastime } from '../src/familiarity';

const day = (n: number, hour = 12) => new Date(2026, 0, 1 + n, hour);
const play = (f: Familiarity, from: number, count: number, what: Pastime) => Array.from({ length: count }, (_, i) => from + i).reduce((x, n) => interacted(x, day(n), what), f);

describe('familiarity: counts and dates', () => {
  it('a favourite is earned over days, not in one long afternoon', () => {
    let f = fresh();
    for (let i = 0; i < 50; i++) f = interacted(f, day(0), 'ball');
    expect([f.favourite, f.interactions, f.days.length]).toEqual([null, 50, 1]);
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
    expect({ ...later, lastSeen: 0, lastDay: '', daysTogether: 0 }).toEqual({ ...f, lastSeen: 0, lastDay: '', daysTogether: 0 });
    expect(later.daysTogether).toBe(f.daysTogether + 1);
    expect(greets(fresh(), day(0))).toBe(false); // never met: nothing to come back to
    expect(greets(f, new Date(day(5).getTime() + GREET_AFTER_MS - 1))).toBe(false);
    expect(greets(f, new Date(day(5).getTime() + GREET_AFTER_MS))).toBe(true);
  });

  it('survives being saved; what is damaged starts over, what is unknown is dropped', () => {
    const f = { ...play(met(fresh(), day(0)), 0, KEPT_DAYS + 9, 'lively'), habits: { ball: 5 } };
    expect(f.days).toHaveLength(KEPT_DAYS);
    expect(parseFamiliarity(JSON.stringify(f))).toEqual(f);
    for (const bad of [null, '', '{', '[]', '7', '{"v":2,"lastSeen":5}']) expect(parseFamiliarity(bad)).toEqual(fresh());
    const odd = { ...f, interactions: -1, favourite: 'you', days: [{ day: 'x', played: ['ball'] }, { day: '2026-01-02', played: ['ball', 'app'] }, null], habits: { 'Mail.app': 5, ball: 'x' }, secret: 'text' };
    expect(parseFamiliarity(JSON.stringify(odd))).toEqual({ ...f, interactions: 0, favourite: null, days: [{ day: '2026-01-02', played: ['ball'] }], habits: {} });
  });

  it('says everything it keeps, in words', () => {
    expect(describeFamiliarity(fresh(), dayOf)).toEqual(['Nothing yet.']);
    const said = describeFamiliarity({ ...play(fresh(), 0, 5, 'ball'), habits: { ball: 1 } }, dayOf).join(' ');
    expect(said).toBe('Last with you: 2026-01-05. 5 days together. You did something with it about 5 times. Of the last 5 days with play: playing catch on 5. Its favourite: playing catch. When it last did each of 1 thing it does by itself, so it doesn’t repeat them.');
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
    expect(m.kept()).toMatchObject({ interactions: 1, daysTogether: 1, days: [{ played: ['calm'] }] });
    expect(Object.keys(m.kept().habits)).toContain('ball');
    m.world.dispatch({ type: 'privacy.stop' });
    m.world.dispatch({ type: 'interaction.poke', x: 0.5, y: 0.5 });
    m.world.keepFamiliarity();
    expect(m.kept().interactions).toBe(1);
    m.world.forgetFamiliarity();
    m.world.keepFamiliarity();
    expect(m.kept()).toEqual(fresh()); // also not the habits from before
  });
});
