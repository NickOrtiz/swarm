import { describe, expect, it } from 'vitest';
import { DEFAULT_TUNING } from '../src/characters/mote';
import { SIGN_TEXT } from '../src/core';
import { ContextInbox, GATHER_MS, parseContextEvent, WORTH_SAYING_MS, type ContextEvent, type ContextEventType } from '../src/perception/context-events';
import { World } from '../src/app/world';

const ev = (type: ContextEventType, session = 's1', project = 'SWARM'): ContextEvent => ({ source: 'claude-code', type, session, project });
const MIN = 60_000;

describe('events from other programs', () => {
  it('are rebuilt from known fields, or refused', () => {
    expect(parseContextEvent({ ...ev('completed'), project: 'a\nb', message: 'x', command: 'rm' })).toEqual({ ...ev('completed'), project: 'ab' });
    for (const bad of [null, 'x', {}, { ...ev('completed'), source: 'other' }, { ...ev('completed'), type: 'run' }, { ...ev('completed'), session: '../x' }]) expect(parseContextEvent(bad)).toBeNull();
  });

  it('a long turn is announced; a short one is not', () => {
    const box = new ContextInbox();
    box.add(ev('started'), 0);
    box.add(ev('completed'), WORTH_SAYING_MS - 1);
    expect(box.take(10 * MIN)).toBeNull();
    box.add(ev('started'), 0);
    box.add(ev('completed'), 5 * MIN);
    expect(box.take(5 * MIN)).toBeNull(); // more may be coming
    expect(box.take(5 * MIN + GATHER_MS)).toEqual({ caption: 'DONE!', symbol: 'check', message: 'Claude Code is done in SWARM.' });
    expect(box.take(6 * MIN)).toBeNull(); // once
  });

  it('several become one, what needs you first', () => {
    const box = new ContextInbox();
    for (const [i, p] of ['A', 'B', 'B'].entries()) box.add(ev('completed', `s${i}`, p), 0);
    box.add(ev('completed', 's0', 'A'), 1); // a repeat of the same session
    expect(box.take(GATHER_MS + 1)).toMatchObject({ caption: '3 DONE', message: 'Claude Code is done in A and B (3 sessions).' });
    box.add(ev('completed', 'a', 'A'), 0);
    box.add(ev('failed', 'b', 'B'), 0);
    box.add(ev('approval', 'c', 'C'), 0);
    const n = box.take(GATHER_MS)!;
    expect(n.caption).toBe('YOUR TURN');
    expect(n.message).toBe('Claude Code is asking for permission in C. Claude Code stopped with a problem in B. Claude Code is done in A.');
    for (let i = 0; i < 50; i++) box.add(ev('completed', `m${i}`, ''), 0);
    expect(box.take(GATHER_MS)!.caption).toMatch(SIGN_TEXT);
  });

  it('old news is dropped: expired, or you already went back to it', () => {
    const box = new ContextInbox();
    box.add(ev('approval'), 0);
    expect(box.take(16 * MIN)).toBeNull();
    box.add(ev('completed'), 0);
    box.add(ev('started'), 10);
    expect(box.take(MIN)).toBeNull();
  });
});

describe('in the World', () => {
  const setup = () => {
    const m = new Map<string, string>();
    let ms = new Date(2026, 11, 21, 12).getTime();
    const world = new World({ seed: 1, tuning: { ...DEFAULT_TUNING }, storage: { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) }, clock: () => new Date(ms) });
    const run = async (t: number) => {
      for (let i = 0; i < t; i += 50) {
        ms += 50;
        world.tick(50);
        await Promise.resolve();
      }
    };
    const said = () => world.conversation.filter((e) => e.news).map((e) => e.text);
    world.dispatch({ type: 'command.wake' });
    return { world, run, said };
  };

  it('shows a sign and a line, and does nothing else', async () => {
    const { world, run, said } = setup();
    await run(3000);
    world.contextEvent({ ...ev('completed'), command: 'open x' });
    await run(4000);
    expect(said()).toEqual(['Claude Code is done in SWARM.']);
    expect(world.capabilities.log.list()).toEqual([]);
  });

  it('quiet mode and focus hold it until later', async () => {
    const { world, run, said } = setup();
    await run(3000);
    world.setQuiet(true);
    world.contextEvent(ev('completed'));
    await run(5000);
    expect(said()).toEqual([]);
    world.setQuiet(false);
    world.play.startTimer('focus', 60_000);
    await run(5000);
    expect(said()).toEqual([]);
    world.play.stopTimer();
    await run(5000);
    expect(said()).toHaveLength(1);
  });

  it('privacy stop takes nothing in and forgets what it held', async () => {
    const { world, run, said } = setup();
    await run(3000);
    world.setQuiet(true);
    world.contextEvent(ev('completed'));
    world.dispatch({ type: 'privacy.stop' });
    world.contextEvent(ev('approval', 's2'));
    await run(500);
    world.dispatch({ type: 'privacy.resume' });
    world.setQuiet(false);
    world.dispatch({ type: 'command.wake' });
    await run(6000);
    expect(said()).toEqual([]);
  });
});
