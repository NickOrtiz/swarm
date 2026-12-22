/** Times in plain words: "in 20 minutes", "tomorrow at 9", "at 3pm". Pure; local time. */
const NUM = '(?:\\d+(?:\\.\\d+)?|an?|one|two|three|four|five|six|seven|eight|nine|ten|fifteen|twenty|thirty)';
const UNIT = '(?:minutes?|mins?|hours?|hrs?|days?|weeks?)';
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const REL = `in (?:half an hour|an hour and a half|${NUM} ${UNIT}(?:(?: and |, | )${NUM} ${UNIT})?)`;
const DAY = `(?:today|tonight|tomorrow(?: morning| afternoon| evening| night)?|this (?:morning|afternoon|evening)|(?:on |next )?(?:${DAYS.join('|')}))`;
const TIME = '(?:(?:at )?(?:noon|midnight|\\d{1,2}:\\d{2}(?: ?[ap]\\.?m\\.?)?|\\d{1,2} ?[ap]\\.?m\\.?)|at \\d{1,2})';
const WHEN = `(?:${REL}|${DAY}(?:,? ${TIME})?|${TIME}(?:,? ${DAY})?)`;

const FIRST = new RegExp(`^(${WHEN})(?:[,:]? (?:to |that |about )?|[,:] ?)(\\S.*)$`, 'i');
const LAST = new RegExp(`^(?:to |that |about )?(\\S.*?),? (${WHEN})$`, 'i');
const ONLY = new RegExp(`^${WHEN}$`, 'i');

/** Split "call mom tomorrow at 9" (either order) into what and when; when is null if none is given. */
export function splitWhen(raw: string): { what: string; when: string | null } {
  const s = raw.trim().replace(/\s+/g, ' ').replace(/(?<![ap]\.m)[.!]+$/i, '');
  if (ONLY.test(s)) return { what: '', when: s };
  const a = FIRST.exec(s);
  if (a) return { what: a[2]!, when: a[1]! };
  const b = LAST.exec(s);
  if (b) return { what: b[1]!, when: b[2]! };
  return { what: s.replace(/^(?:to|that|about) /i, ''), when: null };
}

const WORDS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, fifteen: 15, twenty: 20, thirty: 30 };

/** The moment meant, or null when it isn't clear or has passed. */
export function resolveWhen(when: string, now: Date): Date | null {
  const s = when.toLowerCase().replace(/\s+/g, ' ').trim();
  if (s.startsWith('in ')) {
    if (s === 'in half an hour') return new Date(now.getTime() + 30 * 60_000);
    if (s === 'in an hour and a half') return new Date(now.getTime() + 90 * 60_000);
    const out = new Date(now);
    let ms = 0;
    for (const m of s.matchAll(new RegExp(`(${NUM}) (${UNIT})`, 'g'))) {
      const n = WORDS[m[1]!] ?? Number(m[1]);
      const u = m[2]!;
      // Days keep the time of day, also across a clock change.
      if (/^(day|week)/.test(u) && Number.isInteger(n)) out.setDate(out.getDate() + n * (u.startsWith('week') ? 7 : 1));
      else ms += n * (u.startsWith('week') ? 7 * 86_400_000 : u.startsWith('day') ? 86_400_000 : u.startsWith('h') ? 3600_000 : 60_000);
    }
    const at = new Date(out.getTime() + ms);
    return at > now ? at : null;
  }

  const day = new RegExp(DAY).exec(s)?.[0] ?? null;
  const part = day ? (/(morning|afternoon|evening|night)$/.exec(day)?.[1] ?? null) : null;
  let offset: number | null = null;
  if (day) {
    const i = DAYS.findIndex((d) => day.endsWith(d));
    offset = i >= 0 ? (i - now.getDay() + 7) % 7 || 7 : day.startsWith('tomorrow') ? 1 : 0;
  }
  const at = (days: number, h: number, m: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, h, m);
  const future = (d: Date) => (d > now ? d : null);

  const rest = day ? s.replace(day, '') : s;
  const t = /(noon|midnight)|(\d{1,2})(?::(\d{2}))? ?([ap])?/.exec(rest);
  if (!t) {
    const usual = { morning: 9, afternoon: 15, evening: 18, night: 20 }[part ?? ''] ?? (offset ? 9 : null);
    return usual === null || offset === null ? null : future(at(offset, usual, 0));
  }
  if (t[1] === 'midnight') return future(at((offset ?? 0) + 1, 0, 0)); // the end of that day
  let h = t[1] ? 12 : Number(t[2]);
  const min = Number(t[3] ?? 0);
  if (h > 23 || min > 59) return null;
  let sure = t[1] !== undefined || h === 0 || h > 12;
  if (t[4]) {
    if (h < 1 || h > 12) return null;
    h = (h % 12) + (t[4] === 'p' ? 12 : 0);
    sure = true;
  } else if (!sure && part) {
    h = part === 'morning' ? h % 12 : (h % 12) + 12;
    sure = true;
  }
  if (sure) return future(at(offset ?? 0, h, min)) ?? (offset === null ? at(1, h, min) : null);
  // "At 3", no am or pm: today, the next time a clock shows it; another day, the likely waking hour.
  if (offset) return at(offset, h <= 6 ? h + 12 : h, min);
  const next = [h % 12, (h % 12) + 12].map((x) => at(0, x, min)).find((d) => d > now);
  return next ?? (offset === null ? at(1, h <= 6 ? h + 12 : h, min) : null);
}

/** "today at 3:00 PM", "tomorrow at 9:00 AM", "Fri, Dec 25 at 9:00 AM". */
export function describeWhen(d: Date, now: Date): string {
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).replace(/\u202f/g, ' ');
  const days = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() - new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) / 86_400_000);
  const day = days === 0 ? 'today' : days === 1 ? 'tomorrow' : days === -1 ? 'yesterday' : d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  return `${day} at ${time}`;
}
