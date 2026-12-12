import { describe, expect, it } from 'vitest';
import { DEFAULT_TUNING, MoteBody, planMote } from '../src/characters/mote';
import { onDark } from '../src/characters/mote/embodiment/render-plan';
import { answerIsAbout, BANDS, BRANDS, brandIn, FILMS, hexRgb, SCHEMES } from '../src/culture/brands';
import { loadFixtureVault } from '../src/app/fixture-vault';
import { LocalInbox } from '../src/app/inbox';
import { World } from '../src/app/world';
import type { ExternalSource, ResearchApi } from '../src/knowledge';
import { isGap } from '../src/cognition/status';

describe('brand colour schemes', () => {
  it('a small, well-formed list: 10–20 brands, unique ids, valid colours and weights', () => {
    expect(BRANDS.length).toBeGreaterThanOrEqual(10);
    expect(BRANDS.length).toBeLessThanOrEqual(20);
    expect(new Set(BRANDS.map((b) => b.id)).size).toBe(BRANDS.length);
    for (const b of BRANDS) {
      expect(b.colors.length).toBeGreaterThan(0);
      for (const c of b.colors) {
        expect(c.hex).toMatch(/^#[0-9a-f]{6}$/);
        expect(c.weight).toBeGreaterThan(0);
      }
      for (const a of b.aliases) expect(a).toBe(a.toLowerCase());
    }
  });

  it.each([
    ['tell me about pepsi', 'pepsi'],
    ['Mote look up OpenAI announcements', 'openai'],
    ['is Coke older than Pepsi?', 'coca-cola'],
    ['what does Coca-Cola own', 'coca-cola'],
    ["who founded McDonald's", 'mcdonalds'],
    ['what is slack', 'slack'],
  ])('“%s” names %s', (text, id) => {
    expect(brandIn(text)?.id).toBe(id);
  });

  it.each(['remote control', 'I googled it', 'a smoked cola recipe', 'what is a theremin', 'metallic paint'])('“%s” names no brand', (text) => {
    expect(brandIn(text)).toBeNull();
  });

  it('an everyday word only counts when the answer is about the company', () => {
    const slack = BRANDS.find((b) => b.id === 'slack')!;
    expect(answerIsAbout(slack, 'Slack is a messaging platform for teams, owned by Salesforce.')).toBe(true);
    expect(answerIsAbout(slack, 'Slack is the part of a rope that hangs loose.')).toBe(false);
    const pepsi = BRANDS.find((b) => b.id === 'pepsi')!;
    expect(answerIsAbout(pepsi, 'Pepsi is a carbonated soft drink.')).toBe(true);
    expect(answerIsAbout(pepsi, 'I found nothing on that.')).toBe(false);
  });

  it('films and bands: small lists of their own, ids unique across everything', () => {
    expect(FILMS.length).toBeLessThanOrEqual(10);
    expect(BANDS.length).toBeLessThanOrEqual(10);
    expect(new Set(SCHEMES.map((b) => b.id)).size).toBe(SCHEMES.length);
    for (const b of [...FILMS, ...BANDS]) for (const a of b.aliases) expect(a).toBe(a.toLowerCase());
  });

  it.each([
    ['tell me about the Matrix movie', 'the-matrix'],
    ['who directed The Terminator', 'terminator'],
    ['what is HAL 9000', '2001-a-space-odyssey'],
    ['look up Slayer the band', 'slayer'],
    ['tell me about Metallica', 'metallica'],
    ['when did AC/DC form', 'ac-dc'],
    ['tell me about Pink Floyd', 'pink-floyd'],
  ])('“%s” names %s', (text, id) => {
    expect(brandIn(text)?.id).toBe(id);
  });

  it('an everyday word only counts when the answer is about the film or band', () => {
    const find = (id: string) => SCHEMES.find((b) => b.id === id)!;
    expect(answerIsAbout(find('the-matrix'), 'The Matrix is a 1999 science fiction film directed by the Wachowskis.')).toBe(true);
    expect(answerIsAbout(find('the-matrix'), 'In mathematics, a matrix is a rectangular array of numbers.')).toBe(false);
    expect(answerIsAbout(find('terminator'), 'In genetics, a terminator is a sequence that marks the end of a gene.')).toBe(false);
    expect(answerIsAbout(find('nirvana'), 'Nirvana was an American rock band formed in Aberdeen, Washington.')).toBe(true);
    expect(answerIsAbout(find('nirvana'), 'Nirvana is a concept in Indian religions.')).toBe(false);
    expect(answerIsAbout(find('slayer'), 'Slayer was an American thrash metal band from Huntington Park.')).toBe(true);
    expect(answerIsAbout(find('metallica'), 'Metallica is an American heavy metal band.')).toBe(true);
  });

  it('dark brand colours are lifted to read on the dark field, keeping their hue', () => {
    const navy = hexRgb('#004b93'); // Pepsi blue
    const lifted = onDark(navy);
    const l = (Math.max(...lifted) + Math.min(...lifted)) / 2 / 255;
    expect(l).toBeGreaterThan(0.5);
    expect(lifted[2]).toBeGreaterThan(lifted[0] + 100); // still blue
    expect(onDark([255, 255, 255])).toEqual([255, 255, 255]);
    expect(onDark(hexRgb('#ffc72c'))).toEqual(hexRgb('#ffc72c')); // already light
  });
});

describe('Mote tinted in a brand’s colours (body and plan)', () => {
  it('dots take the colours by weight, fade in, keep the body, and fade back out', () => {
    const b = new MoteBody(2, DEFAULT_TUNING);
    b.setViewport(800, 800);
    b.perform({ requestId: 'p', kind: 'present', intensity: 0.5, reason: 't' } as never);
    for (let i = 0; i < 60; i++) b.step(16);
    const before = b.particles.map((p) => [p.x, p.y]);
    b.setTint([
      { rgb: [255, 0, 0], weight: 3 },
      { rgb: [0, 0, 255], weight: 1 },
    ]);
    b.step(16);
    expect(b.tintAmount).toBeGreaterThan(0);
    expect(b.tintAmount).toBeLessThan(0.2); // fades in, not a cut
    for (let i = 0; i < 90; i++) b.step(16);
    expect(b.tintAmount).toBeGreaterThan(0.95);
    const reds = b.particles.filter((p) => b.tintColor(p.id)![0] === 255).length;
    expect(reds / b.particles.length).toBeGreaterThan(0.6);
    expect(reds / b.particles.length).toBeLessThan(0.9);
    const plan = planMote(b, 800, 800);
    expect(plan.dots.some((d) => d.rgb[0] > 200 && d.rgb[1] < 80)).toBe(true);
    // Colour only: the dots still move as Mote (same number, same place roughly).
    expect(b.particles.length).toBe(before.length);
    b.setTint(null);
    for (let i = 0; i < 200; i++) b.step(16);
    expect(b.tintAmount).toBe(0);
    expect(b.tintColor(0)).toBeNull();
  });
});

describe('world: asking about a brand', () => {
  const NOW = new Date('2026-12-11T12:00:00');
  const PEPSI: ExternalSource = {
    id: 'src-wikipedia-1234',
    provider: 'wikipedia',
    title: 'Pepsi',
    url: 'https://en.wikipedia.org/wiki/Pepsi',
    extract: 'Pepsi is a carbonated soft drink with a cola flavor, manufactured by PepsiCo.',
    truncated: false,
    license: { name: 'CC BY-SA 4.0', url: 'https://creativecommons.org/licenses/by-sa/4.0/' },
    lastModified: null,
    accessed: '2026-12-11',
  };
  function world(source: ExternalSource | null) {
    const mem = new Map<string, string>([['swarm.mote.ritual.daily-word.v1', 'off']]);
    const storage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
    const research: ResearchApi = { name: 'fake', lookup: async () => source };
    const w = new World({ seed: 9, tuning: { ...DEFAULT_TUNING }, storage, clock: () => NOW, knowledge: { vault: loadFixtureVault(), inbox: new LocalInbox(storage), research } });
    w.dispatch({ type: 'command.wake' });
    for (let i = 0; i < 200; i++) w.tick(16);
    w.setResearchEnabled(true);
    return w;
  }
  async function run(w: World, ms: number) {
    for (let t = 0; t < ms; t += 16) {
      w.tick(16);
      if (t % 160 === 0) await new Promise((r) => setTimeout(r, 0));
    }
  }

  it('no colours while searching; Pepsi colours once the Wikipedia answer is presented; Mote’s own after', async () => {
    const w = world(PEPSI);
    w.submitPrompt('tell me about pepsi');
    await run(w, 2000);
    expect(w.brandShown).toBeNull(); // the loading animation stays Mote's own
    let shown = false;
    for (let i = 0; i < 40 && !shown; i++) {
      await run(w, 200);
      shown = w.brandShown?.id === 'pepsi';
    }
    expect(shown).toBe(true);
    expect(w.snapshot().state).toBe('presenting');
    await run(w, 1200);
    expect(w.body.tintAmount).toBeGreaterThan(0.9);
    // Presenting ends: the colours go.
    for (let i = 0; i < 100 && w.snapshot().state === 'presenting'; i++) await run(w, 500);
    expect(w.snapshot().state).not.toBe('presenting');
    expect(w.brandShown).toBeNull();
    await run(w, 4000);
    expect(w.body.tintAmount).toBe(0);
  });

  it('no answer about the brand, no colours', async () => {
    const w = world(null);
    w.submitPrompt('tell me about pepsi');
    await run(w, 12000);
    expect(w.brandShown).toBeNull();
    expect(w.body.tintAmount).toBe(0);
  });

  it('an answer found on Wikipedia is not a gap: Iris doesn’t step in (default "gaps" mode)', async () => {
    const w = world(PEPSI);
    w.submitPrompt('tell me about pepsi');
    let fronted = false;
    for (let i = 0; i < 120; i++) {
      await run(w, 200);
      if (w.snapshot().state === 'guest') fronted = true;
    }
    expect(fronted).toBe(false);
    expect(w.conversation.some((e) => e.speaker === 'Iris')).toBe(false);
  });

  it('a real gap still counts: notes short and research found nothing or failed', () => {
    const base = { query: 'q', notes: null, matches: [], sufficiency: 'none', freshness: 'unknown', more: 0 } as never as Parameters<typeof isGap>[0];
    expect(isGap({ ...base, research: 'found' })).toBe(false);
    expect(isGap({ ...base, research: 'nothing' })).toBe(true);
    expect(isGap({ ...base, research: 'failed' })).toBe(true);
    expect(isGap({ ...base, research: 'off' })).toBe(true);
    expect(isGap({ ...base, sufficiency: 'sufficient', research: 'off' })).toBe(false);
  });

  it('privacy stop clears the colours at once', async () => {
    const w = world(PEPSI);
    w.submitPrompt('tell me about pepsi');
    for (let i = 0; i < 60 && !w.brandShown; i++) await run(w, 200);
    expect(w.brandShown?.id).toBe('pepsi');
    w.dispatch({ type: 'privacy.stop' });
    expect(w.brandShown).toBeNull();
  });
});
