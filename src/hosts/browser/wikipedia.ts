import { capExtract, contentTerms, isoDay, sourceRelevant, type ExternalSource, type ResearchApi } from '../../knowledge';

/**
 * Wikipedia (English) research adapter. Terms checked 2026-12-08: anonymous
 * browser requests allowed (CORS via origin=*), ≤ 3 concurrent, text under
 * CC BY-SA 4.0 with attribution (link + license) — see docs/IMPLEMENTATION.md.
 * At most 3 requests per lookup, one at a time. Sends only the question's
 * keywords; a generic Api-User-Agent with no personal details.
 */
const API = 'https://en.wikipedia.org/w/api.php';
const SUMMARY = 'https://en.wikipedia.org/api/rest_v1/page/summary/';
const HEADERS = { 'Api-User-Agent': 'Swarm-companion/0.1 (personal, non-commercial)', Accept: 'application/json' };
const LICENSE = { name: 'CC BY-SA 4.0', url: 'https://creativecommons.org/licenses/by-sa/4.0/' };

async function getJson(url: string): Promise<unknown> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch(url, { headers: HEADERS, signal: ctrl.signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (res.status === 429) throw new Error('rate limited by Wikipedia, try later');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    if (text.length > 300_000) throw new Error('response too large');
    return JSON.parse(text);
  } catch (e) {
    throw new Error((e as Error).name === 'AbortError' ? 'timed out' : (e as Error).message);
  } finally {
    clearTimeout(timer);
  }
}

export const wikipedia: ResearchApi = {
  name: 'Wikipedia (en)',
  async lookup(query, now): Promise<ExternalSource | null> {
    const terms = contentTerms(query).join(' ').slice(0, 120);
    if (!terms) return null;
    const q = new URLSearchParams({ action: 'query', list: 'search', srsearch: terms, srlimit: '3', srprop: '', format: 'json', origin: '*', utf8: '1' });
    const raw = (await getJson(`${API}?${q}`)) as { query?: { search?: Array<{ title?: unknown }> } };
    const titles = (raw.query?.search ?? []).map((r) => r.title).filter((t): t is string => typeof t === 'string' && t.length < 200);
    for (const title of titles.slice(0, 2)) {
      const s = (await getJson(SUMMARY + encodeURIComponent(title.replace(/ /g, '_')))) as Record<string, unknown>;
      if (s.type !== 'standard' || typeof s.extract !== 'string' || typeof s.pageid !== 'number') continue;
      const url = (s.content_urls as { desktop?: { page?: unknown } } | undefined)?.desktop?.page;
      if (typeof url !== 'string' || !/^https:\/\/en\.wikipedia\.org\/wiki\/[^\s]+$/.test(url)) continue;
      const t = typeof s.title === 'string' ? s.title.slice(0, 200) : title;
      const { extract, truncated } = capExtract(s.extract);
      const src: ExternalSource = {
        id: `src-wikipedia-${s.pageid}`,
        provider: 'wikipedia',
        title: t,
        url,
        extract,
        truncated,
        license: LICENSE,
        lastModified: typeof s.timestamp === 'string' ? s.timestamp : null,
        accessed: isoDay(now),
      };
      if (sourceRelevant(query, src)) return src;
    }
    return null;
  },
};
