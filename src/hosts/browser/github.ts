import { parseReleases, REPO, type TopicalItem } from '../../culture';

/**
 * GitHub REST "list releases" (public data, unauthenticated: 60 requests/hour
 * per IP; terms checked 2026-12-08). No token in the browser. One request per
 * watched repo, only when the owner asks (or enabled suggestions allow it).
 */
export async function fetchReleases(repo: string, now: Date): Promise<TopicalItem[]> {
  if (!REPO.test(repo)) throw new Error('invalid repo');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch(`https://api.github.com/repos/${repo}/releases?per_page=5`, {
      headers: { Accept: 'application/vnd.github+json' },
      signal: ctrl.signal,
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
    });
    if (res.status === 403 || res.status === 429) throw new Error('GitHub rate limit reached, try later');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    if (text.length > 500_000) throw new Error('response too large');
    return parseReleases(JSON.parse(text), repo, now);
  } catch (e) {
    throw new Error((e as Error).name === 'AbortError' ? 'timed out' : (e as Error).message);
  } finally {
    clearTimeout(timer);
  }
}
