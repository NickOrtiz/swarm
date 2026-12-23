import { describe, expect, it } from 'vitest';
import { DEFAULT_TUNING } from '../src/characters/mote';
import { performPose, type PerformanceContext } from '../src/characters/mote/expressions/performances';
import { SIGN_TEXT, type ExpressionIntent } from '../src/core';
import { World } from '../src/app/world';
import { ContextInbox, GATHER_MS, signName, type ContextEvent, type ContextEventType, type Machine } from '../src/perception/context-events';
import { AGAIN_MS, NewsRelay, parseNewsMessage, type NewsItem, type NewsMessage } from '../src/travel';

const ev = (type: ContextEventType, session = 's1', project = 'SWARM'): ContextEvent => ({ source: 'claude-code', type, session, project });

/** Devices with one character between them: `at` says which has it. */
function net(ids = ['a', 'b']) {
  let now = 1_800_000_000_000;
  let n = 0;
  const w = { at: ids[0] as string | null, lost: (_from: string, _m: NewsMessage) => false, away: false, trips: 0, fetchable: false };
  const queue: Array<[string, string, NewsMessage]> = [];
  const shown: Record<string, NewsItem[]> = {};
  const relays = new Map(
    ids.map((id) => {
      shown[id] = [];
      return [
        id,
        new NewsRelay({
          id,
          newId: () => `m${n++}`,
          send: (to, m) => void (w.lost(id, m) || queue.push([to, id, m])),
          here: () => w.at === id,
          holder: () => (w.at && w.at !== id ? w.at : null),
          elsewhere: () => w.away,
          seekOwner: () => (w.trips++, w.fetchable),
          show: (i) => void shown[id]!.push(i),
        }),
      ];
    }),
  );
  const run = (ms: number) => {
    for (let t = 0; t < ms; t += 250) {
      now += 250;
      for (const r of relays.values()) r.update(now);
      for (const [to, from, m] of queue.splice(0)) relays.get(to)!.receive(from, parseNewsMessage(JSON.parse(JSON.stringify(m)))!, now);
    }
  };
  const told = (id: string) => shown[id]!.filter((i) => i.type !== 'started').map((i) => `${i.type}:${i.session}@${i.device}`);
  return { w, run, told, shown, add: (id: string, e: ContextEvent) => relays.get(id)!.add(e, now), queue };
}

describe('news, told once, where the character is', () => {
  it('goes to the device that has it, with where it happened and how long ago', () => {
    const { w, run, told, shown, add } = net();
    w.at = null;
    add('b', ev('completed'));
    run(60_000);
    expect(told('b')).toEqual([]); // nowhere to show it: kept
    w.at = 'a';
    run(5000);
    expect(told('a')).toEqual(['completed:s1@b']);
    expect(shown.a![0]!.age).toBeGreaterThan(59_000);
    run(30_000);
    expect(told('a')).toHaveLength(1);
    expect(told('b')).toEqual([]);
  });

  it('a lost message is sent again; a lost answer doesn’t tell it twice', () => {
    for (const lose of ['news', 'heard']) {
      const { w, run, told, add } = net();
      let first = true;
      w.lost = (_f, m) => m.t === lose && first && !(first = false);
      add('b', ev('completed'));
      run(3 * AGAIN_MS);
      expect(told('a')).toEqual(['completed:s1@b']);
    }
  });

  it('follows the character if it moves before the news is heard', () => {
    const { w, run, told, add } = net(['a', 'b', 'c']);
    w.lost = (_f, m) => m.t === 'news' && w.at === 'a';
    add('b', ev('completed'));
    run(5000);
    w.at = 'c';
    run(5000);
    expect([told('a'), told('b'), told('c')]).toEqual([[], [], ['completed:s1@b']]);
  });

  it('newer news of a session replaces the older while it is on the way', () => {
    const { w, run, told, add } = net();
    w.lost = (_f, m) => m.t === 'news' && w.at === 'a';
    add('b', ev('approval'));
    run(3000);
    add('b', ev('failed'));
    w.at = 'b';
    run(4000);
    expect(told('b')).toEqual(['failed:s1@b']);
  });

  it('back at it, or done quickly: nothing is told, and older news of it is dropped', () => {
    const { w, run, told, shown, add } = net();
    add('b', ev('started'));
    run(5000);
    add('b', ev('completed'));
    run(5000);
    expect(told('a')).toEqual([]);
    expect(shown.a!.every((i) => i.type === 'started')).toBe(true);
    w.at = null;
    add('b', ev('approval'));
    add('b', ev('started'));
    w.at = 'a';
    run(5000);
    expect(told('a')).toEqual([]);
  });

  it('nobody at this screen: what needs you sets off once, the rest waits', () => {
    const { w, run, told, add } = net();
    w.away = true;
    add('a', ev('completed'));
    run(10_000);
    expect([w.trips, told('a')]).toEqual([0, []]);
    w.fetchable = true;
    add('a', ev('approval', 's2'));
    run(10_000);
    expect(w.trips).toBe(1);
    w.away = false; // you came back
    run(3000);
    expect(told('a').sort()).toEqual(['approval:s2@a', 'completed:s1@a']);
  });

  it('messages are rebuilt from known fields, or refused', () => {
    const item = { ...ev('completed'), device: 'b', age: 5 };
    const ok = { v: 1, t: 'news', id: 'm1', items: [{ ...item, prompt: 'secret' }] };
    expect(parseNewsMessage(ok)).toEqual({ v: 1, t: 'news', id: 'm1', items: [item] });
    for (const bad of [null, { ...ok, v: 2 }, { ...ok, id: '../' }, { ...ok, items: [] }, { ...ok, items: Array(11).fill(item) }, { ...ok, items: [{ ...item, age: -1 }] }, { ...ok, items: [{ ...item, age: NaN }] }, { ...ok, items: [{ ...item, type: 'run' }] }, { ...ok, items: [{ ...item, device: 7 }] }, { ...ok, items: [null] }]) {
      expect(parseNewsMessage(bad)).toBeNull();
    }
  });
});

