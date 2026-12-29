import type { AmbientHabit, CharacterDefinition, GagDefinition, GuestDefinition } from './character';
import type { RequestVia } from './events';
import { computeDrives, DEFAULT_AUTONOMY, energyRate, explainChoice, HabitMemory, pickWeighted, scoreHabits, type AutonomyChoice, type AutonomyConfig, type AutonomyReport, type Drives, type HabitStanding } from './autonomy';
import { contextMatches, EMPTY_CONTEXT, type AmbientContext, type MusicMood } from './context';
import type { IntentSink } from './embodiment';
import type { GameId, GameMoment, HumorFrequency, InputEvent } from './events';
import type { ExpressionIntent, FocusPoint, IntentKind } from './intents';
import type { Freshness, RequestResult, Sufficiency } from './requests';
import { createRng, type Rng } from './rng';

/**
 * Shared character runtime: an explicit, deterministic state machine with
 * arbitration, cooldowns, hysteresis and cancellation. It is driven by virtual
 * time (`advance`) so scenarios replay exactly, and it knows nothing about
 * particles, canvases or any specific character.
 *
 * Arbitration (highest first), per docs/BEHAVIORS.md:
 *   privacy stop / sleep > intentional interaction & approved warnings >
 *   active task > proactive suggestion / gag > (music, M3) > ambient activity
 */
export type RuntimeState =
  | 'stopped' // privacy stop: ignores everything except privacy.resume
  | 'dormant'
  | 'waking'
  | 'idle'
  | 'curious'
  | 'attentive'
  | 'celebrating'
  | 'playing'
  | 'warning'
  | 'music' // responding to sustained music in manual music mode
  | 'listening' // push-to-talk capture in progress
  | 'thinking' // an owner request is pending
  | 'presenting' // showing a request's result
  | 'touched' // being handled by the owner (stroked, tickled, held, squeezed, thrown)
  | 'focus' // a focus session is running: quiet company, no habits or gags
  | 'game' // playing a game with the owner
  | 'tuning' // the owner opened the tuner: showing the note being played
  | 'guest'; // another character is fronting the swarm (e.g. a verbal status report)

export type TraceEntry =
  | { t: number; type: 'event'; event: InputEvent }
  | { t: number; type: 'transition'; from: RuntimeState; to: RuntimeState; reason: string }
  | { t: number; type: 'perform'; intent: ExpressionIntent }
  | { t: number; type: 'cancel'; requestId: string; reason: string }
  | { t: number; type: 'drop'; event: InputEvent['type'] | 'ambient'; reason: string };

export interface RuntimeSnapshot {
  now: number;
  state: RuntimeState;
  stateSince: number;
  current: ExpressionIntent | null;
  humor: HumorFrequency;
  /** Manual music mode is on (the owner enabled an audio input for music). */
  musicMode: boolean;
  /** The tuner is on (the owner opened an audio input for tuning). */
  tunerMode: boolean;
  /** Perception reports sustained sound. */
  soundActive: boolean;
  /** Ambient context last reported by the host. */
  context: AmbientContext;
  /** Coarse mood of the music being heard, if known. */
  musicMood: MusicMood | null;
  /** Id of the owner request currently pending, if any. */
  pendingRequest: string | null;
  /** Last real knowledge retrieval, if any. */
  retrieval: RetrievalSnapshot | null;
  /** Total length of the running focus session, if one is running. */
  focusMs: number | null;
  /** The game being played, if any. */
  game: { game: GameId; streak: number; best: number } | null;
  /** The guest character fronting the swarm, if any. */
  guest: string | null;
  timeScale: number;
  lastActivityAt: number;
  /** Quiet mode: the owner asked for company without initiative. */
  quiet: boolean;
  /** Artificial life (M9.3): current drives and the last autonomous habit choice. */
  autonomy: { drives: Drives; lastChoice: AutonomyChoice | null };
}

export interface RuntimeOptions {
  character: CharacterDefinition;
  seed: number;
  /** Multiplies the duration of transient performances (lab "timing"). */
  timeScale?: number;
  initialState?: 'dormant' | 'idle';
  /** Characters that may briefly front this one's body. */
  guests?: GuestDefinition[];
  /** Artificial-life tuning (M9.3); defaults in `DEFAULT_AUTONOMY`. */
  autonomy?: Partial<AutonomyConfig>;
}

interface EnterExtra {
  focus?: FocusPoint;
  message?: string;
  gag?: GagDefinition;
  mock?: boolean;
  habit?: AmbientHabit;
  result?: RequestResult;
  /** thinking sub-phase: a real search in progress, or reading a retrieved document (null id = nothing found). */
  search?: true | 'external';
  discover?: { documentId: string | null; alternates: number };
  /** touched: what kind of touch (or its after-effect), and how long the after-effect lasts. */
  touch?: { variant: string; durationMs?: number };
  /** game: the moment to react to, and for how long (absent = ongoing). */
  moment?: { variant: string; durationMs?: number };
}

/** The most recent real retrieval (ids best-first); citations must come from here. */
export interface RetrievalSnapshot {
  requestId: string;
  documentIds: string[];
  sufficiency: Sufficiency;
  freshness: Freshness;
}

