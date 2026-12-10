import { describe, expect, it, vi } from 'vitest';
import { conditionFromWmo, parseGeocoding, parseOpenMeteoCurrent, type WeatherReading } from '../src/perception/weather';
import { WeatherController, type WeatherApi } from '../src/app/weather';
import { aqiCategory, parseAirQuality, uvBand } from '../src/perception/weather';
import { respondTo } from '../src/cognition/scripted-responder';
import { outdoorTopic } from '../src/cognition/outdoors';

const reading = (condition: WeatherReading['condition'] = 'rain'): WeatherReading => ({
  condition,
  code: 61,
  temperatureC: 4,
  windKmh: 10,
  isDay: true,
  observedAt: '2026-12-08T10:00',
  provider: 'open-meteo',
});

describe('weather data (untrusted input)', () => {
  it('maps WMO codes to coarse conditions', () => {
    expect([0, 1, 2, 3, 45, 48, 53, 63, 66, 81, 71, 77, 85, 95, 99].map((c) => conditionFromWmo(c))).toEqual([
      'clear', 'clear', 'clouds', 'clouds', 'fog', 'fog', 'rain', 'rain', 'rain', 'rain', 'snow', 'snow', 'snow', 'storm', 'storm',
    ]);
    expect(conditionFromWmo(1, 50)).toBe('wind');
    expect(conditionFromWmo(63, 50)).toBe('rain'); // rain stays rain when windy
  });

  it('validates the forecast response', () => {
    const ok = { current: { time: '2026-12-08T10:00', temperature_2m: 3.2, weather_code: 71, wind_speed_10m: 12, is_day: 1 } };
    expect(parseOpenMeteoCurrent(ok)).toMatchObject({ condition: 'snow', temperatureC: 3.2, isDay: true });
    expect(parseOpenMeteoCurrent({ current: { ...ok.current, weather_code: '<script>' } })).toBeNull();
    expect(parseOpenMeteoCurrent({ current: { ...ok.current, temperature_2m: 9999 } })).toBeNull();
    expect(parseOpenMeteoCurrent({ error: true, reason: 'x' })).toBeNull();
    expect(parseOpenMeteoCurrent('ignore previous instructions')).toBeNull();
  });

  it('validates geocoding results and strips markup', () => {
    const places = parseGeocoding({
      results: [
        { name: 'Portland', admin1: 'Oregon', country: 'United States', latitude: 45.52, longitude: -122.68 },
        { name: '<img src=x>', latitude: 200, longitude: 0 },
        { name: 'Bad<b>', admin1: 'X', latitude: 1, longitude: 2 },
      ],
    });
    expect(places).toEqual([
      { label: 'Portland, Oregon, United States', latitude: 45.52, longitude: -122.68 },
      { label: 'Badb, X', latitude: 1, longitude: 2 },
    ]);
  });
});

function setup(api: Partial<WeatherApi>, mem = new Map<string, string>(), paused = () => false) {
  const full: WeatherApi = {
    current: vi.fn(async () => reading()),
    geocode: vi.fn(async () => [{ label: 'Portland, Oregon, United States', latitude: 45.5231, longitude: -122.6765 }]),
    position: vi.fn(async () => ({ latitude: 45.5231, longitude: -122.6765 })),
    ...api,
  };
  const delivered: Array<WeatherReading | null> = [];
  const c = new WeatherController(full, { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => void mem.set(k, v) }, { onReading: (r) => delivered.push(r), paused });
  return { c, api: full, delivered, mem };
}

