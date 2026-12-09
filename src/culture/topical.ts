import type { Note } from '../knowledge';
import { plain } from '../knowledge';

/**
 * Current context (CULTURE.md): dated, sourced, expiring items — never
 * durable knowledge. Releases come from official GitHub release pages for
 * repos the owner's notes watch. Remote data is untrusted: validated,
 * capped, shown as text, never followed as instructions.
 */
export interface TopicalItem {
  /** Stable id from the real source, e.g. "rel-vitejs-vite-v6-1-0". */
  id: string;
  kind: 'release';
  title: string;
  summary: string;
  sourceUrl: string;
  publisher: string;
  publishedAt: string;
  fetchedAt: string;
  expiresAt: string;
  verificationStatus: 'primary-source';
  repo: string;
}

export interface KV {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const RELEASE_TTL_MS = 3 * 24 * 3600_000;
/** Releases older than this aren't "new". */
export const NEW_WINDOW_MS = 30 * 24 * 3600_000;
export const REPO = /^[A-Za-z0-9_.-]{1,39}\/[A-Za-z0-9_.-]{1,100}$/;

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

/** Validate a GitHub "list releases" response for one repo. */
export function parseReleases(raw: unknown, repo: string, now: Date): TopicalItem[] {
  if (!REPO.test(repo) || !Array.isArray(raw)) return [];
  const out: TopicalItem[] = [];
  for (const r of raw.slice(0, 10)) {
    if (typeof r !== 'object' || r === null) continue;
    const o = r as Record<string, unknown>;
    if (o.draft === true || o.prerelease === true) continue;
    const tag = typeof o.tag_name === 'string' ? o.tag_name.slice(0, 60) : null;
    const url = typeof o.html_url === 'string' && o.html_url.startsWith(`https://github.com/${repo}/releases/`) && !/\s/.test(o.html_url) ? o.html_url : null;
    const published = typeof o.published_at === 'string' && !Number.isNaN(Date.parse(o.published_at)) ? new Date(o.published_at).toISOString() : null;
    if (!tag || !url || !published) continue;
    const name = typeof o.name === 'string' && o.name.trim() ? o.name.trim().slice(0, 120) : tag;
    const body = typeof o.body === 'string' ? plain(o.body.replace(/^#+.*$/gm, '')).slice(0, 280) : '';
    const id = `rel-${slug(repo)}-${slug(tag)}`.slice(0, 80);
    out.push({
      id,
      kind: 'release',
      title: `${repo.split('/')[1]} ${name.includes(tag) ? name : `${name} (${tag})`}`.slice(0, 160),
      summary: body,
      sourceUrl: url,
      publisher: `${repo} (GitHub release)`,
      publishedAt: published,
      fetchedAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + RELEASE_TTL_MS).toISOString(),
      verificationStatus: 'primary-source',
      repo,
    });
  }
  return out;
}

/** Repos watched by notes, with the notes that watch them. */
export function watchlist(notes: Iterable<Note>): Map<string, Note[]> {
  const m = new Map<string, Note[]>();
  for (const n of notes) for (const r of n.watch) m.set(r, [...(m.get(r) ?? []), n]);
  return m;
}

interface CacheEntry {
  repo: string;
  fetchedAt: string;
  items: TopicalItem[];
}

/** Expiring cache of topical items plus shown/dismissed memory and cooldowns. */
export class CultureCache {
  private static KEY = 'swarm.culture.v1';
  constructor(private readonly kv: KV) {}

  private load(): { repos: CacheEntry[]; shown: Record<string, string>; dismissed: string[]; cooldown: Record<string, string>; daily: { day: string; count: number } } {
    try {
      const o = JSON.parse(this.kv.getItem(CultureCache.KEY) ?? '{}') as Record<string, unknown>;
      return {
        repos: Array.isArray(o.repos) ? (o.repos as CacheEntry[]).filter((e) => e && REPO.test(e.repo) && Array.isArray(e.items)) : [],
        shown: (o.shown as Record<string, string>) ?? {},
        dismissed: Array.isArray(o.dismissed) ? (o.dismissed as string[]) : [],
        cooldown: (o.cooldown as Record<string, string>) ?? {},
        daily: (o.daily as { day: string; count: number }) ?? { day: '', count: 0 },
      };
    } catch {
      return { repos: [], shown: {}, dismissed: [], cooldown: {}, daily: { day: '', count: 0 } };
    }
  }
  private save(s: ReturnType<CultureCache['load']>): void {
    this.kv.setItem(CultureCache.KEY, JSON.stringify(s));
  }

  /** Cached items for a repo, and whether they're still within their TTL. */
  get(repo: string, now: Date): { items: TopicalItem[]; fetchedAt: string; fresh: boolean } | null {
    const e = this.load().repos.find((x) => x.repo === repo);
    if (!e) return null;
    return { items: e.items, fetchedAt: e.fetchedAt, fresh: now.getTime() - Date.parse(e.fetchedAt) < RELEASE_TTL_MS };
  }

  put(repo: string, items: TopicalItem[], now: Date): void {
    const s = this.load();
    s.repos = [...s.repos.filter((x) => x.repo !== repo), { repo, fetchedAt: now.toISOString(), items: items.slice(0, 10) }].slice(-20);
    this.save(s);
  }

  markShown(item: TopicalItem, now: Date, unsolicited: boolean): void {
    const s = this.load();
    s.shown[item.id] = now.toISOString();
    if (unsolicited) {
      const day = now.toISOString().slice(0, 10);
      s.daily = s.daily.day === day ? { day, count: s.daily.count + 1 } : { day, count: 1 };
      s.cooldown[item.repo] = new Date(now.getTime() + 3 * 24 * 3600_000).toISOString();
    }
    this.save(s);
  }

  dismiss(item: TopicalItem, now: Date): void {
    const s = this.load();
    if (!s.dismissed.includes(item.id)) s.dismissed.push(item.id);
    s.cooldown[item.repo] = new Date(now.getTime() + 14 * 24 * 3600_000).toISOString();
    this.save(s);
  }

  isShown(id: string): boolean {
    return id in this.load().shown;
  }
  isDismissed(id: string): boolean {
    return this.load().dismissed.includes(id);
  }
  coolingDown(repo: string, now: Date): boolean {
    const until = this.load().cooldown[repo];
    return !!until && Date.parse(until) > now.getTime();
  }
  unsolicitedToday(now: Date): number {
    const d = this.load().daily;
    return d.day === now.toISOString().slice(0, 10) ? d.count : 0;
  }
}

/** New (within the window), not dismissed, newest first. */
export function rankNew(items: TopicalItem[], now: Date, cache: CultureCache): TopicalItem[] {
  return items
    .filter((i) => now.getTime() - Date.parse(i.publishedAt) <= NEW_WINDOW_MS && !cache.isDismissed(i.id))
    .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt) || (a.id < b.id ? -1 : 1));
}