/** States in which a gag or ambient habit would be an interruption. */
const HUMOR_ALLOWED: ReadonlySet<RuntimeState> = new Set(['idle', 'curious']);
const AMBIENT_CHECK_MS = 1000;
/** A touch the host never ended (lost pointer) settles after this long. */
const TOUCH_TIMEOUT_MS = 60_000;
/** States from which the owner can pick up, stroke or squeeze the character. */
const TOUCHABLE: ReadonlySet<RuntimeState> = new Set(['idle', 'curious', 'celebrating', 'playing', 'music', 'focus', 'touched']);
/** After-effects of a touch (ms): a thrown flight, a giggle, springing back from a squeeze. */
const TOUCH_AFTER: Record<string, number> = { flung: 2400, tickled: 1000, unsquish: 700, escaped: 1600, slipped: 1400 };
/** How long a game moment's reaction lasts before play resumes (ms). */
const MOMENT_MS: Partial<Record<GameMoment, number>> = { caught: 1100, missed: 1300, 'owner-caught': 700, 'owner-missed': 1100, toss: 600 };
const MIN_POINTER_STEP = 0.002;
/** A guest the host never released steps back after this long. */
const GUEST_TIMEOUT_MS = 90_000;
/** States a guest may take the front from: resting, or just after presenting an answer. */
const GUEST_FROM: ReadonlySet<RuntimeState> = new Set(['idle', 'curious', 'celebrating', 'playing', 'music', 'touched', 'presenting', 'guest', 'tuning']);

export class CharacterRuntime {
  readonly character: CharacterDefinition;
  private readonly rng: Rng;
  private readonly sinks = new Set<IntentSink>();
  private readonly traceListeners = new Set<(entry: TraceEntry) => void>();

  private now = 0;
  private state: RuntimeState;
  private stateSince = 0;
  private current: ExpressionIntent | null = null;
  private currentEndsAt: number | null = null;
  private requestCounter = 0;
  private timeScale: number;

  private lastActivityAt = 0;
  /** Testing aid: never doze off from inactivity (explicit sleep still works). Off by default. */
  private stayAwake = false;
  private lastAmbientAt = 0;
  private nextAmbientCheckAt = AMBIENT_CHECK_MS;
  private autonomy: AutonomyConfig;
  private readonly habitMemory = new HabitMemory();
  /** Separate stream for which habit, so the "whether" rolls replay as before. */
  private readonly choiceRng: Rng;
  private lastChoice: AutonomyChoice | null = null;
  private favourite: string | null = null;

  private lastPointer: FocusPoint | null = null;
  private pointerTravel = 0;
  private lastNovelAt = 0;
  private curiosityRefractoryUntil = 0;

  private humor: HumorFrequency;
  private quiet = false;
  private musicMode = false;
  private tunerMode = false;
  private soundActive = false;
  private context: AmbientContext = EMPTY_CONTEXT;
  private musicMood: MusicMood | null = null;
  private pending: { id: string; via: RequestVia } | null = null;
  private retrieval: RetrievalSnapshot | null = null;
  private focusMs: number | null = null;
  private game: { game: GameId; streak: number; best: number } | null = null;
  private readonly guests: ReadonlyMap<string, GuestDefinition>;
  private guest: GuestDefinition | null = null;
  private lastGagAt = -Infinity;
  private lastGagId: string | null = null;
  private readonly gagCooldownUntil = new Map<string, number>();

  constructor(options: RuntimeOptions) {
    this.character = options.character;
    this.rng = createRng(options.seed).fork(1);
    this.choiceRng = createRng(options.seed).fork(2);
    this.autonomy = { ...DEFAULT_AUTONOMY, ...options.autonomy };
    this.timeScale = options.timeScale ?? 1;
    this.humor = options.character.defaultHumor;
    this.state = options.initialState ?? 'dormant';
    this.guests = new Map((options.guests ?? []).map((g) => [g.id, g]));
  }

  // ── wiring ────────────────────────────────────────────────────────────────

  attach(sink: IntentSink): () => void {
    this.sinks.add(sink);
    if (this.current) sink.perform(this.current);
    return () => this.sinks.delete(sink);
  }

  onTrace(listener: (entry: TraceEntry) => void): () => void {
    this.traceListeners.add(listener);
    return () => this.traceListeners.delete(listener);
  }

  /** Emit the intent for the initial state. Call once after attaching sinks. */
  start(): void {
    if (this.current) return;
    this.enter(this.state, 'start');
  }

  snapshot(): RuntimeSnapshot {
    return {
      now: this.now,
      state: this.state,
      stateSince: this.stateSince,
      current: this.current,
      humor: this.humor,
      musicMode: this.musicMode,
      tunerMode: this.tunerMode,
      soundActive: this.soundActive,
      context: this.context,
      musicMood: this.musicMood,
      pendingRequest: this.pending?.id ?? null,
      retrieval: this.retrieval,
      focusMs: this.focusMs,
      game: this.game ? { ...this.game } : null,
      guest: this.state === 'guest' ? (this.guest?.id ?? null) : null,
      timeScale: this.timeScale,
      lastActivityAt: this.lastActivityAt,
      quiet: this.quiet,
      autonomy: { drives: this.drives(), lastChoice: this.lastChoice },
    };
  }