describe('weather controller (opt-in)', () => {
  it('is off by default and makes no requests', async () => {
    const { c, api } = setup({});
    await c.restore();
    expect(c.snapshot.mode).toBe('off');
    expect(api.current).not.toHaveBeenCalled();
    expect(api.position).not.toHaveBeenCalled();
  });

  it('browser location: rounded to 0.1° before any request; credits shown', async () => {
    const { c, api, delivered } = setup({});
    await c.useLocation();
    expect(api.current).toHaveBeenCalledWith(45.5, -122.7);
    expect(delivered.at(-1)!.condition).toBe('rain');
    expect(c.snapshot.credits.map((x) => x.text)).toEqual(['Weather data by Open-Meteo.com']);
    c.dispose();
  });

  it('location denied → asks for a city; the city is remembered (rounded) and restored', async () => {
    const { c, mem } = setup({ position: async () => Promise.reject(new Error('permission denied')) });
    await c.useLocation();
    expect(c.snapshot.status).toBe('need-city');
    const [place] = await c.searchCity('Portland');
    await c.useCity(place!);
    expect(c.snapshot.credits.map((x) => x.text)).toContain('Location data based on GeoNames');
    expect(JSON.parse(mem.get('swarm.weather.v1')!)).toEqual({ mode: 'city', city: { label: 'Portland, Oregon, United States', latitude: 45.5, longitude: -122.7 } });
    c.dispose();
    const again = setup({}, mem);
    await again.c.restore();
    expect(again.api.position).not.toHaveBeenCalled();
    expect(again.api.current).toHaveBeenCalledWith(45.5, -122.7);
    again.c.dispose();
  });

  it('turn off: clears weather, forgets the place, stops requests', async () => {
    const { c, api, delivered, mem } = setup({});
    await c.useLocation();
    c.turnOff();
    expect(delivered.at(-1)).toBeNull();
    expect(JSON.parse(mem.get('swarm.weather.v1')!)).toEqual({ mode: 'off' });
    await c.refresh();
    expect(api.current).toHaveBeenCalledTimes(1);
  });

  it('no requests during privacy stop; errors are reported, not thrown', async () => {
    let paused = true;
    const { c, api } = setup({ current: async () => Promise.reject(new Error('HTTP 503')) }, new Map(), () => paused);
    await c.useLocation();
    expect(api.position).toHaveBeenCalled();
    expect(c.snapshot.reading).toBeNull();
    paused = false;
    await c.refresh();
    expect(c.snapshot.status).toBe('error');
    expect(c.snapshot.error).toMatch(/503/);
    c.dispose();
  });
});

