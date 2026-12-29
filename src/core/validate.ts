import type { HumorFrequency, InputEvent, TimedEvent } from './events';

/**
 * Runtime validation for data crossing an external boundary (fixture files,
 * imported recordings). Hand-written to avoid a schema dependency for now.
 */
import { ValidationError } from './validate-error';
import { FOCUS_MAX_MS, FOCUS_MIN_MS, GAME_MOMENTS, GAMES, RESEARCH_REASONS, RESEARCH_STATUSES, TOUCH_KINDS, WRITE_STATUSES, type GameId, type GameMoment, type ResearchReason, type ResearchStatus, type TouchKind, type WriteStatus, GUEST_ID } from './events';
import { DOC_ID, FRESHNESS, MAX_RETRIEVED, parseRequestResult, REQUEST_ID, SUFFICIENCY, type Freshness, type Sufficiency } from './requests';
import { DAYPARTS, MUSIC_MOODS, OCCASION_ID, WEATHER, type Daypart, type MusicMood, type WeatherCondition } from './context';

export { ValidationError };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isUnit = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;
const HUMOR: readonly HumorFrequency[] = ['off', 'low', 'normal'];
const SIMPLE = new Set([
  'pointer.leave',
  'command.wake',
  'command.sleep',
  'command.delight',
  'attention.request',
  'attention.release',
  'warning.dismiss',
  'gag.dismiss',
  'privacy.stop',
  'privacy.resume',
  'speech.start',
  'speech.end',
]);