  setTimeScale(scale: number): void {
    this.timeScale = Math.min(3, Math.max(0.25, scale));
  }

  // ── time ──────────────────────────────────────────────────────────────────

  advance(dtMs: number): void {
    if (!(dtMs > 0)) return;
    this.now += dtMs;
    const t = this.character.timing;

    if (this.currentEndsAt !== null && this.now >= this.currentEndsAt) {
      this.currentEndsAt = null;
      this.settle(`${this.state} complete`);
    }

    // Music the owner is playing counts as presence: no dozing off mid-song.
    if (this.musicMode && this.soundActive) this.markActivity();

    switch (this.state) {
      case 'curious':
        if (this.now - this.lastNovelAt >= t.curiosityLingerMs) this.endCuriosity('curiosity faded');
        break;
      case 'attentive':
        if (this.now - this.stateSince >= t.attentionTimeoutMs) this.settle('attention timeout');
        break;
      case 'thinking':
        if (this.pending && this.now - this.stateSince >= t.thinkingTimeoutMs) {
          const id = this.pending.id;
          this.pending = null;
          this.trace({ t: this.now, type: 'cancel', requestId: id, reason: 'request timed out' });
          this.enter('presenting', 'request timed out', {
            result: { tone: 'uncertain', caption: 'NOT YET', message: 'That took too long, so I stopped. Nothing was answered.', source: 'scripted' },
          });
        }
        break;
      case 'guest':
        if (this.now - this.stateSince >= GUEST_TIMEOUT_MS) this.settle('guest timed out');
        break;
      case 'touched':
        if (this.currentEndsAt === null && this.now - this.stateSince >= TOUCH_TIMEOUT_MS) this.settle('touch timed out');
        break;
      case 'idle':
        if (!this.stayAwake && this.now - this.lastActivityAt >= t.sleepAfterMs) {
          this.enter('dormant', 'inactivity');
          break;
        }
        if (!this.quiet) this.maybeAmbientHabit();
        break;
      default:
        break;
    }

    // Keep the ambient checkpoint grid moving even when not idle, so
    // eligibility never "saves up" rolls.
    while (this.nextAmbientCheckAt <= this.now) this.nextAmbientCheckAt += AMBIENT_CHECK_MS;
  }

  // ── input ─────────────────────────────────────────────────────────────────

