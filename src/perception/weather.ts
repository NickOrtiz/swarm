import type { WeatherCondition } from '../core';

/**
 * Weather readings and their mapping to the character's coarse conditions.
 * Pure and host-free. Remote responses are untrusted data: everything is
 * range-checked before use, and nothing in them is ever executed or shown as markup.
 */
export interface WeatherReading {
  condition: WeatherCondition;
  /** WMO weather interpretation code from the provider. */
  code: number;
  temperatureC: number;
  windKmh: number;
  isDay: boolean;
  /** Provider's observation time (ISO, local to the provider's timezone setting). */
  observedAt: string;
  provider: 'open-meteo';
  /** Extra current details (absent if the provider omitted them). */
  feelsLikeC?: number;
  humidityPct?: number;
  uvIndex?: number;
  /** Today's outlook at this place (provider-local times, "HH:MM"). */
  today?: DayOutlook;
  /** Air quality, when the separate air-quality request succeeded. */
  air?: AirQuality;
}

export interface DayOutlook {
  highC: number;
  lowC: number;
  /** Max chance of precipitation today, 0–100. */
  precipChancePct?: number;
  uvMax?: number;
  /** Local "HH:MM", or absent during polar day/night. */
  sunrise?: string;
  sunset?: string;
}

export const AQI_CATEGORIES = ['good', 'moderate', 'sensitive', 'unhealthy', 'very unhealthy', 'hazardous'] as const;
export type AqiCategory = (typeof AQI_CATEGORIES)[number];

export interface AirQuality {
  /** US AQI (EPA scale, 0–500). */
  usAqi: number;
  category: AqiCategory;
  pm25?: number;
  observedAt: string;
}

/** EPA breakpoints: 0–50 good … 301+ hazardous. */
export function aqiCategory(aqi: number): AqiCategory {
  if (aqi <= 50) return 'good';
  if (aqi <= 100) return 'moderate';
  if (aqi <= 150) return 'sensitive';
  if (aqi <= 200) return 'unhealthy';
  if (aqi <= 300) return 'very unhealthy';
  return 'hazardous';
}

/** WHO UV index bands. */
export function uvBand(uv: number): 'low' | 'moderate' | 'high' | 'very high' | 'extreme' {
  if (uv < 3) return 'low';
  if (uv < 6) return 'moderate';
  if (uv < 8) return 'high';
  if (uv < 11) return 'very high';
  return 'extreme';
}

/** Wind above this (km/h) turns otherwise calm weather into `wind`. */
export const WINDY_KMH = 35;

/** WMO weather code (as used by Open-Meteo) → coarse condition. */
export function conditionFromWmo(code: number, windKmh = 0): WeatherCondition {
  let c: WeatherCondition;
  if (code === 0 || code === 1) c = 'clear';
  else if (code === 2 || code === 3) c = 'clouds';
  else if (code === 45 || code === 48) c = 'fog';
  else if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) c = 'rain';
  else if ((code >= 71 && code <= 77) || code === 85 || code === 86) c = 'snow';
  else if (code >= 95 && code <= 99) c = 'storm';
  else c = 'clouds';
  if ((c === 'clear' || c === 'clouds') && windKmh >= WINDY_KMH) c = 'wind';
  return c;
}

const num = (v: unknown, lo: number, hi: number): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : null);

/** Validate an Open-Meteo `current` response. Returns null if anything is off. */
export function parseOpenMeteoCurrent(raw: unknown): WeatherReading | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const cur = (raw as { current?: Record<string, unknown> }).current;
  if (typeof cur !== 'object' || cur === null) return null;
  const code = num(cur.weather_code, 0, 99);
  const t = num(cur.temperature_2m, -100, 70);
  const w = num(cur.wind_speed_10m, 0, 500);
  const day = num(cur.is_day, 0, 1);
  const time = typeof cur.time === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(cur.time) ? cur.time.slice(0, 16) : null;
  if (code === null || t === null || w === null || day === null || time === null) return null;
  const reading: WeatherReading = { condition: conditionFromWmo(code, w), code, temperatureC: t, windKmh: w, isDay: day === 1, observedAt: time, provider: 'open-meteo' };
  const feels = num(cur.apparent_temperature, -100, 80);
  const hum = num(cur.relative_humidity_2m, 0, 100);
  const uv = num(cur.uv_index, 0, 25);
  if (feels !== null) reading.feelsLikeC = feels;
  if (hum !== null) reading.humidityPct = hum;
  if (uv !== null) reading.uvIndex = uv;
  const today = parseDaily((raw as { daily?: unknown }).daily);
  if (today) reading.today = today;
  return reading;
}

const first = (v: unknown): unknown => (Array.isArray(v) ? v[0] : undefined);
const hhmm = (v: unknown): string | undefined => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v) ? v.slice(11, 16) : undefined);

/** Today's row of an Open-Meteo `daily` block (forecast_days=1). Null if the essentials are missing. */
function parseDaily(raw: unknown): DayOutlook | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const d = raw as Record<string, unknown>;
  const hi = num(first(d.temperature_2m_max), -100, 70);
  const lo = num(first(d.temperature_2m_min), -100, 70);
  if (hi === null || lo === null || lo > hi) return null;
  const out: DayOutlook = { highC: hi, lowC: lo };
  const rainChance = num(first(d.precipitation_probability_max), 0, 100);
  const uvMax = num(first(d.uv_index_max), 0, 25);
  const rise = hhmm(first(d.sunrise));
  const set = hhmm(first(d.sunset));
  if (rainChance !== null) out.precipChancePct = rainChance;
  if (uvMax !== null) out.uvMax = uvMax;
  if (rise) out.sunrise = rise;
  if (set) out.sunset = set;
  return out;
}

/** Validate an Open-Meteo air-quality `current` response (US AQI). */
export function parseAirQuality(raw: unknown): AirQuality | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const cur = (raw as { current?: Record<string, unknown> }).current;
  if (typeof cur !== 'object' || cur === null) return null;
  const aqi = num(cur.us_aqi, 0, 1000);
  const time = typeof cur.time === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(cur.time) ? cur.time.slice(0, 16) : null;
  if (aqi === null || time === null) return null;
  const pm = num(cur.pm2_5, 0, 2000);
  return { usAqi: Math.round(aqi), category: aqiCategory(aqi), ...(pm !== null ? { pm25: pm } : {}), observedAt: time };
}

export interface Place {
  /** Display label, e.g. "Portland, Oregon, United States" (plain text). */
  label: string;
  latitude: number;
  longitude: number;
}

/** Validate an Open-Meteo geocoding response; returns up to `max` places. */
export function parseGeocoding(raw: unknown, max = 5): Place[] {
  if (typeof raw !== 'object' || raw === null) return [];
  const results = (raw as { results?: unknown }).results;
  if (!Array.isArray(results)) return [];
  const out: Place[] = [];
  for (const r of results.slice(0, max)) {
    if (typeof r !== 'object' || r === null) continue;
    const o = r as Record<string, unknown>;
    const lat = num(o.latitude, -90, 90);
    const lon = num(o.longitude, -180, 180);
    const text = (v: unknown) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f<>]/g, '').slice(0, 60) : '');
    const name = text(o.name);
    if (lat === null || lon === null || !name) continue;
    out.push({ label: [name, text(o.admin1), text(o.country)].filter(Boolean).join(', '), latitude: lat, longitude: lon });
  }
  return out;
}

/** Round coordinates to 0.1° (~11 km) before they leave the device. */
export const coarse = (deg: number): number => Math.round(deg * 10) / 10;
