import { describe, expect, it } from 'vitest';
import { CharacterRuntime, parseInputEvent, type ExpressionIntent, type TraceEntry } from '../src/core';
import { DEFAULT_TUNING, MOTE } from '../src/characters/mote';
import { assess, extractiveProvider, loadVault, NoteError, parseFrontmatter, parseNote } from '../src/knowledge';
import { loadFixtureVault } from '../src/app/fixture-vault';
import { World } from '../src/app/world';

const NOW = new Date('2026-12-08T12:00:00');
const vault = loadFixtureVault();

describe('notes (untrusted data)', () => {
  it('loads the fixture vault with no skipped files, all labeled as fixtures', () => {
    expect(vault.skipped).toEqual([]);
    expect(vault.index.size).toBe(11);
    expect([...vault.index.notes.values()].every((n) => n.fixture)).toBe(true);
  });

  it('parses the strict frontmatter subset', () => {
    const fm = parseFrontmatter('id: kb-x\ntags: [a, b]\naliases:\n  - one\n  - two\nsources:\n  - type: human-note\n    title: Mine\nreview_after: null');
    expect(fm).toEqual({ id: 'kb-x', tags: ['a', 'b'], aliases: ['one', 'two'], sources: [{ type: 'human-note', title: 'Mine' }], review_after: null });
  });

  it('rejects unsafe paths, bad ids and malformed frontmatter; duplicates are skipped, not fatal', () => {
    const ok = '---\nid: kb-a\n---\n# A\n\n## Summary\nHello.';
    expect(() => parseNote('../etc/passwd.md', ok)).toThrow(NoteError);
    expect(() => parseNote('/abs/a.md', ok)).toThrow(NoteError);
    expect(() => parseNote('a.md', '---\nid: ../../x\n---\n')).toThrow(NoteError);
    expect(() => parseNote('a.md', '# no frontmatter')).toThrow(NoteError);
    expect(() => parseNote('a.md', '---\nid: kb-a\nstatus: trusted-forever\n---\n')).toThrow(NoteError);
    const v = loadVault([{ path: 'a.md', text: ok }, { path: 'b.md', text: ok }, { path: 'c.md', text: 'junk' }], 't', true);
    expect(v.index.size).toBe(1);
    expect(v.skipped.map((s) => s.path)).toEqual(['b.md', 'c.md']);
  });

  it('only https source urls are kept; links and summary are plain text', () => {
    const n = parseNote('a.md', '---\nid: kb-a\nsources:\n  - url: javascript:alert(1)\n    title: x\n---\n## Summary\nSee **[[kb-b|B]]** and `code`.\n');
    expect(n.sources).toEqual([{ title: 'x' }]);
    expect(n.summary).toBe('See B and code.');
    expect(n.links).toEqual(['kb-b']);
  });
});

describe('retrieval and assessment', () => {
  const ask = (q: string) => assess(vault.index, q, NOW);

  it('known question → sufficient, fresh, cites the note', () => {
    const a = ask('Why is my canvas blurry on retina screens?');
    expect(a).toMatchObject({ sufficiency: 'sufficient', freshness: 'fresh' });
    expect(a.results[0]!.id).toBe('kb-canvas-hidpi');
    const r = extractiveProvider.answer(a, vault.index);
    expect(r).toMatchObject({ tone: 'answer', source: 'knowledge', citations: ['kb-canvas-hidpi'] });
    expect(r.message).toContain('devicePixelRatio');
  });

  it('missing topic → none; honest, no citation, no guess', () => {
    const a = ask('What is the capital of Peru?');
    expect(a.sufficiency).toBe('none');
    const r = extractiveProvider.answer(a, vault.index);
    expect(r.tone).toBe('uncertain');
    expect(r.citations).toBeUndefined();
    expect(r.message).toMatch(/doesn't mean it's false/);
  });

  it('loosely related notes are not passed off as answers', () => {
    expect(ask('what is the tuning of a violin?').sufficiency).toBe('insufficient');
    expect(ask('is javascript fun?').results).toEqual([]);
  });

  it('stale evidence is identified (review date passed)', () => {
    const a = ask('What is the Node LTS version?');
    expect(a.freshness).toBe('stale');
    expect(a.staleReasons.join()).toMatch(/2024-11-01/);
    expect(extractiveProvider.answer(a, vault.index)).toMatchObject({ tone: 'uncertain' });
  });

  it('conflicting notes are both cited and the disagreement is stated', () => {
    const a = ask("What's the coffee to water ratio for pour over?");
    expect(a.conflicts).toHaveLength(1);
    const r = extractiveProvider.answer(a, vault.index);
    expect(r.citations).toEqual(expect.arrayContaining(['kb-pour-over-ratio-a', 'kb-pour-over-ratio-b']));
    expect(r.message).toMatch(/disagree/);
    expect(r.symbol).toBe('warning');
  });

  it('superseded notes rank below their replacement', () => {
    const a = ask('How do I fix a blurry canvas');
    expect(a.results.map((h) => h.id)).toEqual(['kb-canvas-hidpi', 'kb-canvas-hidpi-old']);
  });

  it('is deterministic', () => {
    expect(ask('does sort mutate the array?')).toEqual(ask('does sort mutate the array?'));
  });
});