  dispatch(event: InputEvent): void {
    if (event.type !== 'pointer.move') this.trace({ t: this.now, type: 'event', event });

    if (this.state === 'stopped' && event.type !== 'privacy.resume') {
      if (event.type !== 'pointer.move' && event.type !== 'pointer.leave') {
        this.drop(event.type, 'privacy stop active');
      }
      return;
    }

    switch (event.type) {
      case 'pointer.move':
        return this.onPointerMove({ x: event.x, y: event.y });
      case 'pointer.leave':
        this.lastPointer = null;
        this.pointerTravel = 0;
        if (this.state === 'curious') this.endCuriosity('pointer left');
        return;
      case 'interaction.poke':
        this.markActivity();
        if (this.state === 'dormant') return this.enter('waking', 'poked awake');
        if (this.state === 'warning' || this.state === 'waking') return this.drop(event.type, `busy: ${this.state}`);
        return this.enter('celebrating', 'poked');
      case 'command.wake':
        this.markActivity();
        if (this.state !== 'dormant') return this.drop(event.type, 'already awake');
        return this.enter('waking', 'wake command');
      case 'command.sleep':
        if (this.state === 'dormant') return this.drop(event.type, 'already asleep');
        return this.enter('dormant', 'sleep command');
      case 'command.delight':
        this.markActivity();
        if (this.state === 'dormant') return this.drop(event.type, 'asleep');
        if (this.state === 'warning' || this.state === 'waking') return this.drop(event.type, `busy: ${this.state}`);
        return this.enter('celebrating', 'delight command');
      case 'attention.request':
        this.markActivity();
        if (this.state === 'warning') return this.drop(event.type, 'warning active');
        return this.enter('attentive', 'attention requested');
      case 'attention.release':
        if (this.state !== 'attentive' && this.state !== 'listening') return this.drop(event.type, 'not attentive');
        this.markActivity();
        return this.settle('attention released');
      case 'warning.raise':
        return this.enter('warning', 'warning raised', { message: event.message });
      case 'warning.dismiss':
        if (this.state !== 'warning') return this.drop(event.type, 'no warning');
        this.markActivity();
        return this.settle('warning dismissed');
      case 'reference.recognized':
        return this.onReference(event.referenceId, event.mock);
      case 'gag.dismiss':
        return this.onGagDismiss();
      case 'habit.trigger': {
        const habit = this.character.ambientHabits.find((h) => h.id === event.habitId);
        if (!habit) return this.drop(event.type, `unknown habit "${event.habitId}"`);
        if (!HUMOR_ALLOWED.has(this.state)) return this.drop(event.type, `suppressed while ${this.state}`);
        this.lastAmbientAt = this.now;
        this.habitMemory.record({ id: habit.id, at: this.now, durationMs: habit.durationMs });
        return this.enter('playing', `habit ${habit.id} (requested)`, { habit });
      }
      case 'privacy.stop':
        return this.enter('stopped', 'privacy stop');
      case 'privacy.resume':
        if (this.state !== 'stopped') return this.drop(event.type, 'not stopped');
        this.markActivity();
        return this.enter('waking', 'privacy resumed');
      case 'settings.humor':
        this.humor = event.frequency;
        return;
      case 'settings.quiet':
        if (this.quiet === event.on) return this.drop(event.type, `quiet already ${event.on ? 'on' : 'off'}`);
        this.quiet = event.on;
        // Going quiet ends what Mote started on its own (a habit, a gag, curiosity); a task or interaction carries on.
        if (event.on && (this.state === 'playing' || this.state === 'curious')) this.settle('quiet mode');
        return;
      case 'speech.start':
        if (this.state !== 'attentive') return this.drop(event.type, 'speech requires attention first');
        this.markActivity();
        return this.enter('listening', 'push-to-talk');
      case 'speech.end':
        if (this.state !== 'listening') return this.drop(event.type, 'not listening');
        return this.enter('attentive', 'speech ended');
      case 'request.start':
        if (this.state === 'warning') return this.drop(event.type, 'warning active');
        if (this.pending) this.trace({ t: this.now, type: 'cancel', requestId: this.pending.id, reason: 'superseded by a new request' });
        this.pending = { id: event.requestId, via: event.via };
        this.markActivity();
        return this.enter('thinking', `request ${event.requestId} (${event.via})`);
      case 'knowledge.search.started':
        if (!this.pending || this.pending.id !== event.requestId || this.state !== 'thinking') return this.drop(event.type, 'no matching pending request');
        return this.enter('thinking', `searching for ${event.requestId}`, { search: true });
      case 'knowledge.search.completed':
        if (!this.pending || this.pending.id !== event.requestId || this.state !== 'thinking') return this.drop(event.type, 'no matching pending request');
        this.retrieval = { requestId: event.requestId, documentIds: event.documentIds, sufficiency: event.sufficiency, freshness: event.freshness };
        return this.enter('thinking', `search found ${event.documentIds.length}`, {
          discover: { documentId: event.documentIds[0] ?? null, alternates: Math.max(0, event.documentIds.length - 1) },
        });
      case 'research.started':
        if (!this.pending || this.pending.id !== event.requestId || this.state !== 'thinking') return this.drop(event.type, 'no matching pending request');
        return this.enter('thinking', `researching (${event.reason})`, { search: 'external' });
      case 'research.source.found': {
        if (!this.pending || this.pending.id !== event.requestId) return this.drop(event.type, 'no matching pending request');
        const r = this.retrieval?.requestId === event.requestId ? this.retrieval : null;
        const ids = r ? r.documentIds : [];
        if (!ids.includes(event.sourceId)) {
          this.retrieval = { requestId: event.requestId, documentIds: [...ids, event.sourceId], sufficiency: r?.sufficiency ?? 'none', freshness: r?.freshness ?? 'unknown' };
        }
        return;
      }
      case 'research.completed': {
        if (!this.pending || this.pending.id !== event.requestId || this.state !== 'thinking') return this.drop(event.type, 'no matching pending request');
        const found = event.status === 'found' && this.retrieval?.requestId === event.requestId ? this.retrieval.documentIds.at(-1) ?? null : null;
        return this.enter('thinking', `research ${event.status}`, { discover: { documentId: found, alternates: 0 } });
      }
      case 'knowledge.write.proposed':
      case 'knowledge.write.completed':
        // Already recorded in the event trace; the orchestrator reports writes only after the store confirms them.
        return;
      case 'knowledge.focus':
        if (!this.pending || this.pending.id !== event.requestId || this.state !== 'thinking') return this.drop(event.type, 'no matching pending request');
        if (!this.retrieval?.documentIds.includes(event.documentId)) return this.drop(event.type, 'document was not retrieved');
        return this.enter('thinking', `showing ${event.documentId}`, { discover: { documentId: event.documentId, alternates: event.alternates } });
      case 'request.result': {
        if (!this.pending || this.pending.id !== event.requestId) return this.drop(event.type, 'stale result');
        this.pending = null;
        this.markActivity();
        let r = event.result;
        if (r.citations) {
          const known = new Set(this.retrieval?.documentIds ?? []);
          const kept = r.citations.filter((c) => known.has(c));
          if (kept.length !== r.citations.length) this.drop('request.result', 'citation of a document that was not retrieved removed');
          const { citations: _dropped, ...rest } = r;
          r = kept.length ? { ...rest, citations: kept } : rest;
        }
        if (r.tone === 'action' && !r.caption && !r.symbol) return this.settle(`request ${event.requestId} done`);
        return this.enter('presenting', `result for ${event.requestId}`, { result: r });
      }
      case 'request.cancel':
        if (!this.pending || this.pending.id !== event.requestId) return this.drop(event.type, 'no such pending request');
        this.pending = null;
        this.trace({ t: this.now, type: 'cancel', requestId: event.requestId, reason: 'cancelled' });
        if (this.state === 'thinking') return this.settle('request cancelled');
        return;
      case 'audio.mode':
        if (event.mode === 'tuner') {
          this.tunerMode = true;
          this.musicMode = false;
          this.soundActive = false;
          this.musicMood = null;
          this.markActivity();
          if (['idle', 'curious', 'music', 'playing', 'celebrating', 'touched'].includes(this.state)) return this.enter('tuning', 'tuner on');
          return;
        }
        if (this.tunerMode) {
          this.tunerMode = false;
          this.musicMode = event.mode === 'music';
          if (this.state === 'tuning') return this.settle('tuner off');
          return;
        }
        this.musicMode = event.mode === 'music';
        if (!this.musicMode) {
          this.soundActive = false;
          this.musicMood = null;
          if (this.state === 'music') return this.enter('idle', 'music mode off');
        } else if (this.soundActive && (this.state === 'idle' || this.state === 'curious')) {
          return this.enter('music', 'music mode on');
        }
        return;
      case 'audio.mood': {
        const changed = event.mood !== this.musicMood;
        this.musicMood = event.mood;
        // Change the dance in place; no state change and no interruption elsewhere.
        if (changed && this.state === 'music') this.enter('music', `mood ${event.mood ?? 'unknown'}`);
        return;
      }
      case 'context.update':
        // Context only shapes which habits are eligible; it never interrupts anything.
        this.context = {
          occasions: event.occasions ?? this.context.occasions,
          daypart: event.daypart !== undefined ? event.daypart : this.context.daypart,
          weather: event.weather !== undefined ? event.weather : this.context.weather,
        };
        return;
      case 'touch.start': {
        this.markActivity();
        if (this.state === 'dormant') {
          // Stroking a sleeper earns a contented sigh, not a wake-up; anything firmer wakes it.
          if (event.touch === 'pet') return this.enter('dormant', 'petted while asleep');
          return this.enter('waking', `woken by ${event.touch}`);
        }
        if (this.state === 'game') return this.drop(event.type, 'the game handles the pointer');
        if (!TOUCHABLE.has(this.state)) return this.drop(event.type, `busy: ${this.state}`);
        return this.enter('touched', `${event.touch} started`, { touch: { variant: event.touch } });
      }
      case 'touch.end': {
        if (this.state !== 'touched' || this.current?.variant !== event.touch) return this.drop(event.type, 'no matching touch');
        this.markActivity();
        const after = event.fling ? 'flung' : event.slip ? 'slipped' : event.touch === 'tickle' ? 'tickled' : event.touch === 'squish' ? 'unsquish' : event.touch === 'grasp' ? 'escaped' : null;
        if (!after) return this.settle(`${event.touch} ended`);
        return this.enter('touched', after === 'flung' ? 'thrown' : `${event.touch} ended`, { touch: { variant: after, durationMs: TOUCH_AFTER[after]! } });
      }
      case 'guest.front': {
        const g = this.guests.get(event.guest);
        if (!g) return this.drop(event.type, `unknown guest ${event.guest}`);
        if (this.game) return this.drop(event.type, 'a game is running');
        if (this.focusMs !== null && this.state === 'focus') return this.drop(event.type, 'focus session: stay quiet');
        if (!GUEST_FROM.has(this.state)) return this.drop(event.type, `busy: ${this.state}`);
        this.markActivity();
        this.guest = g;
        return this.enter('guest', `${g.id} takes the front`);
      }
      case 'guest.release':
        if (this.state !== 'guest') return this.drop(event.type, 'no guest');
        this.markActivity();
        return this.settle(`${this.guest?.id ?? 'guest'} steps back`);
      case 'focus.start':
        if (this.state === 'warning') return this.drop(event.type, 'warning active');
        if (this.game) return this.drop(event.type, 'a game is running');
        this.markActivity();
        this.focusMs = event.durationMs;
        if (this.state === 'dormant' || this.state === 'focus' || HUMOR_ALLOWED.has(this.state) || ['playing', 'celebrating', 'music', 'touched'].includes(this.state)) {
          return this.enter('focus', 'focus session started');
        }
        return; // a request or interaction is in progress; settle() returns to focus afterwards
      case 'focus.end':
        if (this.focusMs === null) return this.drop(event.type, 'no focus session');
        this.focusMs = null;
        this.markActivity();
        if (this.state === 'focus') return this.settle(event.completed ? 'focus session complete' : 'focus session stopped');
        return;
      case 'game.start':
        if (this.state === 'warning') return this.drop(event.type, 'warning active');
        if (this.focusMs !== null) return this.drop(event.type, 'a focus session is running');
        this.markActivity();
        this.game = { game: event.game, streak: 0, best: 0 };
        return this.enter('game', `${event.game} started`, { moment: { variant: 'ready' } });
      case 'game.moment': {
        if (!this.game) return this.drop(event.type, 'no game');
        this.markActivity();
        this.game.streak = event.streak;
        this.game.best = Math.max(this.game.best, event.streak);
        if (this.state !== 'game') return;
        const ms = MOMENT_MS[event.moment];
        return this.enter('game', event.moment, { moment: { variant: event.moment, ...(ms ? { durationMs: ms } : {}) } });
      }
      case 'game.end':
        if (!this.game) return this.drop(event.type, 'no game');
        this.game = null;
        this.markActivity();
        if (this.state === 'game') return this.settle('game over');
        return;
      case 'audio.presence':
        this.soundActive = event.active;
        if (this.tunerMode) this.markActivity();
        if (!this.musicMode) return this.drop(event.type, 'music mode off');
        if (event.active) {
          this.markActivity();
          // Music outranks ambient activity only; it waits for tasks/interaction to finish.
          if (this.state === 'idle' || this.state === 'curious') return this.enter('music', 'sustained sound');
          return;
        }
        if (this.state === 'music') return this.enter('idle', 'silence');
        return;
    }
  }

