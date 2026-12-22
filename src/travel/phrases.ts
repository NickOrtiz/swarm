/** "Go to the laptop" and "tell the laptop: …", typed or said. Only devices the owner has named count. */
export interface Place {
  id: string;
  /** What the owner calls it, lower case; the first is the one shown. */
  names: readonly string[];
}

export type TravelRequest = { kind: 'go'; to: string } | { kind: 'tell'; to: string; text: string };

/** What the owner may call each device: its full name, or any word in it that no other device shares. */
export function placesFrom(devices: ReadonlyArray<{ id: string; name: string }>): Place[] {
  const words = (n: string) => n.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2 && !COMMON.has(w));
  return devices.map((d) => {
    const others = new Set(devices.filter((o) => o !== d).flatMap((o) => words(o.name)));
    return { id: d.id, names: [...new Set([d.name.toLowerCase(), ...words(d.name).filter((w) => !others.has(w))])] };
  });
}
/** Words that would catch ordinary requests ("go to the…", "tell me…"). */
const COMMON = new Set(['the', 'and', 'sleep', 'bed', 'home', 'work', 'you', 'him', 'her', 'them', 'everyone']);

const CALLED = /^(?:(?:hey )?mote[,\s]+)?(?:please\s+)?/i;

export function parseTravelRequest(input: string, places: readonly Place[]): TravelRequest | null {
  const s = input.trim().replace(CALLED, '');
  const go = /^(?:go|move|hop|jump|travel)(?: over| back)? to (?:the |my )?(.+?)(?:,? please)?[.!?]*$/i.exec(s);
  if (go) {
    const name = go[1]!.toLowerCase();
    const p = places.find((x) => x.names.includes(name));
    return p ? { kind: 'go', to: p.id } : null; // "go to sleep" is somebody else's
  }
  const tell = /^tell (?:the |my )?([\s\S]+)$/i.exec(s);
  if (!tell) return null;
  const rest = tell[1]!;
  // The longest name first, so "linux laptop" isn't read as "linux".
  const named = places.flatMap((p) => p.names.map((n) => ({ id: p.id, n }))).sort((a, b) => b.n.length - a.n.length);
  for (const { id, n } of named) {
    if (rest.slice(0, n.length).toLowerCase() !== n) continue;
    const m = /^(?:\s*[:,]\s*|\s+)(?:(?:that|to)\s+)?([\s\S]*\S)\s*$/i.exec(rest.slice(n.length));
    if (m) return { kind: 'tell', to: id, text: m[1]! };
  }
  return null;
}
