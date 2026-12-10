import type { WeatherApi } from '../../app/weather';
import { parseAirQuality, parseGeocoding, parseOpenMeteoCurrent, type AirQuality, type Place, type WeatherReading } from '../../perception/weather';

/**
 * Open-Meteo (free tier, non-commercial use, no API key; CC BY 4.0 with
 * attribution — see docs/IMPLEMENTATION.md). Requests carry only rounded
 * coordinates or the typed city name: no cookies, no referrer.
 */
const FORECAST = 'https://api.open-meteo.com/v1/forecast';
const GEOCODE = 'https://geocoding-api.open-meteo.com/v1/search';
const AIR = 'https://air-quality-api.open-meteo.com/v1/air-quality';

async function getJson(url: string): Promise<unknown> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch(url, { signal: ctrl.signal, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const type = res.headers.get('content-type') ?? '';
    if (!type.includes('json')) throw new Error('unexpected response type');
    const text = await res.text();
    if (text.length > 200_000) throw new Error('response too large');
    return JSON.parse(text);
  } catch (e) {
    throw new Error((e as Error).name === 'AbortError' ? 'timed out' : (e as Error).message);
  } finally {
    clearTimeout(timer);
  }
}

export const openMeteo: WeatherApi = {
  async current(latitude, longitude): Promise<WeatherReading> {
    const q = new URLSearchParams({
      latitude: latitude.toFixed(1),
      longitude: longitude.toFixed(1),
      current: 'temperature_2m,weather_code,wind_speed_10m,is_day,apparent_temperature,relative_humidity_2m,uv_index',
      daily: 'temperature_2m_max,temperature_2m_min,precipitation_probability_max,uv_index_max,sunrise,sunset',
      forecast_days: '1',
      timezone: 'auto',
    });
    const reading = parseOpenMeteoCurrent(await getJson(`${FORECAST}?${q}`));
    if (!reading) throw new Error('unexpected data');
    return reading;
  },
  async airQuality(latitude, longitude): Promise<AirQuality> {
    const q = new URLSearchParams({ latitude: latitude.toFixed(1), longitude: longitude.toFixed(1), current: 'us_aqi,pm2_5', timezone: 'auto' });
    const air = parseAirQuality(await getJson(`${AIR}?${q}`));
    if (!air) throw new Error('unexpected data');
    return air;
  },
  async geocode(name): Promise<Place[]> {
    const q = new URLSearchParams({ name, count: '5', language: 'en', format: 'json' });
    return parseGeocoding(await getJson(`${GEOCODE}?${q}`));
  },
  position() {
    return new Promise((resolve, reject) => {
      if (!('geolocation' in navigator)) return reject(new Error('not supported'));
      navigator.geolocation.getCurrentPosition(
        (p) => resolve({ latitude: p.coords.latitude, longitude: p.coords.longitude }),
        (err) => reject(new Error(err.code === err.PERMISSION_DENIED ? 'permission denied' : err.code === err.TIMEOUT ? 'timed out' : 'not available')),
        { enableHighAccuracy: false, timeout: 10_000, maximumAge: 30 * 60 * 1000 },
      );
    });
  },
};