  // ── behaviors ─────────────────────────────────────────────────────────────

  private onPointerMove(p: FocusPoint): void {
    const prev = this.lastPointer;
    this.lastPointer = p;
    if (!prev) return;
    const step = Math.hypot(p.x - prev.x, p.y - prev.y);
    if (step < MIN_POINTER_STEP) return;

    if (this.state === 'curious') {
      this.lastNovelAt = this.now;
      this.markActivity();
      this.emitFocus(p);
      return;
    }
    if (this.state === 'attentive') {
      this.emitFocus(p);
      return;
    }
    if (this.state !== 'idle' || this.quiet) return;
    if (this.now < this.curiosityRefractoryUntil) {
      this.pointerTravel = 0;
      return;
    }
    this.pointerTravel += step;
    if (this.pointerTravel >= this.character.timing.curiosityNoveltyThreshold) {
      this.pointerTravel = 0;
      this.lastNovelAt = this.now;
      this.markActivity();
      this.enter('curious', 'pointer novelty', { focus: p });
    }
  }

  private endCuriosity(reason: string): void {
    this.curiosityRefractoryUntil = this.now + this.character.timing.curiosityRefractoryMs;
    this.pointerTravel = 0;
    this.settle(reason);
  }

  private onReference(referenceId: string, mock: boolean): void {
    const gag = this.character.gags.find((g) => g.id === referenceId);
    if (!gag) return this.drop('reference.recognized', `unknown reference "${referenceId}"`);
    const blocked = this.gagBlockedReason(gag);
    if (blocked) return this.drop('reference.recognized', blocked);
    this.lastGagAt = this.now;
    this.lastGagId = gag.id;
    this.gagCooldownUntil.set(gag.id, this.now + gag.cooldownMs);
    this.enter('playing', `gag ${gag.id}`, { gag, mock });
  }

