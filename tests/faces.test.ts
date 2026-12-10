import { describe, expect, it } from 'vitest';
import { FACE_SYMBOLS, parseRequestResult, type FaceSymbol } from '../src/core';
import { DEFAULT_TUNING, MoteBody } from '../src/characters/mote';
import { FACES } from '../src/characters/mote/embodiment/faces';
import { faceReply } from '../src/cognition/face-talk';
import { respondTo } from '../src/cognition/scripted-responder';
import { describeIntent } from '../src/communication/text-embodiment';

const normalize = (s: string) =>
  s
    .toLowerCase()
    .replace(/[’']/g, "'")
    .replace(/[^\p{L}\p{N}?' ]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
const ask = (s: string) => faceReply(s, normalize(s))?.symbol ?? null;

describe("Mote's faces", () => {
  it('every face is a small set of dots on the front of the body, and no two are alike', () => {
    for (const f of FACE_SYMBOLS) {
      const spots = FACES[f];
      expect(spots.length, f).toBeGreaterThanOrEqual(10);
      expect(spots.length, f).toBeLessThanOrEqual(40);
      for (const s of spots) {
        expect(Math.abs(s.x), f).toBeLessThan(0.65);
        expect(Math.abs(s.y), f).toBeLessThan(0.6);
      }
    }
    const key = (f: FaceSymbol) => JSON.stringify(FACES[f].map((p) => [p.x.toFixed(2), p.y.toFixed(2)]));
    expect(new Set(FACE_SYMBOLS.map(key)).size).toBe(FACE_SYMBOLS.length);
  });

  it('the original smile is unchanged', () => {
    const mouth = Array.from({ length: 11 }, (_, i) => {
      const x = -0.42 + (0.84 * i) / 10;
      return { x, y: 0.18 + 0.2 * (1 - (x / 0.42) ** 2) };
    });
    const eyes = [
      { x: -0.3, y: -0.28 },
      { x: -0.34, y: -0.22 },
      { x: 0.3, y: -0.28 },
      { x: 0.34, y: -0.22 },
    ];
    const want = [...mouth, ...eyes];
    expect(FACES.smile).toHaveLength(want.length);
    FACES.smile.forEach((p, i) => {
      expect(p.x).toBeCloseTo(want[i]!.x, 9);
      expect(p.y).toBeCloseTo(want[i]!.y, 9);
    });
  });

  const after = (face: FaceSymbol) => {
    const body = new MoteBody(3, { ...DEFAULT_TUNING });
    body.setViewport(1200, 800);
    body.perform({ requestId: face, kind: 'present', intensity: 1, durationMs: 4000, symbol: face, message: 'x' });
    for (let i = 0; i < 90; i++) body.step(16); // well into the hold
    const xs = body.particles.map((p) => p.x);
    const ys = body.particles.map((p) => p.y);
    const mean = (a: number[]) => a.reduce((s, v) => s + v, 0) / a.length;
    expect(xs.every(Number.isFinite) && ys.every(Number.isFinite)).toBe(true);
    return { mx: mean(xs), my: mean(ys), width: Math.max(...xs) - Math.min(...xs), body };
  };

  it('each face comes with readable body language, not just the face', () => {
    const smile = after('smile');
    expect(after('sad').my).toBeGreaterThan(smile.my + 0.03); // slumps
    expect(after('embarrassed').mx).toBeLessThan(smile.mx - 0.05); // turns away
    expect(after('cringe').width).toBeLessThan(smile.width * 0.95); // recoils narrow
    expect(after('angry').width).toBeGreaterThan(smile.width); // puffs up
    for (const f of FACE_SYMBOLS) {
      const { body } = after(f);
      expect(body.figureAmount, f).toBeLessThan(0.05); // a face forms on the body, never as a detached figure
    }
  });

  it('faces are valid shared symbols, and the text alternative says what Mote did', () => {
    expect(parseRequestResult({ tone: 'acknowledge', message: 'x', source: 'scripted', symbol: 'goofy' })).toMatchObject({ symbol: 'goofy' });
    const t = (symbol: FaceSymbol) => describeIntent({ requestId: 'r', kind: 'present', intensity: 1, symbol, message: '(x)' }, 'Mote');
    expect(t('sad')).toBe('Mote makes a sad face and slumps a little. (x)');
    expect(t('cringe')).toBe('Mote winces and recoils. (x)');
    expect(t('smile')).toBe('Mote smiles. (x)');
  });
});

describe('asking for a face', () => {
  it('mirrors a typed emoji', () => {
    expect(ask('😢')).toBe('sad');
    expect(ask('😡')).toBe('angry');
    expect(ask('😳')).toBe('embarrassed');
    expect(ask('🤪')).toBe('goofy');
    expect(ask('😬')).toBe('cringe');
    expect(ask('🙂')).toBe('smile');
    expect(ask('lol 🤪')).toBe('goofy');
  });

  it('understands "make a … face" and "be/look …"', () => {
    expect(ask('make a sad face')).toBe('sad');
    expect(ask('show me your angry face')).toBe('angry');
    expect(ask('can you pull a goofy face?')).toBe('goofy');
    expect(ask('be shy')).toBe('embarrassed');
    expect(ask('look grumpy')).toBe('angry');
    expect(ask("that's so cringe")).toBe('cringe');
    expect(ask('cringe')).toBe('cringe');
  });

  it('leaves ordinary sentences alone', () => {
    for (const p of ['what does a sad song look like?', 'look at the cross', 'be quiet', 'why is the baby crying?', 'tell me something funny', 'is this cringe worthy design?']) {
      expect(ask(p), p).toBeNull();
    }
  });

  it('care comes first: someone saying they feel sad gets the caring reply, not a mirrored face', () => {
    expect(respondTo("i'm sad").result.symbol).toBe('heart');
    expect(respondTo('feeling really sad 😢').result.symbol).toBe('heart');
    expect(respondTo('make a sad face').result).toMatchObject({ symbol: 'sad', message: '(makes a sad face)' });
    expect(respondTo('bad mote').result.symbol).toBe('sad');
  });
});
