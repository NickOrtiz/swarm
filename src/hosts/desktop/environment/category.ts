import type { AppCategory } from '../../../spatial/environment';
import { APP_CATEGORIES } from '../../../spatial/environment';

/**
 * App categories (COMPANIONSHIP.md item 34, director decision 2026-12-17): opt-in, mapped locally from
 * a window's class by a list the owner edits. The class never leaves the adapter; only the category
 * does, and it is never stored or sent anywhere. Off, there is no categoriser and windows carry none.
 */
export type CategoryList = Partial<Record<AppCategory, string[]>>;

/** A starting list for the director's desktop; the owner edits their own copy. */
export const DEFAULT_CATEGORY_LIST: CategoryList = {
  editor: ['code', 'code-oss', 'zed', 'nvim', 'neovide', 'jetbrains-*'],
  terminal: ['com.mitchellh.ghostty', 'ghostty', 'kitty', 'alacritty', 'foot', 'com.apple.Terminal'],
  browser: ['firefox', 'chromium', 'google-chrome', 'brave-browser', 'zen'],
  notes: ['obsidian', 'md.obsidian'],
  media: ['mpv', 'vlc', 'spotify'],
};

/**
 * A categoriser from the owner's list: exact class match, case-insensitive, `*` at the end matches a
 * prefix. Anything unlisted is 'other'. Unknown category names in the list are ignored.
 */
export function categoriser(list: CategoryList): (windowClass: string) => AppCategory {
  const rules: Array<{ cat: AppCategory; exact?: string; prefix?: string }> = [];
  for (const cat of APP_CATEGORIES) {
    for (const raw of list[cat] ?? []) {
      if (typeof raw !== 'string' || !raw.trim()) continue;
      const p = raw.trim().toLowerCase();
      rules.push(p.endsWith('*') ? { cat, prefix: p.slice(0, -1) } : { cat, exact: p });
    }
  }
  return (windowClass) => {
    const c = String(windowClass ?? '').toLowerCase();
    for (const r of rules) if (r.exact === c || (r.prefix !== undefined && c.startsWith(r.prefix))) return r.cat;
    return 'other';
  };
}