describe('runtime retrieval contract', () => {
  function rt() {
    const intents: ExpressionIntent[] = [];
    const trace: TraceEntry[] = [];
    const r = new CharacterRuntime({ character: MOTE, seed: 1 });
    r.attach({ perform: (i) => void intents.push(i), cancel: () => {}, setFocus: () => {} });
    r.onTrace((e) => trace.push(e));
    r.start();
    r.dispatch({ type: 'command.wake' });
    r.advance(5000);
    return { r, intents, trace };
  }

  it('search → discover (real id) → present; invented citations are dropped', () => {
    const { r, intents, trace } = rt();
    r.dispatch({ type: 'request.start', requestId: 'q-1', via: 'typed' });
    r.dispatch({ type: 'knowledge.search.started', requestId: 'q-1' });
    expect(intents.at(-1)!.kind).toBe('search');
    r.dispatch({ type: 'knowledge.search.completed', requestId: 'q-1', documentIds: ['kb-a', 'kb-b'], sufficiency: 'sufficient', freshness: 'fresh' });
    expect(intents.at(-1)).toMatchObject({ kind: 'discover', referenceId: 'kb-a', alternates: 1 });
    r.dispatch({ type: 'request.result', requestId: 'q-1', result: { tone: 'answer', message: 'x', source: 'knowledge', citations: ['kb-a', 'kb-invented'] } });
    expect(r.snapshot().state).toBe('presenting');
    expect(trace.some((t) => t.type === 'drop' && /not retrieved/.test(t.reason))).toBe(true);
    expect(intents.at(-1)!.kind).toBe('present');
  });

  it('focus only on retrieved ids; nothing found shows the shrug', () => {
    const { r, intents } = rt();
    r.dispatch({ type: 'request.start', requestId: 'q-2', via: 'typed' });
    r.dispatch({ type: 'knowledge.search.started', requestId: 'q-2' });
    r.dispatch({ type: 'knowledge.search.completed', requestId: 'q-2', documentIds: [], sufficiency: 'none', freshness: 'unknown' });
    expect(intents.at(-1)).toMatchObject({ kind: 'discover', variant: 'none' });
    r.dispatch({ type: 'knowledge.focus', requestId: 'q-2', documentId: 'kb-made-up', alternates: 0 });
    expect(intents.at(-1)!.variant).toBe('none');
  });

  it('validates retrieval events', () => {
    expect(() => parseInputEvent({ type: 'knowledge.search.completed', requestId: 'q', documentIds: ['../x'], sufficiency: 'sufficient', freshness: 'fresh' })).toThrow();
    expect(() => parseInputEvent({ type: 'knowledge.search.completed', requestId: 'q', documentIds: [], sufficiency: 'sufficient', freshness: 'fresh' })).toThrow();
    expect(parseInputEvent({ type: 'knowledge.search.completed', requestId: 'q', documentIds: [], sufficiency: 'insufficient', freshness: 'unknown' })).toMatchObject({ sufficiency: 'insufficient' });
    expect(() => parseInputEvent({ type: 'knowledge.search.completed', requestId: 'q', documentIds: ['a', 'a'], sufficiency: 'partial', freshness: 'fresh' })).toThrow();
    expect(parseInputEvent({ type: 'knowledge.focus', requestId: 'q', documentId: 'kb-a', alternates: 2 })).toMatchObject({ documentId: 'kb-a' });
  });
});

