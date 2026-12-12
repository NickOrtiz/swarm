/**
 * Brand colour schemes, so a character can show it is thinking about a brand
 * (Mote's dots take on its colours while you read about it). Colours only here:
 * logos are local, git-ignored marks (see brand-marks.ts). Besides companies,
 * a few films and bands that fit Mote (director request, 2026-12-12), kept as
 * their own small lists.
 *
 * Provenance: hex values are the widely published primary brand colours,
 * written from general knowledge for this demo. They are approximate and have
 * NOT been checked against each company's current brand guidelines. Plain
 * data; nothing here is fetched or executed.
 */
export interface BrandScheme {
  id: string;
  /** Display name. */
  name: string;
  /** Lowercase words or phrases that name the brand (matched as whole words). */
  aliases: readonly string[];
  /** What it is (default: a company). Decides which words show an answer is about it. */
  kind?: 'company' | 'film' | 'band';
  /**
   * The alias is also an everyday word ("slack", "amazon", "matrix"): only count it when the
   * answer reads like it is about the company, film or band (see `ABOUT`).
   */
  ambiguous?: boolean;
  /** Colours as #rrggbb with their share of the dots (weights need not sum to 1). */
  colors: readonly { hex: string; weight: number }[];
}

export const BRANDS: readonly BrandScheme[] = [
  { id: 'pepsi', name: 'Pepsi', aliases: ['pepsi', 'pepsico'], colors: [{ hex: '#004b93', weight: 0.45 }, { hex: '#c9002b', weight: 0.35 }, { hex: '#ffffff', weight: 0.2 }] },
  { id: 'coca-cola', name: 'Coca-Cola', aliases: ['coca-cola', 'coca cola', 'coke'], colors: [{ hex: '#f40009', weight: 0.75 }, { hex: '#ffffff', weight: 0.25 }] },
  { id: 'google', name: 'Google', aliases: ['google', 'alphabet inc'], colors: [{ hex: '#4285f4', weight: 0.3 }, { hex: '#ea4335', weight: 0.25 }, { hex: '#fbbc05', weight: 0.2 }, { hex: '#34a853', weight: 0.25 }] },
  { id: 'microsoft', name: 'Microsoft', aliases: ['microsoft'], colors: [{ hex: '#f25022', weight: 0.25 }, { hex: '#7fba00', weight: 0.25 }, { hex: '#00a4ef', weight: 0.25 }, { hex: '#ffb900', weight: 0.25 }] },
  { id: 'openai', name: 'OpenAI', aliases: ['openai', 'open ai', 'chatgpt'], colors: [{ hex: '#10a37f', weight: 0.6 }, { hex: '#ffffff', weight: 0.4 }] },
  { id: 'anthropic', name: 'Anthropic', aliases: ['anthropic'], colors: [{ hex: '#d97757', weight: 0.65 }, { hex: '#f0eee6', weight: 0.35 }] },
  { id: 'spotify', name: 'Spotify', aliases: ['spotify'], colors: [{ hex: '#1db954', weight: 0.8 }, { hex: '#ffffff', weight: 0.2 }] },
  { id: 'netflix', name: 'Netflix', aliases: ['netflix'], colors: [{ hex: '#e50914', weight: 0.85 }, { hex: '#ffffff', weight: 0.15 }] },
  { id: 'starbucks', name: 'Starbucks', aliases: ['starbucks'], colors: [{ hex: '#00704a', weight: 0.75 }, { hex: '#ffffff', weight: 0.25 }] },
  { id: 'mcdonalds', name: 'McDonald’s', aliases: ["mcdonald's", 'mcdonalds', 'mcdonald’s'], colors: [{ hex: '#ffc72c', weight: 0.55 }, { hex: '#da291c', weight: 0.45 }] },
  { id: 'ikea', name: 'IKEA', aliases: ['ikea'], colors: [{ hex: '#0058a3', weight: 0.55 }, { hex: '#ffdb00', weight: 0.45 }] },
  { id: 'lego', name: 'LEGO', aliases: ['lego'], colors: [{ hex: '#e3000b', weight: 0.6 }, { hex: '#ffed00', weight: 0.4 }] },
  { id: 'amazon', name: 'Amazon', aliases: ['amazon'], ambiguous: true, colors: [{ hex: '#ff9900', weight: 0.7 }, { hex: '#ffffff', weight: 0.3 }] },
  { id: 'slack', name: 'Slack', aliases: ['slack'], ambiguous: true, colors: [{ hex: '#e01e5a', weight: 0.25 }, { hex: '#36c5f0', weight: 0.25 }, { hex: '#2eb67d', weight: 0.25 }, { hex: '#ecb22e', weight: 0.25 }] },
  { id: 'discord', name: 'Discord', aliases: ['discord'], ambiguous: true, colors: [{ hex: '#5865f2', weight: 0.8 }, { hex: '#ffffff', weight: 0.2 }] },
  { id: 'twitch', name: 'Twitch', aliases: ['twitch'], ambiguous: true, colors: [{ hex: '#9146ff', weight: 0.85 }, { hex: '#ffffff', weight: 0.15 }] },
  { id: 'youtube', name: 'YouTube', aliases: ['youtube'], colors: [{ hex: '#ff0000', weight: 0.75 }, { hex: '#ffffff', weight: 0.25 }] },
  { id: 'meta', name: 'Meta', aliases: ['meta platforms', 'facebook'], colors: [{ hex: '#0866ff', weight: 0.8 }, { hex: '#ffffff', weight: 0.2 }] },
  { id: 'fedex', name: 'FedEx', aliases: ['fedex'], colors: [{ hex: '#4d148c', weight: 0.55 }, { hex: '#ff6600', weight: 0.45 }] },
  { id: 'instagram', name: 'Instagram', aliases: ['instagram'], colors: [{ hex: '#833ab4', weight: 0.3 }, { hex: '#fd1d1d', weight: 0.35 }, { hex: '#fcaf45', weight: 0.35 }] },
];

