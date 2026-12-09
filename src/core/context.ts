/**
 * Ambient context: when and in what conditions the character exists. Hosts
 * derive it (local calendar, optional weather) and send `context.update`.
 * Characters use it only to choose expressive habits; it is never required.
 */
export const WEATHER = ['clear', 'clouds', 'rain', 'snow', 'storm', 'fog', 'wind'] as const;
export type WeatherCondition = (typeof WEATHER)[number];

export const DAYPARTS = ['morning', 'day', 'evening', 'night'] as const;
export type Daypart = (typeof DAYPARTS)[number];

/** Occasion ids are slugs such as `winter` or `halloween` (see perception/calendar). */
export const OCCASION_ID = /^[a-z0-9-]{1,32}$/;

export interface AmbientContext {
  occasions: string[];
  daypart: Daypart | null;
  weather: { condition: WeatherCondition; mock: boolean } | null;
}

export const EMPTY_CONTEXT: AmbientContext = { occasions: [], daypart: null, weather: null };

/** Conditions under which a habit may occur. Every listed field must match. */
export interface HabitWhen {
  occasions?: string[];
  weather?: WeatherCondition[];
  dayparts?: Daypart[];
}

export function contextMatches(when: HabitWhen | undefined, ctx: AmbientContext): boolean {
  if (!when) return true;
  if (when.occasions && !when.occasions.some((o) => ctx.occasions.includes(o))) return false;
  if (when.weather && !(ctx.weather && when.weather.includes(ctx.weather.condition))) return false;
  if (when.dayparts && !(ctx.daypart && when.dayparts.includes(ctx.daypart))) return false;
  return true;
}

/** Coarse mood of music the character hears (local heuristic; see perception/music-mood). */
export const MUSIC_MOODS = ['groove', 'heavy', 'chill', 'upbeat', 'bright'] as const;
export type MusicMood = (typeof MUSIC_MOODS)[number];