  private gagBlockedReason(gag: GagDefinition): string | null {
    if (this.humor === 'off') return 'humor off';
    if (this.quiet) return 'quiet mode';
    if (!HUMOR_ALLOWED.has(this.state)) return `suppressed while ${this.state}`;
    const globalCooldown = this.character.timing.humorCooldownMs[this.humor];
    if (this.now - this.lastGagAt < globalCooldown) return 'humor cooldown';
    const until = this.gagCooldownUntil.get(gag.id) ?? -Infinity;
    if (this.now < until) return `gag "${gag.id}" cooldown`;
    return null;
  }

  private onGagDismiss(): void {
    if (!this.lastGagId) return this.drop('gag.dismiss', 'no gag to dismiss');
    const gag = this.character.gags.find((g) => g.id === this.lastGagId);
    if (gag) {
      const mult = this.character.timing.dismissedGagCooldownMultiplier;
      this.gagCooldownUntil.set(gag.id, this.now + gag.cooldownMs * mult);
    }
    if (this.state === 'playing' && this.current?.referenceId) this.settle('gag dismissed');
  }

  /** Laboratory tuning of artificial life; unspecified fields keep their current values. */
  setAutonomy(config: Partial<AutonomyConfig>): void {
    this.autonomy = { ...this.autonomy, ...config, driveGain: { ...this.autonomy.driveGain, ...config.driveGain } };
  }

  getAutonomy(): AutonomyConfig {
    return { ...this.autonomy, driveGain: { ...this.autonomy.driveGain } };
  }

  /**
   * Every habit's standing right now (M9.3 Laboratory): out of context, cooling down, blocked,
   * or ready with its score and share of the next pick. Read-only: no rolls are used.
   */
  autonomyReport(): AutonomyReport {
    const drives = this.drives();
    const since = this.now - Math.max(this.lastAmbientAt, this.lastActivityAt);
    const recent = this.habitMemory.recent(this.now);
    const inContext = this.character.ambientHabits.filter((h) => contextMatches(h.when, this.context));
    const scores = new Map(scoreHabits(inContext, drives, this.now, this.habitMemory, this.character.traits, this.autonomy, this.favourite).map((s) => [s.id, s]));
    const ready = (id: string) => since >= this.character.ambientHabits.find((h) => h.id === id)!.minIntervalMs;
    const total = [...scores.values()].filter((s) => ready(s.id)).reduce((sum, s) => sum + s.weight, 0);
    const habits: HabitStanding[] = this.character.ambientHabits.map((h) => {
      const base = {
        id: h.id,
        rare: h.rare ?? false,
        playsThisHour: recent.filter((p) => p.id === h.id).length,
        cap: h.rare ? this.autonomy.rareMaxPerHour : this.autonomy.maxPerHour,
      };
      const score = scores.get(h.id);
      if (!score) return { ...base, status: 'context' };
      if (since < h.minIntervalMs) return { ...base, status: 'cooldown', readyInMs: h.minIntervalMs - since, score };
      if (score.blocked) return { ...base, status: score.blocked, score };
      return { ...base, status: 'ready', score, share: total > 0 ? score.weight / total : 0 };
    });
    return { drives, rate: energyRate(drives.energy, this.autonomy), habits, lastChoice: this.lastChoice };
  }

