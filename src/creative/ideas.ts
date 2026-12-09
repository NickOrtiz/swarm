import type { KnowledgeIndex, Note } from '../knowledge';
import { tokenize } from '../knowledge';
import { DOMAIN_WORDS, DOMAINS, PATTERNS, type Domain, type Pattern } from './patterns';

/**
 * Template-based idea generation (no model): detect the requested domains,
 * gather the owner's relevant project and knowledge notes, and rank original
 * experiment patterns by fit. Deterministic; `round` gives a different set.
 */
export interface Idea {
  /** Stable id: pattern + project, e.g. "idea-riff-to-particles-proj-riff-videos". */
  id: string;
  patternId: string;
  title: string;
  pitch: string;
  domains: Domain[];
  effort: Pattern['effort'];
  firstStep: string;
  /** Note ids the idea draws on (real retrieved notes only). */
  sources: string[];
}

export function detectDomains(text: string): Domain[] {
  const words = new Set(tokenize(text).concat(text.toLowerCase().match(/[a-z]+/g) ?? []));
  return DOMAINS.filter((d) => DOMAIN_WORDS[d].some((w) => words.has(w)));
}

function noteDomains(n: Note): Domain[] {
  return detectDomains(`${n.title} ${n.tags.join(' ')} ${n.aliases.join(' ')}`);
}

export interface IdeaContext {
  projects: Note[];
  notes: Note[];
}

/** Relevant project and knowledge notes for the requested domains. */
export function gatherContext(index: KnowledgeIndex, domains: readonly Domain[], prompt: string): IdeaContext {
  const all = [...index.notes.values()].filter((n) => n.status !== 'superseded');
  const score = (n: Note) => {
    const nd = noteDomains(n);
    const overlap = nd.filter((d) => domains.includes(d)).length;
    const words = new Set(tokenize(prompt));
    const direct = tokenize(`${n.title} ${n.aliases.join(' ')}`).filter((t) => words.has(t)).length;
    return overlap * 2 + direct;
  };
  const rank = (xs: Note[]) =>
    xs
      .map((n) => ({ n, s: score(n) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s || (a.n.id < b.n.id ? -1 : 1))
      .map((x) => x.n);
  return {
    projects: rank(all.filter((n) => n.type === 'project')).slice(0, 3),
    notes: rank(all.filter((n) => n.type !== 'project')).slice(0, 3),
  };
}

const fill = (s: string, ctx: IdeaContext) =>
  s.replace(/\{project\}/g, ctx.projects[0]?.title ?? 'your project').replace(/\{note\}/g, ctx.notes[0] ? `“${ctx.notes[0].title}”` : 'a note of yours');

export function generateIdeas(domainsIn: readonly Domain[], ctx: IdeaContext, round = 0, count = 3): Idea[] {
  const domains = domainsIn.length ? domainsIn : (['music', 'video', 'visual'] as Domain[]);
  const ranked = PATTERNS.map((p) => {
    const hit = p.needs.filter((d) => domains.includes(d)).length;
    const covered = domains.filter((d) => p.needs.includes(d)).length;
    return { p, s: hit * 3 + covered * 2 - (p.needs.length - hit) };
  })
    .filter((x) => x.p.needs.some((d) => domains.includes(d)))
    .sort((a, b) => b.s - a.s || (a.p.id < b.p.id ? -1 : 1));
  const start = (round * count) % Math.max(1, ranked.length);
  const pick = [...ranked.slice(start), ...ranked.slice(0, start)].slice(0, count);
  return pick.map(({ p }) => {
    const project = ctx.projects.find((n) => noteDomains(n).some((d) => p.needs.includes(d))) ?? ctx.projects[0];
    const note = ctx.notes.find((n) => noteDomains(n).some((d) => p.needs.includes(d)));
    const local: IdeaContext = { projects: project ? [project] : [], notes: note ? [note] : ctx.notes };
    return {
      id: `idea-${p.id}${project ? `-${project.id}` : ''}`.slice(0, 80),
      patternId: p.id,
      title: p.title,
      pitch: fill(p.pitch, local),
      domains: [...p.needs],
      effort: p.effort,
      firstStep: p.firstStep,
      sources: [project?.id, local.notes[0]?.id].filter((x): x is string => !!x),
    };
  });
}
