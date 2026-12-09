import { describe, expect, it } from 'vitest';
import { DEFAULT_TUNING } from '../src/characters/mote';
import { buildArtifact, detectDomains, gatherContext, generateIdeas, PATTERNS } from '../src/creative';
import { loadFixtureVault } from '../src/app/fixture-vault';
import { LocalInbox } from '../src/app/inbox';
import { World } from '../src/app/world';
import { respondTo } from '../src/cognition/scripted-responder';
import { parseNote } from '../src/knowledge';

const vault = loadFixtureVault();
const NOW = new Date('2026-12-08T12:00:00');

describe('idea generation (template-based)', () => {
  it('detects domains from a prompt', () => {
    expect(detectDomains('an experiment involving guitar, AI and video')).toEqual(['music', 'ai', 'video']);
    expect(detectDomains('hello')).toEqual([]);
  });

  it('uses the owner’s project notes and cites only real notes', () => {
    const domains = detectDomains('experiment with guitar, AI and video');
    const ctx = gatherContext(vault.index, domains, 'experiment with guitar, AI and video');
    expect(ctx.projects.map((p) => p.id)).toContain('proj-riff-videos');
    const ideas = generateIdeas(domains, ctx);
    expect(ideas).toHaveLength(3);
    expect(new Set(ideas.map((i) => i.id)).size).toBe(3);
    for (const i of ideas) {
      expect(i.domains.some((d) => domains.includes(d))).toBe(true);
      for (const s of i.sources) expect(vault.index.notes.has(s)).toBe(true);
      expect(i.pitch).not.toMatch(/\{project\}|\{note\}/);
    }
    expect(generateIdeas(domains, ctx)).toEqual(ideas); // deterministic
    expect(generateIdeas(domains, ctx, 1).map((i) => i.id)).not.toEqual(ideas.map((i) => i.id)); // "more ideas"
  });

  it('every pattern builds a parseable, actionable artifact', () => {
    for (const p of PATTERNS) {
      const idea = generateIdeas(p.needs, gatherContext(vault.index, p.needs, ''), 0, 20).find((i) => i.patternId === p.id)!;
      const art = buildArtifact(idea, vault.index, '2026-12-08');
      expect(art.markdown).toMatch(/## Brief[\s\S]*## Outline[\s\S]*## Shot list[\s\S]*## Next steps/);
      expect(art.markdown).toMatch(/no AI/);
      const note = parseNote(`Inbox/${art.fileName}`, art.markdown);
      expect(note).toMatchObject({ type: 'brief', status: 'provisional' });
    }
  });

  it('responder routes idea requests and never confuses them with advice', () => {
    expect(respondTo('give me an experiment involving guitar, AI and video').knowledge).toMatchObject({ kind: 'create' });
    expect(respondTo('more ideas').knowledge).toMatchObject({ kind: 'create', more: true });
    expect(respondTo('show my ideas').knowledge).toEqual({ kind: 'ideas' });
    expect(respondTo('what should I film this weekend?').knowledge).toMatchObject({ kind: 'create' });
    expect(respondTo('give me some advice').knowledge).toBeUndefined();
  });
});

describe('world: creative partner (M7 gate)', () => {
  function world(mem = new Map<string, string>([['swarm.mote.ritual.daily-word.v1', 'off']])) {
    const storage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
    const w = new World({ seed: 4, tuning: { ...DEFAULT_TUNING }, storage, clock: () => NOW, knowledge: { vault: loadFixtureVault(), inbox: new LocalInbox(storage) } });
    w.dispatch({ type: 'command.wake' });
    for (let i = 0; i < 200; i++) w.tick(16);
    return { w, mem };
  }
  async function run(w: World, ms: number) {
    for (let t = 0; t < ms; t += 16) {
      w.tick(16);
      if (t % 160 === 0) await new Promise((r) => setTimeout(r, 0));
    }
  }

  it('cross-domain idea → accept → brief + shot list → saved to Inbox; remembered across sessions', async () => {
    const { w, mem } = world();
    w.submitPrompt('Give me an experiment involving guitar, AI and video');
    await run(w, 100);
    expect(w.snapshot().current!.kind).toBe('search');
    await run(w, 2200);
    expect(w.snapshot().current!.kind).toBe('discover');
    await run(w, 2000);
    const reply = w.conversation.at(-1)!;
    expect(reply.caption).toBe('IDEAS');
    expect(reply.ideas).toHaveLength(3);
    expect(reply.citations!.map((c) => c.id)).toContain('proj-riff-videos');
    expect(reply.text).toMatch(/template-based, no AI/);

    const first = reply.ideas![0]!;
    expect(w.artifactFor(first.id)).toBeNull(); // not before accepting
    w.setIdeaStatus(first.id, 'accepted');
    expect(w.conversation.at(-1)!.ideas![0]!.status).toBe('accepted');
    const art = w.artifactFor(first.id)!;
    expect(art.markdown).toMatch(/\| # \| Shot \| Framing \| Seconds \|/);
    expect(art.markdown).toMatch(/\[\[proj-/);
    expect(await w.saveArtifact(first.id)).toBe('saved');
    expect(await w.saveArtifact(first.id)).toBe('duplicate');
    w.setIdeaStatus(reply.ideas![1]!.id, 'deferred');
    w.setIdeaStatus(reply.ideas![2]!.id, 'dismissed');

    // New session: ideas and their states persist; dismissed ideas are hidden from the list.
    const again = world(mem).w;
    again.submitPrompt('show my ideas');
    await run(again, 900);
    const list = again.conversation.at(-1)!;
    expect(list.ideas!.map((i) => i.status)).toEqual(['accepted', 'deferred']);
    expect(again.vault!.index.notes.has(art.fileName.replace(/\.md$/, ''))).toBe(true);
  });
});