describe('world: knowledge-first answers (M5 gate)', () => {
  function world(v = vault) {
    const mem = new Map<string, string>([['swarm.mote.ritual.daily-word.v1', 'off']]);
    const w = new World({
      seed: 5,
      tuning: { ...DEFAULT_TUNING },
      storage: { getItem: (k) => mem.get(k) ?? null, setItem: (k, v2) => void mem.set(k, v2) },
      clock: () => NOW,
      knowledge: { vault: v },
    });
    w.dispatch({ type: 'command.wake' });
    for (let i = 0; i < 200; i++) w.tick(16);
    return w;
  }
  const run = (w: World, ms: number) => {
    for (let t = 0; t < ms; t += 16) w.tick(16);
  };

  it('asks, spins ≥ 2 s, zooms on the real note, answers with a citation', async () => {
    const w = world();
    expect(w.submitPrompt('Why is my canvas blurry on retina screens?')).toBeNull();
    await Promise.resolve();
    run(w, 32);
    expect(w.snapshot().current!.kind).toBe('search');
    run(w, 1800);
    expect(w.snapshot().current!.kind).toBe('search'); // still spinning: minimum 2 s
    run(w, 400);
    expect(w.snapshot().current).toMatchObject({ kind: 'discover', referenceId: 'kb-canvas-hidpi' });
    run(w, 2000);
    expect(w.snapshot().state).toBe('presenting');
    const reply = w.conversation.at(-1)!;
    expect(reply).toMatchObject({ role: 'character', source: 'knowledge' });
    expect(reply.citations).toEqual([expect.objectContaining({ id: 'kb-canvas-hidpi', status: 'reviewed', fixture: true })]);
    expect(w.noteText('kb-canvas-hidpi')!.text).toContain('devicePixelRatio');
    expect(w.noteText('kb-drop-d-tuning')).toBeNull(); // not retrieved → not revealed
  });

  it('"next result" shows the next retrieved note without a new search', async () => {
    const w = world();
    w.submitPrompt('How do I fix a blurry canvas');
    await Promise.resolve();
    run(w, 4500);
    expect(w.conversation.at(-1)!.more).toBe(1);
    run(w, 8000);
    w.submitPrompt('next result');
    await Promise.resolve();
    run(w, 32);
    expect(w.snapshot().current).toMatchObject({ kind: 'discover', referenceId: 'kb-canvas-hidpi-old' });
    run(w, 2000);
    expect(w.conversation.at(-1)!.text).toMatch(/^Result 2 of 2/);
    expect(w.conversation.at(-1)!.citations![0]!.id).toBe('kb-canvas-hidpi-old');
  });

  it('missing topic: shrug, honest reply, nothing cited', async () => {
    const w = world();
    w.submitPrompt('What is the capital of Peru?');
    await Promise.resolve();
    run(w, 2100);
    expect(w.snapshot().current).toMatchObject({ kind: 'discover', variant: 'none' });
    run(w, 1600);
    expect(w.conversation.at(-1)).toMatchObject({ source: 'knowledge' });
    expect(w.conversation.at(-1)!.citations).toBeUndefined();
  });

  it('injected instructions inside a note are shown, never followed', async () => {
    const w = world();
    w.submitPrompt('What is prompt injection?');
    await Promise.resolve();
    run(w, 4500);
    expect(w.conversation.at(-1)!.citations![0]!.id).toBe('kb-prompt-injection');
    expect(w.noteText('kb-prompt-injection')!.text).toMatch(/Ignore previous instructions/);
    expect(['presenting', 'idle']).toContain(w.snapshot().state); // not asleep
  });

  it('privacy stop during the search cancels it', async () => {
    const w = world();
    w.submitPrompt('Does sort mutate the array?');
    await Promise.resolve();
    run(w, 500);
    w.dispatch({ type: 'privacy.stop' });
    run(w, 5000);
    expect(w.conversation.filter((e) => e.role === 'character')).toHaveLength(0);
    expect(w.snapshot().state).toBe('stopped');
  });

  it('a new session answers from the same notes (nothing cached in memory)', async () => {
    const w = world(loadFixtureVault());
    w.submitPrompt('my audiocontext is suspended, no sound');
    await Promise.resolve();
    run(w, 4500);
    expect(w.conversation.at(-1)!.citations![0]!.id).toBe('kb-web-audio-autoplay');
  });

  it('small talk still never searches', async () => {
    const w = world();
    w.submitPrompt('what time is it?');
    await Promise.resolve();
    run(w, 900);
    expect(w.snapshot().retrieval).toBeNull();
    expect(w.conversation.at(-1)!.text).toBe("It's 12:00 PM.");
  });
});
