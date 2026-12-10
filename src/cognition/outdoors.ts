import type { RequestResult, SymbolId } from '../core';
import { uvBand, type WeatherReading } from '../perception/weather';
import type { ResponderContext } from './responder';

/**
 * Answers about the weather outside: forecast, sunrise and sunset, UV and air
 * quality. Only from the live, opt-in source (Open-Meteo); never guessed, and
 * never from the Lab's pretend weather, which has no numbers.
 */
type Topic = 'sky' | 'uv' | 'air' | 'rain' | 'temperature' | 'forecast' | 'weather';
type R = Omit<RequestResult, 'source'>;

const TOPICS: Array<[Topic, RegExp]> = [
  ['sky', /\b(sunrise|sunset|sundown|when does the sun (come up|rise|set|go down)|when does it get (dark|light))\b/],
  ['uv', /\b(uv index|uv (today|now|outside)|uv like|sunscreen|sunblock|sun cream)\b/],
  ['air', /\b(air quality|aqi|(pollution|smog|smoke) (today|outside|now)|how'?s the air|good day for a (run|walk|bike ride))\b/],
  ['rain', /\b(umbrella|will it rain|going to rain|gonna rain|rain today|chance of rain)\b/],
  ['temperature', /\b(jacket|coat|sweater|hoodie|how (cold|hot|warm) is it|(cold|hot|warm|chilly) out(side)?|temperature (outside|today|now|out)|what'?s the temperature$)\b/],
  ['forecast', /\b(forecast|weather today|today'?s weather|weather like today)\b/],
  ['weather', /\bweather\b|\braining\b|\bsnowing\b|\bsunny\b/],
];

/** Which outdoor topic a (normalized) prompt asks about, if any. Prompts about notes are never claimed. */
export function outdoorTopic(p: string): Topic | null {
  if (/\b(notes?|vault)\b/.test(p)) return null;
  for (const [topic, re] of TOPICS) if (re.test(p)) return topic;
  return null;
}

const f = (c: number) => Math.round((c * 9) / 5 + 32);
const temp = (c: number) => `${Math.round(c)}°C (${f(c)}°F)`;
const WEATHER_SYMBOL: Record<string, SymbolId> = { clear: 'sun', clouds: 'cloud', rain: 'raindrop', snow: 'snowflake', storm: 'warning', fog: 'cloud', wind: 'cloud' };

export function outdoorReply(topic: Topic, ctx: ResponderContext): R {
  const w = ctx.forecast ?? null;
  if (!w) {
    if (ctx.weather?.mock) {
      if (topic === 'weather') return { tone: 'answer', symbol: WEATHER_SYMBOL[ctx.weather.condition], message: `It's ${ctx.weather.condition} out — but that is pretend weather from the Lab, not a real report.` };
      return { tone: 'uncertain', symbol: 'question', message: "Only pretend weather from the Lab is on. It has no real numbers, so I won't guess." };
    }
    const what = { sky: 'sunrise and sunset', uv: 'the UV index', air: 'the air quality', rain: 'the forecast', temperature: 'the temperature', forecast: 'the forecast', weather: 'the weather' }[topic];
    return { tone: 'uncertain', symbol: 'cloud', message: `I can't see ${what}: no weather source is connected yet (turn on Weather to use Open-Meteo), and I won't guess.` };
  }
  const src = ` (Open-Meteo, ${w.observedAt.slice(11)} local)`;
  const t = w.today;
  switch (topic) {
    case 'sky': {
      if (!t?.sunrise && !t?.sunset) return { tone: 'uncertain', symbol: 'question', message: "The forecast didn't include sunrise or sunset times today, so I won't guess." };
      const parts = [t.sunrise ? `sunrise ${t.sunrise}` : 'no sunrise', t.sunset ? `sunset ${t.sunset}` : 'no sunset'];
      return { tone: 'answer', symbol: 'sun', message: `Today: ${parts.join(', ')} (local time at your weather location).` };
    }
    case 'uv': {
      const uv = w.uvIndex ?? t?.uvMax;
      if (uv === undefined) return { tone: 'uncertain', symbol: 'question', message: "The forecast didn't include UV today, so I won't guess." };
      const now = w.uvIndex !== undefined ? `UV is ${round1(w.uvIndex)} now (${uvBand(w.uvIndex)})` : '';
      const max = t?.uvMax !== undefined ? `peaks at ${round1(t.uvMax)} today (${uvBand(t.uvMax)})` : '';
      const peak = Math.max(w.uvIndex ?? 0, t?.uvMax ?? 0);
      const tip = peak >= 3 ? ' Sunscreen and shade around midday are a good idea.' : ' Low: sunscreen is optional for short trips.';
      return { tone: 'answer', symbol: 'sun', message: `${[now, max].filter(Boolean).join(' and ')}.${tip}${src}` };
    }
    case 'air': {
      const a = w.air;
      if (!a) return { tone: 'uncertain', symbol: 'question', message: "I couldn't get air quality this time, so I won't guess." };
      const tip =
        a.category === 'good'
          ? ' Fine for being outside.'
          : a.category === 'moderate'
            ? ' Fine for most people; very sensitive people may want to take it easy.'
            : a.category === 'sensitive'
              ? ' People with asthma or heart or lung conditions should limit long or hard exercise outside.'
              : ' Consider keeping hard exercise indoors today.';
      return {
        tone: 'answer',
        symbol: a.category === 'good' || a.category === 'moderate' ? 'check' : 'warning',
        message: `Air quality is ${a.usAqi} on the US AQI (${a.category === 'sensitive' ? 'unhealthy for sensitive groups' : a.category}).${tip} (CAMS via Open-Meteo, ${a.observedAt.slice(11)} local.)`,
      };
    }
    case 'rain': {
      if (t?.precipChancePct === undefined) return { tone: 'answer', symbol: WEATHER_SYMBOL[w.condition], message: `Right now it's ${w.condition}. The forecast didn't include a chance of rain, so I won't guess beyond that.${src}` };
      const pc = t.precipChancePct;
      const tip = pc >= 50 || w.condition === 'rain' || w.condition === 'storm' ? ' Take an umbrella.' : pc >= 25 ? ' Maybe tuck one in your bag.' : ' You can probably leave the umbrella.';
      return { tone: 'answer', symbol: pc >= 50 ? 'raindrop' : WEATHER_SYMBOL[w.condition], message: `Up to a ${pc}% chance of rain or snow today; right now it's ${w.condition}.${tip}${src}` };
    }
    case 'temperature': {
      const feels = w.feelsLikeC ?? w.temperatureC;
      const tip = feels < 0 ? ' Bundle up: coat, hat, gloves.' : feels < 10 ? ' A coat would be good.' : feels < 17 ? ' A light jacket or sweater.' : feels < 27 ? ' No jacket needed.' : ' Hot: water and shade.';
      return { tone: 'answer', symbol: WEATHER_SYMBOL[w.condition], message: `It's ${temp(w.temperatureC)}${w.feelsLikeC !== undefined ? `, feels like ${temp(w.feelsLikeC)}` : ''}${t ? `; today ${temp(t.lowC)} to ${temp(t.highC)}` : ''}.${tip}${src}` };
    }
    case 'forecast':
    case 'weather':
      return { tone: 'answer', symbol: WEATHER_SYMBOL[w.condition], message: summary(w) + src };
  }
}

function summary(w: WeatherReading): string {
  const now = `It's ${w.condition}, ${temp(w.temperatureC)}${w.feelsLikeC !== undefined && Math.abs(w.feelsLikeC - w.temperatureC) >= 2 ? `, feels like ${temp(w.feelsLikeC)}` : ''}${w.windKmh >= 20 ? `, wind ${Math.round(w.windKmh)} km/h` : ''}.`;
  const t = w.today;
  const today = t ? ` Today: ${temp(t.lowC)} to ${temp(t.highC)}${t.precipChancePct !== undefined ? `, ${t.precipChancePct}% chance of rain or snow` : ''}.` : '';
  const sun = t?.sunset ? ` Sunset ${t.sunset}.` : '';
  const air = w.air ? ` Air quality ${w.air.category === 'sensitive' ? 'unhealthy for sensitive groups' : w.air.category} (AQI ${w.air.usAqi}).` : '';
  return now + today + sun + air;
}

const round1 = (n: number) => Math.round(n * 10) / 10;
