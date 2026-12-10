import type { KeyValueStore } from '../characters/mote';
import { coarse, type AirQuality, type Place, type WeatherReading } from '../perception/weather';

/**
 * Opt-in local weather. Off by default. The owner chooses browser location
 * (asked only on click) or a typed city; nothing else leaves the device.
 * One request per refresh interval, never from the animation loop, skipped
 * while privacy-stopped. Turning it off forgets the stored city.
 */
export interface WeatherApi {
  current(latitude: number, longitude: number): Promise<WeatherReading>;
  /** Optional second source on the same provider; its failure never fails the weather. */
  airQuality?(latitude: number, longitude: number): Promise<AirQuality>;
  geocode(name: string): Promise<Place[]>;
  /** Ask the host for the device position (may prompt; may fail). */
  position(): Promise<{ latitude: number; longitude: number }>;
}

export type WeatherMode = 'off' | 'location' | 'city';

export interface WeatherState {
  mode: WeatherMode;
  status: 'off' | 'locating' | 'loading' | 'ok' | 'error' | 'need-city';
  place: string | null;
  reading: WeatherReading | null;
  error: string | null;
  /** Attribution required wherever the data is shown. */
  credits: Array<{ text: string; href: string }>;
}

const KEY = 'swarm.weather.v1';
export const WEATHER_REFRESH_MS = 30 * 60 * 1000;

interface Saved {
  mode: WeatherMode;
  city?: Place;
}

export class WeatherController {
  private saved: Saved;
  private where: { latitude: number; longitude: number; label: string } | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private state: WeatherState;
  private readonly listeners = new Set<(s: WeatherState) => void>();

  constructor(
    private readonly api: WeatherApi,
    private readonly storage: KeyValueStore,
    private readonly hooks: {
      /** Deliver a reading (or null when weather is turned off) to the world. */
      onReading: (r: WeatherReading | null) => void;
      /** True while the owner has paused for privacy: no requests then. */
      paused: () => boolean;
    },
    private readonly refreshMs = WEATHER_REFRESH_MS,
  ) {
    this.saved = this.load();
    this.state = { mode: this.saved.mode, status: 'off', place: null, reading: null, error: null, credits: [] };
  }

  get snapshot(): WeatherState {
    return this.state;
  }

  onChange(l: (s: WeatherState) => void): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  /** Resume a previously chosen mode (a typed city, or location if the owner chose it before). */
  async restore(): Promise<void> {
    if (this.saved.mode === 'city' && this.saved.city) await this.useCity(this.saved.city);
    else if (this.saved.mode === 'location') await this.useLocation();
  }

  /** Browser location first; if it's unavailable or denied, ask for a city. */
  async useLocation(): Promise<void> {
    this.set({ mode: 'location', status: 'locating', error: null });
    try {
      const pos = await this.api.position();
      this.where = { latitude: coarse(pos.latitude), longitude: coarse(pos.longitude), label: 'your area' };
      this.persist({ mode: 'location' });
      this.set({ credits: [OPEN_METEO] });
      await this.refresh();
      this.schedule();
    } catch (e) {
      this.where = null;
      this.set({ status: 'need-city', error: `Location unavailable (${(e as Error).message}). Type a city instead.` });
    }
  }

  async searchCity(name: string): Promise<Place[]> {
    const q = name.replace(/\s+/g, ' ').trim().slice(0, 80);
    if (q.length < 2) return [];
    return this.api.geocode(q);
  }

  async useCity(place: Place): Promise<void> {
    this.where = { latitude: coarse(place.latitude), longitude: coarse(place.longitude), label: place.label };
    this.persist({ mode: 'city', city: { ...place, latitude: coarse(place.latitude), longitude: coarse(place.longitude) } });
    this.set({ mode: 'city', error: null, credits: [OPEN_METEO, GEONAMES] });
    await this.refresh();
    this.schedule();
  }

  /** Stop requests, clear the weather, forget the stored place. */
  turnOff(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.where = null;
    this.persist({ mode: 'off' });
    this.hooks.onReading(null);
    this.set({ mode: 'off', status: 'off', place: null, reading: null, error: null, credits: [] });
  }

  async refresh(): Promise<void> {
    if (!this.where || this.hooks.paused()) return;
    this.set({ status: 'loading', place: this.where.label });
    try {
      const { latitude, longitude } = this.where;
      const [reading, air] = await Promise.all([
        this.api.current(latitude, longitude),
        this.api.airQuality ? this.api.airQuality(latitude, longitude).catch(() => null) : Promise.resolve(null),
      ]);
      if (!this.where) return; // turned off meanwhile
      if (air) {
        reading.air = air;
        if (!this.state.credits.includes(CAMS)) this.set({ credits: [...this.state.credits, CAMS] });
      }
      this.hooks.onReading(reading);
      this.set({ status: 'ok', reading, error: null });
    } catch (e) {
      this.set({ status: 'error', error: `Weather unavailable: ${(e as Error).message}` });
    }
  }

  dispose(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private schedule(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = setInterval(() => void this.refresh(), this.refreshMs);
  }

  private set(patch: Partial<WeatherState>): void {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((l) => l(this.state));
  }

  private persist(s: Saved): void {
    this.saved = s;
    this.storage.setItem(KEY, JSON.stringify(s));
  }

  private load(): Saved {
    try {
      const raw = JSON.parse(this.storage.getItem(KEY) ?? 'null') as Saved | null;
      if (raw?.mode === 'location') return { mode: 'location' };
      if (raw?.mode === 'city' && raw.city && typeof raw.city.label === 'string' && Number.isFinite(raw.city.latitude) && Number.isFinite(raw.city.longitude)) {
        return { mode: 'city', city: { label: raw.city.label.slice(0, 120), latitude: coarse(raw.city.latitude), longitude: coarse(raw.city.longitude) } };
      }
    } catch {
      /* corrupt → off */
    }
    return { mode: 'off' };
  }
}

export const OPEN_METEO = { text: 'Weather data by Open-Meteo.com', href: 'https://open-meteo.com/' };
export const CAMS = { text: 'Air quality: Copernicus Atmosphere Monitoring Service (CAMS)', href: 'https://atmosphere.copernicus.eu/' };
export const GEONAMES = { text: 'Location data based on GeoNames', href: 'https://www.geonames.org/' };
