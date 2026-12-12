/**
 * Brand colour schemes, so a character can show it is thinking about a brand
 * (Mote's dots take on its colours while you read about it). Colours only: no
 * logos, marks, names-as-art or other brand assets (director decision,
 * 2026-12-11: Mote keeps its own body).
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
  /**
   * The alias is also an everyday word ("slack", "amazon"): only count it when the
   * answer reads like it is about the company (see `ABOUT_A_COMPANY`).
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

/** Words that make an ambiguous name read as the company ("Slack is a messaging platform…"). */
const ABOUT_A_COMPANY = /\b(company|corporation|inc\.?|brand|software|app|platform|service|founded|headquartered|subsidiary|retailer|streaming|messaging|e-commerce|website)\b/i;

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const PATTERNS = new Map(BRANDS.map((b) => [b.id, new RegExp(`(^|[^\\p{L}\\p{N}])(${b.aliases.map(escape).join('|')})(?=$|[^\\p{L}\\p{N}])`, 'iu')]));

/** The first brand named in a text, as a whole word or phrase (earliest mention wins). */
export function brandIn(text: string): BrandScheme | null {
  let best: { b: BrandScheme; at: number } | null = null;
  for (const b of BRANDS) {
    const m = PATTERNS.get(b.id)!.exec(text);
    if (m && (!best || m.index < best.at)) best = { b, at: m.index };
  }
  return best?.b ?? null;
}

/**
 * Is an answer about this brand? It must name the brand; an ambiguous name must also
 * read like it is about the company (so "slack in the rope" never turns Mote Slack-coloured).
 */
export function answerIsAbout(brand: BrandScheme, answer: string): boolean {
  if (!PATTERNS.get(brand.id)!.test(answer)) return false;
  return !brand.ambiguous || ABOUT_A_COMPANY.test(answer);
}

/** #rrggbb → [r, g, b]. */
export function hexRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