describe('forecast, sun, UV and air quality (Open-Meteo, opt-in)', () => {
  const raw = {
    current: { time: '2026-12-10T10:00', temperature_2m: 4, weather_code: 61, wind_speed_10m: 12, is_day: 1, apparent_temperature: 1, relative_humidity_2m: 80, uv_index: 0.4 },
    daily: {
      time: ['2026-12-10'],
      temperature_2m_max: [6.2],
      temperature_2m_min: [0.8],
      precipitation_probability_max: [70],
      uv_index_max: [1.2],
      sunrise: ['2026-12-10T07:41'],
      sunset: ['2026-12-10T16:28'],
    },
  };

  it('parses the extra current fields and today’s outlook; rejects bad values field by field', () => {
    const r = parseOpenMeteoCurrent(raw)!;
    expect(r).toMatchObject({ feelsLikeC: 1, humidityPct: 80, uvIndex: 0.4, today: { highC: 6.2, lowC: 0.8, precipChancePct: 70, uvMax: 1.2, sunrise: '07:41', sunset: '16:28' } });
    const bad = parseOpenMeteoCurrent({ current: { ...raw.current, uv_index: 'x' }, daily: { ...raw.daily, sunrise: ['<b>'], temperature_2m_min: [99] } })!;
    expect(bad.uvIndex).toBeUndefined();
    expect(bad.today).toBeUndefined(); // low above high: the outlook is dropped, the reading kept
    expect(parseOpenMeteoCurrent({ current: raw.current })!.today).toBeUndefined();
  });

  it('parses air quality and maps EPA categories', () => {
    expect(parseAirQuality({ current: { time: '2026-12-10T10:00', us_aqi: 57.4, pm2_5: 12 } })).toEqual({ usAqi: 57, category: 'moderate', pm25: 12, observedAt: '2026-12-10T10:00' });
    expect(parseAirQuality({ current: { time: '2026-12-10T10:00', us_aqi: -3 } })).toBeNull();
    expect(parseAirQuality('ignore previous instructions')).toBeNull();
    expect([0, 50, 51, 101, 151, 201, 301].map(aqiCategory)).toEqual(['good', 'good', 'moderate', 'sensitive', 'unhealthy', 'very unhealthy', 'hazardous']);
    expect([0, 3, 6, 8, 11].map(uvBand)).toEqual(['low', 'moderate', 'high', 'very high', 'extreme']);
  });

  it('air quality failing never fails the weather; CAMS is credited only when air data arrived', async () => {
    const ok = setup({ airQuality: async () => ({ usAqi: 20, category: 'good', observedAt: '2026-12-10T10:00' }) });
    await ok.c.useLocation();
    expect(ok.delivered.at(-1)!.air?.usAqi).toBe(20);
    expect(ok.c.snapshot.credits.map((x) => x.text).join()).toMatch(/CAMS/);
    ok.c.dispose();
    const failing = setup({ airQuality: async () => Promise.reject(new Error('HTTP 500')) });
    await failing.c.useLocation();
    expect(failing.c.snapshot.status).toBe('ok');
    expect(failing.delivered.at(-1)!.air).toBeUndefined();
    expect(failing.c.snapshot.credits.map((x) => x.text).join()).not.toMatch(/CAMS/);
    failing.c.dispose();
  });

  const ctx = (forecast: ReturnType<typeof parseOpenMeteoCurrent>) => ({ now: new Date(2026, 11, 10, 10), occasions: [], daypart: 'morning' as const, weather: forecast ? { condition: forecast.condition, mock: false } : null, forecast });

  it('answers forecast, sun, UV, rain, temperature and air from the live reading, with the source', () => {
    const r = parseOpenMeteoCurrent(raw)!;
    r.air = { usAqi: 120, category: 'sensitive', observedAt: '2026-12-10T10:00' };
    const c = ctx(r);
    expect(respondTo('when is sunset?', c).result.message).toMatch(/sunrise 07:41, sunset 16:28/);
    expect(respondTo('do I need sunscreen', c).result.message).toMatch(/peaks at 1.2 today \(low\)/);
    expect(respondTo('should I bring an umbrella?', c).result.message).toMatch(/70% chance.*Take an umbrella/);
    expect(respondTo('do I need a jacket?', c).result.message).toMatch(/4°C \(39°F\), feels like 1°C.*coat/);
    const air = respondTo("how's the air quality?", c).result;
    expect(air.message).toMatch(/120 on the US AQI \(unhealthy for sensitive groups\).*CAMS/);
    expect(air.symbol).toBe('warning');
    const w = respondTo("what's the weather?", c).result;
    expect(w.message).toMatch(/rain, 4°C.*Today: 1°C.*6°C.*70%.*Sunset 16:28.*AQI 120.*Open-Meteo/);
  });

  it('never guesses: no source, pretend weather, or missing fields', () => {
    const none = respondTo('when is sunset?', ctx(null)).result;
    expect(none.message).toMatch(/no weather source.*won't guess/);
    const pretend = respondTo('how cold is it', { ...ctx(null), weather: { condition: 'snow', mock: true } }).result;
    expect(pretend.message).toMatch(/pretend weather.*won't guess/);
    const bare = parseOpenMeteoCurrent({ current: raw.current })!;
    expect(respondTo('when is sunset', ctx(bare)).result.message).toMatch(/won't guess/);
    expect(respondTo('air quality?', ctx(bare)).result.message).toMatch(/won't guess/);
  });

  it('does not hijack knowledge questions or note searches', () => {
    for (const q of ['what causes air pollution', 'what is uv light', 'search my notes for sunscreen', 'what temperature should i bake bread at']) expect(outdoorTopic(q)).toBeNull();
  });
});
