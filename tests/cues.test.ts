import { describe, expect, it } from 'vitest';
import { CueMatcher, normalizePhrase, parseCueSheet } from '../src/perception/cues';

const ALLOWED = new Set(['display:object-brain', 'display:face-cringe', 'display:object-mug', 'event:command.delight']);
const SHEET = {
  title: 'Demo: second brain',
  minGapMs: 2500,
  cues: [
    { id: 'notes', phrases: ['let me check my notes', 'what do my notes say'], action: 'display:object-brain' },
    { id: 'cringe', phrases: ["that's so cringe", 'so cringe'], action: 'display:face-cringe', cooldownMs: 20000 },
    { id: 'coffee', phrases: ['coffee break'], action: 'display:object-mug', once: true },
    { id: 'wow', phrases: ["that's amazing"], action: 'event:command.delight', after: 'notes' },
  ],
};

function matcher() {
  const { sheet, errors } = parseCueSheet(SHEET, ALLOWED);
  expect(errors).toEqual([]);
  return new CueMatcher(sheet!);
}

describe('cue sheets (script mode, slice 1)', () => {
  it('normalizes what was heard: case, punctuation and apostrophes', () => {
    expect(normalizePhrase("That's so CRINGE!!")).toBe('thats so cringe');
    expect(normalizePhrase('  coffee—break? ')).toBe('coffee break');
  });

  it('a recorded scene: phrases anywhere in a line fire their cue; ordinary talk does not', () => {
    const m = matcher();
    const lines: Array<[number, string, string | null]> = [
      [0, 'So today I want to show you something.', null],
      [3000, 'OK, let me check my notes on this real quick', 'notes'],
      [8000, "Honestly that's amazing, look at it", 'wow'],
      [12000, 'I made this joke yesterday and it was so cringe', 'cringe'],
      [16000, 'notes are useful', null], // a word from a phrase is not the phrase
      [20000, 'time for a coffee break', 'coffee'],
      [30000, 'another coffee break later', null], // once
    ];
    for (const [t, line, want] of lines) expect(m.hear(line, t)?.id ?? null, line).toBe(want);
  });

  it('restraint: a gap between any two reactions, and each cue has a cooldown', () => {
    const m = matcher();
    expect(m.hear('so cringe', 0)?.id).toBe('cringe');
    expect(m.hear('let me check my notes', 1000)).toBeNull(); // within the 2.5 s gap
    expect(m.hear('let me check my notes', 3000)?.id).toBe('notes');
    expect(m.hear('so cringe', 10000)).toBeNull(); // cringe cools down for 20 s
    expect(m.hear('so cringe', 21000)?.id).toBe('cringe');
  });

  it('order: a cue with "after" waits for its cue; reset starts the scene over', () => {
    const m = matcher();
    expect(m.hear("that's amazing", 0)).toBeNull();
    m.hear('what do my notes say', 3000);
    expect(m.hear("that's amazing", 6000)?.id).toBe('wow');
    m.hear('coffee break', 9000);
    m.reset();
    expect(m.hear("that's amazing", 20000)).toBeNull();
    expect(m.hear('coffee break', 20000)?.id).toBe('coffee');
  });

  it('two cues in one line: the one said first fires', () => {
    const m = matcher();
    expect(m.hear('so cringe, let me check my notes', 0)?.id).toBe('cringe');
  });

  it('sheets are untrusted data: bad actions, ids and references are rejected', () => {
    const bad = parseCueSheet(
      {
        cues: [
          { id: 'ok', phrases: ['hi'], action: 'display:object-brain' },
          { id: 'ask', phrases: ['search the web'], action: 'ai:prompt' },
          { id: 'Bad Id', phrases: ['x'], action: 'display:object-brain' },
          { id: 'ok', phrases: ['dup'], action: 'display:object-brain' },
          { id: 'empty', phrases: [], action: 'display:object-brain' },
          { id: 'later', phrases: ['y'], action: 'display:object-brain', after: 'nope' },
        ],
      },
      ALLOWED,
    );
    expect(bad.sheet).toBeNull();
    expect(bad.errors.join('\n')).toMatch(/"ai:prompt" is not allowed/);
    expect(bad.errors.join('\n')).toMatch(/lowercase letters/);
    expect(bad.errors.join('\n')).toMatch(/duplicate id "ok"/);
    expect(bad.errors.join('\n')).toMatch(/at least one phrase/);
    expect(bad.errors.join('\n')).toMatch(/unknown cue "nope"/);
    expect(parseCueSheet('{not json', ALLOWED).errors).toEqual(['Not valid JSON.']);
    expect(parseCueSheet({ cues: [] }, ALLOWED).sheet).toBeNull();
  });
});
