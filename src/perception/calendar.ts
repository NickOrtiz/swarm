import type { Daypart } from '../core';

/**
 * Local-calendar occasions. Pure and offline: uses only the date it is given
 * (the host's local clock). Seasons assume the Northern Hemisphere for now
 * (configurable later). Holidays are a small, editable, secular-leaning list.
 */
export const OCCASIONS = [
  'winter',
  'spring',
  'summer',
  'autumn',
  'holiday-season',
  'new-year',
  'valentines',
  'april-fools',
  'halloween',
] as const;
export type Occasion = (typeof OCCASIONS)[number];

export function occasionsOn(date: Date): Occasion[] {
  const m = date.getMonth() + 1;
  const d = date.getDate();
  const out: Occasion[] = [];
  out.push(m === 12 || m <= 2 ? 'winter' : m <= 5 ? 'spring' : m <= 8 ? 'summer' : 'autumn');
  if (m === 12) out.push('holiday-season');
  if ((m === 12 && d === 31) || (m === 1 && d === 1)) out.push('new-year');
  if (m === 2 && d === 14) out.push('valentines');
  if (m === 4 && d === 1) out.push('april-fools');
  if (m === 10 && d >= 25) out.push('halloween');
  return out;
}

export function daypartOf(date: Date): Daypart {
  const h = date.getHours();
  if (h >= 5 && h < 11) return 'morning';
  if (h >= 11 && h < 17) return 'day';
  if (h >= 17 && h < 21) return 'evening';
  return 'night';
}