describe('saying which machine', () => {
  const mac: Machine = { id: 'a', name: 'Mac', here: true };
  const laptop: Machine = { id: 'b', name: 'Linux laptop', here: false };
  const say = (...events: Array<[ContextEventType, string, Machine?]>) => {
    const box = new ContextInbox();
    events.forEach(([type, project, m], i) => box.add(ev(type, `s${i}`, project), 0, 0, m));
    return box.take(GATHER_MS)!;
  };

  it('a second sign for another device, and always in the text', () => {
    expect(say(['completed', 'SWARM', laptop])).toEqual({ caption: 'DONE!', detail: 'LINUX LAPTOP', symbol: 'check', message: 'Claude Code is done in SWARM on the Linux laptop.' });
    expect(say(['completed', 'SWARM', mac])).toEqual({ caption: 'DONE!', symbol: 'check', message: 'Claude Code is done in SWARM on the Mac.' });
    expect(say(['completed', 'SWARM'])).not.toHaveProperty('detail');
    expect(say(['completed', 'A', mac], ['completed', 'B', laptop])).toEqual({ caption: '2 DONE', symbol: 'check', message: 'Claude Code is done in A on the Mac and in B on the Linux laptop (2 sessions).' });
    // The sign is about what needs you; so is the name.
    expect(say(['completed', 'A', mac], ['approval', '', laptop])).toMatchObject({ caption: 'YOUR TURN', detail: 'LINUX LAPTOP', message: expect.stringContaining('permission on the Linux laptop.') });
  });

  it('any device name fits on a sign', () => {
    const names: Array<[string, string | undefined]> = [['Mac', 'MAC'], ['Linux laptop', 'LINUX LAPTOP'], ['Nick’s old MacBook Pro', 'MACBOOK PRO'], ['Büro-PC', 'BURO PC'], ['Supercalifragilistic', 'SUPERCALIFRA'], ['日本', undefined]];
    for (const [name, sign] of names) {
      expect(signName(name)).toBe(sign);
      if (sign) expect(sign).toMatch(SIGN_TEXT);
    }
  });

  it('Mote holds up one, then the other, long enough to read each', () => {
    const m = new Map<string, string>();
    let ms = new Date(2026, 11, 22, 12).getTime();
    const world = new World({ seed: 1, tuning: { ...DEFAULT_TUNING }, storage: { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) }, clock: () => new Date(ms) });
    const tick = (t: number) => {
      for (let i = 0; i < t; i += 50) {
        ms += 50;
        world.tick(50);
      }
    };
    let intent: ExpressionIntent | undefined;
    const perform = world.body.perform.bind(world.body);
    world.body.perform = (i) => {
      if (i.kind === 'present') intent = i;
      perform(i);
    };
    world.dispatch({ type: 'command.wake' });
    tick(3000);
    world.contextEvent(ev('completed'), laptop);
    for (let i = 0; i < 100 && world.snapshot().state !== 'presenting'; i++) tick(50);
    expect(intent).toMatchObject({ caption: 'DONE!', detail: 'LINUX LAPTOP' });
    const seen = new Map<string, number>();
    const total = intent!.durationMs!;
    for (let t = 0; t < total; t += 50) {
      const pose = performPose({ intent: intent!, elapsed: t / 1000, progress: t / total } as PerformanceContext);
      if (pose.sign > 0.9) seen.set(pose.signText, (seen.get(pose.signText) ?? 0) + 50);
    }
    expect([...seen.keys()]).toEqual(['DONE!', 'LINUX LAPTOP']);
    for (const t of seen.values()) expect(t).toBeGreaterThan(1500);
  });
});
