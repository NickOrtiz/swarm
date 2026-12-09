import { describe, expect, it, vi } from 'vitest';
import { conditionFromWmo, parseGeocoding, parseOpenMeteoCurrent, type WeatherReading } from '../src/perception/weather';
import { WeatherController, type WeatherApi } from '../src/app/weather';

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