/** Films that fit Mote (machines, minds, other worlds). Colours approximate, from general knowledge. */
export const FILMS: readonly BrandScheme[] = [
  { id: 'the-matrix', name: 'The Matrix', kind: 'film', aliases: ['the matrix', 'matrix'], ambiguous: true, colors: [{ hex: '#00ff41', weight: 0.7 }, { hex: '#b6ffc4', weight: 0.3 }] },
  { id: 'terminator', name: 'The Terminator', kind: 'film', aliases: ['the terminator', 'terminator'], ambiguous: true, colors: [{ hex: '#ff1a1a', weight: 0.45 }, { hex: '#8a9099', weight: 0.55 }] },
  { id: '2001-a-space-odyssey', name: '2001: A Space Odyssey', kind: 'film', aliases: ['2001: a space odyssey', '2001 a space odyssey', 'a space odyssey', 'hal 9000'], colors: [{ hex: '#ff2a1a', weight: 0.35 }, { hex: '#c0c4c8', weight: 0.45 }, { hex: '#ffd27a', weight: 0.2 }] },
  { id: 'tron', name: 'Tron', kind: 'film', aliases: ['tron', 'tron: legacy', 'tron legacy'], ambiguous: true, colors: [{ hex: '#00e5ff', weight: 0.8 }, { hex: '#ff9a00', weight: 0.2 }] },
  { id: 'ghostbusters', name: 'Ghostbusters', kind: 'film', aliases: ['ghostbusters'], colors: [{ hex: '#e4002b', weight: 0.5 }, { hex: '#ffffff', weight: 0.5 }] },
  { id: 'star-wars', name: 'Star Wars', kind: 'film', aliases: ['star wars', 'death star'], colors: [{ hex: '#ffe81f', weight: 0.4 }, { hex: '#8a8f96', weight: 0.6 }] },
];

/** Bands (Mote dances to music). Colours approximate, from general knowledge. */
export const BANDS: readonly BrandScheme[] = [
  { id: 'slayer', name: 'Slayer', kind: 'band', aliases: ['slayer'], ambiguous: true, colors: [{ hex: '#c8102e', weight: 0.85 }, { hex: '#ffffff', weight: 0.15 }] },
  { id: 'metallica', name: 'Metallica', kind: 'band', aliases: ['metallica'], colors: [{ hex: '#b0b5bb', weight: 0.7 }, { hex: '#ffffff', weight: 0.3 }] },
  { id: 'ac-dc', name: 'AC/DC', kind: 'band', aliases: ['ac/dc', 'acdc', 'ac-dc'], colors: [{ hex: '#ffcc00', weight: 0.6 }, { hex: '#d40000', weight: 0.4 }] },
  { id: 'pink-floyd', name: 'Pink Floyd', kind: 'band', aliases: ['pink floyd', 'the dark side of the moon', 'dark side of the moon'], colors: [{ hex: '#ffffff', weight: 0.3 }, { hex: '#ff3b30', weight: 0.12 }, { hex: '#ff9500', weight: 0.12 }, { hex: '#ffcc00', weight: 0.12 }, { hex: '#34c759', weight: 0.12 }, { hex: '#007aff', weight: 0.11 }, { hex: '#af52de', weight: 0.11 }] },
  { id: 'nirvana', name: 'Nirvana', kind: 'band', aliases: ['nirvana'], ambiguous: true, colors: [{ hex: '#ffe000', weight: 0.8 }, { hex: '#ff4fa3', weight: 0.2 }] },
];

/** Everything that can colour Mote: companies, films and bands. */
export const SCHEMES: readonly BrandScheme[] = [...BRANDS, ...FILMS, ...BANDS];

/** Words that make an ambiguous name read as the company, film or band ("Slack is a messaging platform…"). */
const ABOUT: Record<NonNullable<BrandScheme['kind']>, RegExp> = {
  company: /\b(company|corporation|inc\.?|brand|software|app|platform|service|founded|headquartered|subsidiary|retailer|streaming|messaging|e-commerce|website)\b/i,
  film: /\b(film|movie|directed|director|starring|franchise|sequel|box office|screenplay|cinema)\b/i,
  band: /\b(band|album|albums|thrash|heavy metal|rock|grunge|discography|guitarist|vocalist|drummer|frontman)\b/i,
};

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const PATTERNS = new Map(SCHEMES.map((b) => [b.id, new RegExp(`(^|[^\\p{L}\\p{N}])(${b.aliases.map(escape).join('|')})(?=$|[^\\p{L}\\p{N}])`, 'iu')]));

/** The first brand, film or band named in a text, as a whole word or phrase (earliest mention wins). */
export function brandIn(text: string): BrandScheme | null {
  let best: { b: BrandScheme; at: number } | null = null;
  for (const b of SCHEMES) {
    const m = PATTERNS.get(b.id)!.exec(text);
    if (m && (!best || m.index < best.at)) best = { b, at: m.index };
  }
  return best?.b ?? null;
}

/**
 * Is an answer about this brand? It must name the brand; an ambiguous name must also
 * read like it is about the company, film or band (so "slack in the rope" never turns Mote
 * Slack-coloured, and a maths matrix never brings the green code).
 */
export function answerIsAbout(brand: BrandScheme, answer: string): boolean {
  if (!PATTERNS.get(brand.id)!.test(answer)) return false;
  return !brand.ambiguous || ABOUT[brand.kind ?? 'company'].test(answer);
}

/** #rrggbb → [r, g, b]. */
export function hexRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