  private drives(): Drives {
    return computeDrives(
      { now: this.now, context: this.context, lastActivityAt: this.lastActivityAt, lastEventAt: Math.max(this.lastAmbientAt, this.lastActivityAt) },
      this.habitMemory,
      this.autonomy,
    );
  }

  /**
   * Autonomous play (M9.3, `COMPANIONSHIP.md` §B). Once a second while idle: one roll decides
   * whether a habit happens (the eligible habits' chances, scaled by energy); a second, separate
   * roll picks which, weighted by its score (context fit + drives + novelty − interruption cost).
   * No back-to-back repeats and an hourly cap per habit.
   */
  private maybeAmbientHabit(): void {
    while (this.nextAmbientCheckAt <= this.now) {
      this.nextAmbientCheckAt += AMBIENT_CHECK_MS;
      const since = this.now - Math.max(this.lastAmbientAt, this.lastActivityAt);
      const eligible = this.character.ambientHabits.filter((h) => since >= h.minIntervalMs && contextMatches(h.when, this.context));
      if (!eligible.length) continue;
      const drives = this.drives();
      const scores = scoreHabits(eligible, drives, this.now, this.habitMemory, this.character.traits, this.autonomy, this.favourite);
      const open = eligible.filter((_, i) => !scores[i]!.blocked);
      const chance = Math.min(1, open.reduce((sum, h) => sum + h.chancePerSecond, 0) * energyRate(drives.energy, this.autonomy));
      if (this.rng.next() >= chance) continue;
      const pick = pickWeighted(scores, this.choiceRng.next());
      if (!pick) continue;
      const habit = eligible.find((h) => h.id === pick.id)!;
      this.lastChoice = { at: this.now, habitId: habit.id, drives, scores, why: explainChoice(pick, drives) };
      this.lastAmbientAt = this.now;
      this.habitMemory.record({ id: habit.id, at: this.now, durationMs: habit.durationMs });
      this.enter('playing', `habit ${habit.id}`, { habit });
      return;
    }
  }

  /** Return to the resting state: the game or focus session if one is running, music if it is still playing, else idle. */
  private settle(reason: string): void {
    if (this.game) return this.enter('game', reason, { moment: { variant: 'play' } });
    if (this.focusMs !== null) return this.enter('focus', reason);
    if (this.tunerMode) return this.enter('tuning', reason);
    this.enter(this.musicMode && this.soundActive ? 'music' : 'idle', reason);
  }

  /** From earlier sessions (M9.5): how long ago each habit last ran, ms. */
  recallHabits(ago: Readonly<Record<string, number>>): void {
    for (const h of this.character.ambientHabits) if (ago[h.id] !== undefined) this.habitMemory.recall(h.id, this.now - ago[h.id]!);
  }

  /** How long ago each habit last ran, ms. */
  habitsAgo(): Record<string, number> {
    return Object.fromEntries([...this.habitMemory.all()].map(([id, at]) => [id, this.now - at]));
  }

  /** The pastime whose habits come up a little more often, or null. */
  setFavourite(pastime: string | null): void {
    this.favourite = pastime;
  }

  /** Testing aid (a host's review mode): skip dozing off after inactivity. Sleep commands still work. */
  setStayAwake(on: boolean): void {
    this.stayAwake = on;
  }

  private markActivity(): void {
    this.lastActivityAt = this.now;
  }

  // ── transitions & emission ────────────────────────────────────────────────

  private enter(
    to: RuntimeState,
    reason: string,
    extra: EnterExtra = {},
  ): void {
    const from = this.state;
    const prev = this.current;
    if (to !== 'guest') this.guest = null;
    if (prev && this.currentEndsAt !== null && this.now < this.currentEndsAt) {
      this.emitCancel(prev.requestId, `interrupted by ${to} (${reason})`);
    }

    if (to === 'stopped' || to === 'dormant') {
      // Hosts stop capture on privacy stop and sleep; music mode must be re-enabled by the owner.
      this.musicMode = false;
      this.tunerMode = false;
      this.soundActive = false;
      this.musicMood = null;
      // Sleep and privacy stop end focus sessions and games too (hosts stop their timers).
      if (this.focusMs !== null || this.game) this.trace({ t: this.now, type: 'cancel', requestId: this.game ? 'game' : 'focus', reason: `${this.game ? 'game' : 'focus session'} ended: ${to}` });
      this.focusMs = null;
      this.game = null;
      if (this.pending) {
        this.trace({ t: this.now, type: 'cancel', requestId: this.pending.id, reason: `request abandoned: ${to}` });
        this.pending = null;
      }
    }
    this.state = to;
    this.stateSince = this.now;
    if (from !== to || !prev) this.trace({ t: this.now, type: 'transition', from, to, reason });

    const intent = this.buildIntent(to, reason, extra);
    this.current = intent;
    this.currentEndsAt = intent.durationMs !== undefined ? this.now + intent.durationMs : null;
    for (const s of this.sinks) s.perform(intent);
    this.trace({ t: this.now, type: 'perform', intent });
  }

