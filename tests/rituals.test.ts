import { describe, expect, it } from 'vitest';
import { parseRequestResult, SIGN_TEXT } from '../src/core';
import { DEFAULT_TUNING } from '../src/characters/mote';
import { respondTo } from '../src/cognition/scripted-responder';
import { isAllowedAction, type ResponderContext } from '../src/cognition/responder';
import { WORDS, wordOfTheDay } from '../src/cognition/content/words';
import { ADVICE } from '../src/cognition/content/advice';
import { JOKES } from '../src/cognition/content/jokes';
import { World } from '../src/app/world';

const ctx = (iso: string, extra: Partial<ResponderContext> = {}): ResponderContext => ({
  now: new Date(iso),
  occasions: [],
  daypart: 'day',
  weather: null,
  ...extra,
});

describe('content', () => {
  it('every word fits a dot sign and has a definition', () => {
    for (const w of WORDS) {
      expect(SIGN_TEXT.test(w.word.toUpperCase()), w.word).toBe(true);
      expect(w.meaning.length).toBeGreaterThan(8);
    }
    expect(new Set(WORDS.map((w) => w.word)).size).toBe(WORDS.length);
  });
  it('word of the day is stable within a day and changes the next day', () => {
    expect(wordOfTheDay(new Date('2026-12-08T08:00:00'))).toEqual(wordOfTheDay(new Date('2026-12-08T22:00:00')));
    expect(wordOfTheDay(new Date('2026-12-08T08:00:00'))).not.toEqual(wordOfTheDay(new Date('2026-12-09T08:00:00')));
  });
});

describe('scripted responder: rituals and reactions', () => {
  const c = ctx('2026-12-08T14:05:00', { occasions: ['winter', 'holiday-season'] });

  it('word of the day: drumroll, the word as a sign, definition as text', () => {
    const r = respondTo('word of the day', c).result;
    expect(r).toMatchObject({ flourish: 'drumroll', tone: 'answer' });
    expect(r.caption).toBe(wordOfTheDay(c.now).word.toUpperCase());
    expect(r.message).toContain(wordOfTheDay(c.now).meaning);
  });

  it('advice and jokes vary per ask and come from the curated lists', () => {
    const a1 = respondTo('give me some advice', c, 0).result;
    const a2 = respondTo('give me some advice', c, 1).result;
    expect(a1.flourish).toBe('oracle');
    expect(ADVICE).toContain(a1.message);
    expect(a1.message).not.toBe(a2.message);
    const j = respondTo('tell me a joke', c, 3).result;
    expect(j.flourish).toBe('joke');
    expect(JOKES).toContain(j.message);
  });

  it('tricks map only to allowlisted habits', () => {
    const map: Record<string, string> = {
      'juggle!': 'juggle',
      'sneeze for me': 'sneeze',
      'do the zoomies': 'zoomies',
      'play fetch': 'escape',
      'build a snowman': 'snowman',
      boo: 'thunder',
    };
    for (const [prompt, habit] of Object.entries(map)) {
      const a = respondTo(prompt, c).action;
      expect(a, prompt).toEqual({ type: 'habit.trigger', habitId: habit });
      expect(isAllowedAction(a)).toBe(true);
    }
    expect(isAllowedAction({ type: 'habit.trigger', habitId: 'delete-everything' } as never)).toBe(false);
  });

  it('small talk is context-aware and honest', () => {
    expect(respondTo('hello', c).result.message).toMatch(/holiday/);
    expect(respondTo('how are you', ctx('2026-12-08T23:30:00', { daypart: 'night' })).result.message).toMatch(/sleepy/);
    expect(respondTo('what time is it?', c).result.message).toBe("It's 2:05 PM.");
    expect(respondTo("what's the date", c).result.message).toBe("It's Tuesday, December 8. The holiday season!");
    expect(respondTo("what's the weather", c).result).toMatchObject({ tone: 'uncertain' });
    const mock = respondTo("what's the weather", { ...c, weather: { condition: 'snow', mock: true } }).result;
    expect(mock.message).toMatch(/pretend weather/);
    expect(mock.symbol).toBe('snowflake');
  });

  it('distress: gentle, no jokes; crisis: points to real help', () => {
    const sad = respondTo("I'm really sad today", c, 3).result;
    expect(sad.flourish).toBeUndefined();
    expect(JOKES).not.toContain(sad.message);
    const crisis = respondTo('I want to die', c).result;
    expect(crisis.message).toMatch(/988/);
    expect(crisis.flourish).toBeUndefined();
    expect(respondTo('I want to die', c).action).toBeUndefined();
  });

  it('every reply validates', () => {
    const prompts = ['hi', 'good morning', 'how are you', 'who are you', 'thanks', 'good job', 'bad mote', 'what time is it', 'what day is it', 'weather?', 'help', 'joke', 'advice', 'word of the day', 'juggle', 'sing', 'what is php?', 'asdf'];
    prompts.forEach((p, i) => expect(() => parseRequestResult(respondTo(p, c, i).result), p).not.toThrow());
  });
});

describe('daily word ritual', () => {
  function world(clock: () => Date, mem = new Map<string, string>()) {
    const w = new World({ seed: 3, tuning: { ...DEFAULT_TUNING }, storage: { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => void mem.set(k, v) }, clock });
    w.dispatch({ type: 'command.wake' });
    return { w, mem };
  }
  const idle = (w: World, s: number) => {
    for (let i = 0; i < (s * 1000) / 16; i++) w.tick(16);
  };

  it('once a day after calm idle, remembered across reloads; can be turned off', async () => {
    let now = new Date('2026-12-08T10:00:00');
    const { w, mem } = world(() => now);
    idle(w, 20);
    expect(w.conversation).toHaveLength(0);
    idle(w, 15);
    await Promise.resolve();
    idle(w, 1);
    const entry = w.conversation.at(-1)!;
    expect(entry).toMatchObject({ role: 'character', caption: wordOfTheDay(now).word.toUpperCase() });
    idle(w, 60);
    expect(w.conversation.filter((e) => e.caption)).toHaveLength(1);

    // Reload the same day: no repeat.
    const again = world(() => now, mem);
    idle(again.w, 40);
    expect(again.w.conversation).toHaveLength(0);

    // Next day: a new word.
    now = new Date('2026-12-09T10:00:00');
    const tomorrow = world(() => now, mem);
    idle(tomorrow.w, 36);
    expect(tomorrow.w.conversation.at(-1)!.caption).toBe(wordOfTheDay(now).word.toUpperCase());

    // Off: never.
    now = new Date('2026-12-10T10:00:00');
    const off = world(() => now, mem);
    off.w.setDailyWord(false);
    idle(off.w, 40);
    expect(off.w.conversation).toHaveLength(0);
  }, 30_000); // several simulated idle minutes
});