export function parseInputEvent(raw: unknown): InputEvent {
  if (!isObj(raw) || typeof raw.type !== 'string') throw new ValidationError('event must be an object with a type');
  const type = raw.type;
  if (SIMPLE.has(type)) return { type } as InputEvent;
  switch (type) {
    case 'pointer.move':
      if (!isUnit(raw.x) || !isUnit(raw.y)) throw new ValidationError('pointer.move needs x, y in [0,1]');
      return { type, x: raw.x, y: raw.y };
    case 'interaction.poke': {
      if (raw.x === undefined && raw.y === undefined) return { type };
      if (!isUnit(raw.x) || !isUnit(raw.y)) throw new ValidationError('interaction.poke x, y must be in [0,1]');
      return { type, x: raw.x, y: raw.y };
    }
    case 'warning.raise':
      if (typeof raw.message !== 'string' || raw.message.length === 0 || raw.message.length > 280) {
        throw new ValidationError('warning.raise needs a message of 1–280 chars');
      }
      return { type, message: raw.message };
    case 'reference.recognized':
      if (typeof raw.referenceId !== 'string' || !/^[a-z0-9-]{1,64}$/.test(raw.referenceId)) {
        throw new ValidationError('reference.recognized needs a referenceId slug');
      }
      if (typeof raw.mock !== 'boolean') throw new ValidationError('reference.recognized needs mock: boolean');
      return { type, referenceId: raw.referenceId, mock: raw.mock };
    case 'habit.trigger':
      if (typeof raw.habitId !== 'string' || !/^[a-z0-9-]{1,64}$/.test(raw.habitId)) {
        throw new ValidationError('habit.trigger needs a habitId slug');
      }
      return { type, habitId: raw.habitId };
    case 'audio.mode':
      if (raw.mode !== 'off' && raw.mode !== 'music' && raw.mode !== 'tuner') throw new ValidationError('audio.mode must be off, music or tuner');
      return { type, mode: raw.mode };
    case 'audio.presence':
      if (typeof raw.active !== 'boolean') throw new ValidationError('audio.presence needs active: boolean');
      return { type, active: raw.active };
    case 'audio.mood':
      if (raw.mood !== null && !(MUSIC_MOODS as readonly unknown[]).includes(raw.mood)) throw new ValidationError('audio.mood must be a known mood or null');
      return { type, mood: raw.mood as MusicMood | null };
    case 'context.update': {
      const out: Extract<InputEvent, { type: 'context.update' }> = { type };
      if (raw.occasions !== undefined) {
        if (!Array.isArray(raw.occasions) || raw.occasions.length > 8 || !raw.occasions.every((o) => typeof o === 'string' && OCCASION_ID.test(o))) {
          throw new ValidationError('context.update occasions must be up to 8 slugs');
        }
        out.occasions = raw.occasions as string[];
      }
      if (raw.daypart !== undefined) {
        if (raw.daypart !== null && !(DAYPARTS as readonly unknown[]).includes(raw.daypart)) throw new ValidationError('invalid daypart');
        out.daypart = raw.daypart as Daypart | null;
      }
      if (raw.weather !== undefined) {
        if (raw.weather !== null) {
          if (!isObj(raw.weather) || !(WEATHER as readonly unknown[]).includes(raw.weather.condition) || typeof raw.weather.mock !== 'boolean') {
            throw new ValidationError('context.update weather needs a known condition and mock: boolean');
          }
          out.weather = { condition: raw.weather.condition as WeatherCondition, mock: raw.weather.mock };
        } else out.weather = null;
      }
      return out;
    }
    case 'request.start':
      if (typeof raw.requestId !== 'string' || !REQUEST_ID.test(raw.requestId)) throw new ValidationError('invalid requestId');
      if (raw.via !== 'typed' && raw.via !== 'speech' && raw.via !== 'ritual' && raw.via !== 'suggestion') throw new ValidationError('request.start via must be typed, speech, ritual or suggestion');
      return { type, requestId: raw.requestId, via: raw.via };
    case 'request.result':
      if (typeof raw.requestId !== 'string' || !REQUEST_ID.test(raw.requestId)) throw new ValidationError('invalid requestId');
      return { type, requestId: raw.requestId, result: parseRequestResult(raw.result) };
    case 'request.cancel':
    case 'knowledge.search.started':
      if (typeof raw.requestId !== 'string' || !REQUEST_ID.test(raw.requestId)) throw new ValidationError('invalid requestId');
      return { type, requestId: raw.requestId };
    case 'knowledge.search.completed': {
      if (typeof raw.requestId !== 'string' || !REQUEST_ID.test(raw.requestId)) throw new ValidationError('invalid requestId');
      const ids = raw.documentIds;
      if (!Array.isArray(ids) || ids.length > MAX_RETRIEVED || !ids.every((d) => typeof d === 'string' && DOC_ID.test(d)) || new Set(ids).size !== ids.length) {
        throw new ValidationError(`documentIds must be ≤ ${MAX_RETRIEVED} unique note ids`);
      }
      if (!SUFFICIENCY.includes(raw.sufficiency as Sufficiency)) throw new ValidationError('invalid sufficiency');
      if (!FRESHNESS.includes(raw.freshness as Freshness)) throw new ValidationError('invalid freshness');
      // Loose matches may be withheld (insufficient), but "sufficient"/"partial" need evidence.
      if (ids.length === 0 && (raw.sufficiency === 'sufficient' || raw.sufficiency === 'partial')) throw new ValidationError('sufficient or partial evidence needs documents');
      return { type, requestId: raw.requestId, documentIds: [...(ids as string[])], sufficiency: raw.sufficiency as Sufficiency, freshness: raw.freshness as Freshness };
    }
    case 'research.started':
      if (typeof raw.requestId !== 'string' || !REQUEST_ID.test(raw.requestId)) throw new ValidationError('invalid requestId');
      if (!RESEARCH_REASONS.includes(raw.reason as ResearchReason)) throw new ValidationError('invalid research reason');
      return { type, requestId: raw.requestId, reason: raw.reason as ResearchReason };
    case 'research.source.found':
      if (typeof raw.requestId !== 'string' || !REQUEST_ID.test(raw.requestId)) throw new ValidationError('invalid requestId');
      if (typeof raw.sourceId !== 'string' || !DOC_ID.test(raw.sourceId)) throw new ValidationError('invalid sourceId');
      return { type, requestId: raw.requestId, sourceId: raw.sourceId };
    case 'research.completed':
      if (typeof raw.requestId !== 'string' || !REQUEST_ID.test(raw.requestId)) throw new ValidationError('invalid requestId');
      if (!RESEARCH_STATUSES.includes(raw.status as ResearchStatus)) throw new ValidationError('invalid research status');
      return { type, requestId: raw.requestId, status: raw.status as ResearchStatus };
    case 'knowledge.write.proposed':
      if (typeof raw.noteId !== 'string' || !DOC_ID.test(raw.noteId)) throw new ValidationError('invalid noteId');
      return { type, noteId: raw.noteId };
    case 'knowledge.write.completed':
      if (typeof raw.noteId !== 'string' || !DOC_ID.test(raw.noteId)) throw new ValidationError('invalid noteId');
      if (!WRITE_STATUSES.includes(raw.status as WriteStatus)) throw new ValidationError('invalid write status');
      return { type, noteId: raw.noteId, status: raw.status as WriteStatus };
    case 'knowledge.focus':
      if (typeof raw.requestId !== 'string' || !REQUEST_ID.test(raw.requestId)) throw new ValidationError('invalid requestId');
      if (typeof raw.documentId !== 'string' || !DOC_ID.test(raw.documentId)) throw new ValidationError('invalid documentId');
      if (!Number.isInteger(raw.alternates) || (raw.alternates as number) < 0 || (raw.alternates as number) > MAX_RETRIEVED) throw new ValidationError('invalid alternates');
      return { type, requestId: raw.requestId, documentId: raw.documentId, alternates: raw.alternates as number };
    case 'touch.start':
      if (!TOUCH_KINDS.includes(raw.touch as TouchKind)) throw new ValidationError('invalid touch');
      return { type, touch: raw.touch as TouchKind };
    case 'touch.end': {
      if (!TOUCH_KINDS.includes(raw.touch as TouchKind)) throw new ValidationError('invalid touch');
      if (raw.slip !== undefined) {
        if (raw.slip !== true || raw.touch !== 'perch' || raw.fling !== undefined) throw new ValidationError('slip is for a perch only');
        return { type, touch: raw.touch, slip: true };
      }
      if (raw.fling === undefined) return { type, touch: raw.touch as TouchKind };
      const f = raw.fling;
      const ok = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 20;
      if (!isObj(f) || !ok(f.vx) || !ok(f.vy) || (raw.touch !== 'hold' && raw.touch !== 'grasp')) throw new ValidationError('fling needs vx, vy within ±20 (hold or grasp only)');
      return { type, touch: raw.touch, fling: { vx: f.vx as number, vy: f.vy as number } };
    }
    case 'focus.start':
      if (typeof raw.durationMs !== 'number' || !Number.isFinite(raw.durationMs) || raw.durationMs < FOCUS_MIN_MS || raw.durationMs > FOCUS_MAX_MS) {
        throw new ValidationError('focus.start durationMs must be 1 minute to 3 hours');
      }
      return { type, durationMs: Math.round(raw.durationMs) };
    case 'focus.end':
      if (typeof raw.completed !== 'boolean') throw new ValidationError('focus.end needs completed: boolean');
      return { type, completed: raw.completed };
    case 'game.start':
      if (!GAMES.includes(raw.game as GameId)) throw new ValidationError('unknown game');
      return { type, game: raw.game as GameId };
    case 'game.moment':
      if (!GAME_MOMENTS.includes(raw.moment as GameMoment)) throw new ValidationError('unknown game moment');
      if (!Number.isInteger(raw.streak) || (raw.streak as number) < 0 || (raw.streak as number) > 9999) throw new ValidationError('invalid streak');
      return { type, moment: raw.moment as GameMoment, streak: raw.streak as number };
    case 'game.end':
      if (!Number.isInteger(raw.best) || (raw.best as number) < 0 || (raw.best as number) > 9999) throw new ValidationError('invalid best');
      return { type, best: raw.best as number };
    case 'guest.front':
      if (typeof raw.guest !== 'string' || !GUEST_ID.test(raw.guest)) throw new ValidationError('invalid guest id');
      return { type, guest: raw.guest };
    case 'guest.release':
      return { type };
    case 'settings.humor':
      if (!HUMOR.includes(raw.frequency as HumorFrequency)) throw new ValidationError('invalid humor frequency');
      return { type, frequency: raw.frequency as HumorFrequency };
    case 'settings.quiet':
      if (typeof raw.on !== 'boolean') throw new ValidationError('settings.quiet needs on: true or false');
      return { type, on: raw.on };
    default:
      throw new ValidationError(`unknown event type "${type}"`);
  }
}

export function parseTimedEvents(raw: unknown): TimedEvent[] {
  if (!Array.isArray(raw)) throw new ValidationError('events must be an array');
  let last = 0;
  return raw.map((item, i) => {
    if (!isObj(item) || typeof item.at !== 'number' || !Number.isFinite(item.at) || item.at < 0) {
      throw new ValidationError(`events[${i}].at must be a non-negative number`);
    }
    if (item.at < last) throw new ValidationError(`events[${i}] is out of order`);
    last = item.at;
    try {
      return { at: item.at, event: parseInputEvent(item.event) };
    } catch (e) {
      throw new ValidationError(`events[${i}]: ${(e as Error).message}`);
    }
  });
}