  private buildIntent(
    state: RuntimeState,
    reason: string,
    extra: EnterExtra,
  ): ExpressionIntent {
    const t = this.character.timing;
    const scale = this.timeScale;
    const base = (kind: IntentKind, intensity: number): ExpressionIntent => ({
      requestId: `${this.character.id}-${++this.requestCounter}`,
      kind,
      intensity,
      reason,
    });
    switch (state) {
      case 'stopped':
        return { ...base('rest', 0), variant: 'privacy', caption: 'PAUSED' };
      case 'dormant':
        return { ...base('rest', 0.1), variant: 'sleep' };
      case 'waking':
        return { ...base('wake', 0.8), durationMs: Math.round(t.wakeDurationMs * scale) };
      case 'idle':
        return base('idle', 0.3);
      case 'music':
        return this.musicMood ? { ...base('music', 0.6), variant: this.musicMood } : base('music', 0.6);
      case 'listening':
        return base('listen', 0.6);
      case 'thinking':
        if (extra.search === 'external') return { ...base('search', 0.7), variant: 'external' };
        if (extra.search) return base('search', 0.6);
        if (extra.discover) {
          const d = extra.discover;
          return d.documentId
            ? { ...base('discover', 0.8), referenceId: d.documentId, ...(d.alternates ? { alternates: d.alternates } : {}) }
            : { ...base('discover', 0.5), variant: 'none' };
        }
        return base('think', 0.5);
      case 'presenting': {
        const r = extra.result!;
        const kind: IntentKind = r.tone === 'uncertain' || r.tone === 'error' ? 'uncertain' : 'present';
        // A ritual flourish gets extra time for its build-up before the reveal.
        const ms = Math.min(t.presentMaxMs, t.presentBaseMs + r.message.length * t.presentPerCharMs) + (r.flourish ? 1800 : 0) + (r.detail ? t.presentBaseMs : 0);
        return {
          ...base(kind, r.tone === 'greeting' ? 0.8 : 0.6),
          durationMs: Math.round(ms * scale),
          message: r.message,
          variant: r.flourish ?? r.tone,
          ...(r.caption ? { caption: r.caption } : {}),
          ...(r.detail ? { detail: r.detail } : {}),
          ...(r.symbol ? { symbol: r.symbol } : {}),
          ...(r.verdict ? { verdict: r.verdict } : {}),
        };
      }
      case 'curious':
        return extra.focus ? { ...base('notice', 0.5), focus: extra.focus } : base('notice', 0.5);
      case 'attentive':
        return this.lastPointer ? { ...base('attend', 0.7), focus: this.lastPointer } : base('attend', 0.7);
      case 'celebrating':
        return { ...base('celebrate', 0.9), durationMs: Math.round(t.celebrateDurationMs * scale) };
      case 'warning':
        return { ...base('warn', 0.8), caption: '!', message: extra.message ?? 'Warning' };
      case 'touched': {
        const tc = extra.touch ?? { variant: 'hold' };
        return { ...base('touch', tc.variant === 'flung' ? 0.9 : 0.6), variant: tc.variant, ...(tc.durationMs ? { durationMs: Math.round(tc.durationMs * scale) } : {}) };
      }
      case 'focus':
        return { ...base('focus', 0.2), variant: 'hourglass', timerMs: this.focusMs ?? 0 };
      case 'tuning':
        return base('tune', 0.5);
      case 'guest':
        return { ...base('guest', 0.6), variant: this.guest?.id ?? 'guest', speaker: this.guest?.displayName ?? 'Guest' };
      case 'game': {
        const m = extra.moment ?? { variant: 'play' };
        return {
          ...base('game', m.variant === 'caught' ? 0.9 : 0.6),
          variant: m.variant,
          streak: this.game?.streak ?? 0,
          ...(m.durationMs ? { durationMs: Math.round(m.durationMs * scale) } : {}),
        };
      }
      case 'playing': {
        if (extra.gag) {
          const g = extra.gag;
          return {
            ...base('play', 0.7),
            durationMs: Math.round(g.durationMs * scale),
            caption: g.caption,
            message: g.description,
            variant: g.variant,
            referenceId: g.id,
            mock: extra.mock ?? true,
          };
        }
        const h = extra.habit;
        return {
          ...base('play', 0.3),
          durationMs: Math.round((h?.durationMs ?? 2000) * scale),
          variant: h?.variant ?? 'ambient',
          ...(h?.description ? { message: h.description } : {}),
          ...(h?.caption ? { caption: h.caption } : {}),
          ...(h?.symbol ? { symbol: h.symbol } : {}),
        };
      }
    }
  }

  private emitFocus(p: FocusPoint): void {
    for (const s of this.sinks) s.setFocus(p);
  }

  private emitCancel(requestId: string, reason: string): void {
    for (const s of this.sinks) s.cancel(requestId);
    this.trace({ t: this.now, type: 'cancel', requestId, reason });
  }

  private drop(event: InputEvent['type'] | 'ambient', reason: string): void {
    this.trace({ t: this.now, type: 'drop', event, reason });
  }

  private trace(entry: TraceEntry): void {
    for (const l of this.traceListeners) l(entry);
  }
}
