import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  HAND_TOUCH,
  HandTouch,
  meetsLabel,
  newRecording,
  parseTouchRecording,
  recordFrame,
  replayTake,
  summarize,
  type PersonPose,
  type SpatialPose,
  type TouchLabel,
  type TouchTake,
} from '../src/spatial';

const ASPECT = 16 / 9;
const CHAR: SpatialPose = { x: 0.62, y: 0.45, size: 0.14, behind: 0, side: 'right', tracking: 'ok', crossing: false, intent: 'hover_near_user', userDepth: 1, depth: 1 };
const R = CHAR.size / 2;
/** A person with one hand: palm at (u, v) character radii from the character's centre, fingertip beside it. */
function hand(u: number, v: number): PersonPose {
  const at = (a: number, b: number) => ({ x: CHAR.x + a * R, y: CHAR.y + b * R * ASPECT });
  return { nose: { x: 0.4, y: 0.4 }, shoulderL: { x: 0.3, y: 0.6 }, shoulderR: { x: 0.5, y: 0.6 }, confidence: 0.9, hands: [{ id: 0, tip: at(u + 0.8, v), palm: at(u, v), wrist: at(u + 0.5, v + 1), confidence: 0.9 }] };
}

/** Record a take live, the way the Stage does: update touch, then record what it received and said. */
function recordLive(label: TouchLabel, ms: number, who: (t: number) => PersonPose | null, char = CHAR): TouchTake {
  const touch = new HandTouch();
  const frames = [];
  for (let t = 0; t < ms; t += 1000 / 15) {
    const person = who(t);
    const events = touch.update(t, char, person);
    frames.push(recordFrame(t, char, person, events));
  }
  return { label, aspect: ASPECT, frames };
}

const gentleStroke = (t: number) => hand(0.8 * Math.sin((2 * Math.PI * t) / 1100), -0.6);

describe('touch recordings (numbers only) and replay', () => {
  it('a saved recording replays to the same touches as live', () => {
    const takes = [recordLive('pet', 3000, gentleStroke), recordLive('rest', 3000, () => hand(0.3, 0.1))];
    const file = JSON.parse(JSON.stringify(newRecording(takes, '2026-12-11')));
    const rec = parseTouchRecording(file);
    expect(rec.date).toBe('2026-12-11');
    for (const take of rec.takes) {
      const replay = replayTake(take);
      expect(replay.events.map((e) => `${e.t}:${e.kind}`)).toEqual(take.frames.flatMap((f) => f.events.map((k) => `${f.t}:${k}`)));
    }
    expect(meetsLabel('pet', replayTake(rec.takes[0]!).events)).toBe(true);
    expect(meetsLabel('rest', replayTake(rec.takes[1]!).events)).toBe(true);
  });

  it('keeps numbers only: no fields beyond the touch inputs', () => {
    const f = recordFrame(1, CHAR, hand(0, 0), []);
    expect(Object.keys(f).sort()).toEqual(['char', 'events', 'person', 't']);
    expect(Object.keys(f.person!).sort()).toEqual(['confidence', 'hands', 'nose', 'shoulderL', 'shoulderR']);
  });

  it('rejects files that are not recordings, or have bad frames', () => {
    expect(() => parseTouchRecording({ format: 'other' })).toThrow();
    const good = newRecording([recordLive('pet', 300, gentleStroke)]);
    const bad = JSON.parse(JSON.stringify(good));
    bad.takes[0].frames[1].char.x = 'x';
    expect(() => parseTouchRecording(bad)).toThrow(/frame 1/);
    const badLabel = JSON.parse(JSON.stringify(good));
    badLabel.takes[0].label = 'tickle';
    expect(() => parseTouchRecording(badLabel)).toThrow(/take 0/);
  });
});

describe('touch readout (why it is or isn’t petting)', () => {
  it('says why touch is paused', () => {
    const t = new HandTouch();
    t.update(0, { ...CHAR, behind: 1 }, hand(0, 0));
    expect(t.readout.blocked).toBe('behind');
    t.enabled = false;
    t.update(50, CHAR, hand(0, 0));
    expect(t.readout.blocked).toBe('off');
  });

  it('reports the numbers petting is decided with', () => {
    const { readouts, events } = replayTake(recordLive('pet', 3000, gentleStroke));
    expect(events.some((e) => e.kind === 'start' && e.touch === 'pet')).toBe(true);
    const s = summarize(readouts);
    expect(s.onBody).toBeGreaterThan(0.9);
    expect(s.inBand).toBeGreaterThan(0.6);
    expect(s.longestStrokeMs).toBeGreaterThanOrEqual(600);
    // A hand far away: seen, but not on the body.
    const far = replayTake(recordLive('rest', 500, () => hand(3, 0)));
    expect(far.readouts.at(-1)!.hand!.distance).toBeGreaterThan(HAND_TOUCH.onBody);
  });

  it('never changes what touch decides', () => {
    const take = recordLive('pet', 3000, gentleStroke);
    const a = replayTake(take).events;
    const t = new HandTouch();
    const b = take.frames.flatMap((f) => t.update(f.t, f.char, f.person).map((e) => ({ ...e, t: f.t })));
    expect(a).toEqual(b);
  });
});

/**
 * Real recordings. Committed fixtures (fixtures/touch/*.json, owner-approved) must meet their labels.
 * Local recordings (TOUCH_RECORDINGS=recordings, git-ignored) only print a tuning report.
 */
function load(dir: string) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => ({ file: f, rec: parseTouchRecording(JSON.parse(readFileSync(join(dir, f), 'utf8'))) }));
}

describe('recorded hands', () => {
  const fixtures = load(join(__dirname, '..', 'fixtures', 'touch'));
  it.skipIf(!fixtures.length)('committed recordings meet their labels', () => {
    for (const { file, rec } of fixtures) rec.takes.forEach((take, i) => expect(meetsLabel(take.label, replayTake(take).events), `${file} take ${i} (${take.label})`).not.toBe(false));
  });

  const local = process.env.TOUCH_RECORDINGS;
  it.skipIf(!local)('tuning report for local recordings', () => {
    const rows: string[] = [];
    for (const { file, rec } of load(local!)) {
      rec.takes.forEach((take, i) => {
        const { events, readouts } = replayTake(take);
        const s = summarize(readouts);
        const ok = meetsLabel(take.label, events);
        rows.push(
          `${file} #${i} ${take.label.padEnd(5)} ${ok === null ? '  -  ' : ok ? ' ok  ' : 'MISS '} ` +
            `events [${events.map((e) => (e.kind === 'start' || e.kind === 'end' ? `${e.kind}:${e.touch}` : e.kind)).filter((k) => k !== 'carry').join(' ')}] ` +
            `hand ${s.handFrames}/${s.frames} · on body ${(s.onBody * 100).toFixed(0)}% · moving ${(s.moving * 100).toFixed(0)}% · speed in band ${(s.inBand * 100).toFixed(0)}% ` +
            `(median ${s.speedMedian.toFixed(1)}, p90 ${s.speedP90.toFixed(1)} r/s) · longest stroke ${Math.round(s.longestStrokeMs)} ms`,
        );
      });
    }
    console.log(['', 'Touch recordings (replayed with the current settings):', ...rows].join('\n'));
  });
});
