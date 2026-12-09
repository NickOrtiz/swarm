import {
  CharacterRuntime,
  ScenarioPlayer,
  type HumorFrequency,
  type InputEvent,
  type Scenario,
  type TimedEvent,
  type TraceEntry,
  type ExpressionIntent,
  type AmbientContext,
  type WeatherCondition,
  type MusicMood,
  WEATHER,
} from '../core';
import { TextEmbodiment } from '../communication/text-embodiment';
import {
  MOTE,
  MOTE_TUNING_CONTROLS,
  MoteBody,
  PresetStore,
  sanitizeTuning,
  type KeyValueStore,
  type MoteTuning,
} from '../characters/mote';
import type { LabAudioStatus, LabWorld, TuningValues, LabKnowledgeStatus } from '../laboratory/types';
import { AudioFeatureExtractor, type AudioFeatures, type AudioSource } from '../perception/audio';
import { SyntheticMusicSource, type SyntheticStyle } from '../perception/synthetic-audio';
import { MoodTracker } from '../perception/music-mood';
import type { OpenSpeech, SpeechCapture } from '../perception/speech';
import { daypartOf, occasionsOn, OCCASIONS } from '../perception/calendar';
import { isAllowedAction, MAX_PROMPT_CHARS, type Responder, type Response } from '../cognition/responder';
import { respondTo, ScriptedResponder } from '../cognition/scripted-responder';
import { assess, extractiveProvider, plain, type AnswerProvider, type Assessment, type LoadedVault } from '../knowledge';
import { MAX_RETRIEVED, parseRequestResult, type RequestResult } from '../core';

/** A cited note, as shown in the conversation panel (plain text only). */
export interface Citation {
  id: string;
  title: string;
  path: string;
  status: string;
  fixture: boolean;
}

export interface ConversationEntry {
  id: number;
  role: 'owner' | 'character';
  text: string;
  via?: 'typed' | 'speech';
  /** For character entries: where the content came from. */
  source?: 'scripted' | 'model' | 'knowledge';
  symbol?: string;
  caption?: string;
  /** Notes the reply is grounded in (only ids a real retrieval returned). */
  citations?: Citation[];
  /** More retrieved results the owner can ask for ("next result"). */
  more?: number;
}

/** Minimum visible "thinking" before a local, instant reply is shown (pacing only). */
const MIN_THINK_MS = 700;
/** Knowledge: the search spin shows for at least this long (director decision), then the result is "read". */
const SEARCH_SPIN_MS = 2000;
const READ_MS = 1800;
const NOTHING_FOUND_MS = 1500;
/** Storage keys for the daily word ritual: the setting and the last local date it ran. */
const DAILY_WORD_KEY = 'swarm.mote.ritual.daily-word.v1';
const DAILY_WORD_LAST_KEY = 'swarm.mote.ritual.daily-word.last.v1';
/** Calm idle time before the daily word may appear. */
const DAILY_WORD_IDLE_MS = 30_000;
/** Director decision: the retrieval spin always lasts at least this long. */
export const MIN_SEARCH_SPIN_MS = 2000;
import { SCENARIOS } from '../../fixtures/scenarios';

/**
 * Composition root for the browser app: wires the shared runtime to Mote's
 * body and the text double, owns virtual time, scenario playback and
 * recording. This is the only place that knows both the core and Mote.
 */
export class World implements LabWorld {
  readonly characterName = MOTE.displayName;
  readonly gags = MOTE.gags.map((g) => ({ id: g.id, caption: g.caption }));
  readonly habits = MOTE.ambientHabits.map((h) => ({ id: h.id, rare: h.rare ?? false, when: h.when ?? null }));
  readonly scenarios = SCENARIOS;
  readonly controls = MOTE_TUNING_CONTROLS;
  readonly presets: PresetStore;

  seed: number;
  paused = false;
  speed = 1;
  runtime!: CharacterRuntime;
  body!: MoteBody;
  text!: TextEmbodiment;

  private tuning: MoteTuning;
  private player: ScenarioPlayer | null = null;
  private recordingEvents: TimedEvent[] | null = null;
  private recordStart = 0;
  private stepOnce = false;
  private frameTimes: number[] = [];
  private viewport = { w: 1200, h: 800 };
  private readonly traceL = new Set<(e: TraceEntry) => void>();
  private readonly textL = new Set<(t: string, k: string) => void>();
  private readonly changeL = new Set<() => void>();
  private detach: Array<() => void> = [];

  private audio: { source: AudioSource; extractor: AudioFeatureExtractor } | null = null;
  /** Visual-only mock features while replaying a scenario that turns music mode on. */
  private scenarioAudio: { source: AudioSource; extractor: AudioFeatureExtractor } | null = null;
  private features: AudioFeatures | null = null;
  private readonly mood = new MoodTracker();
  private reportedMood: MusicMood | null = null;
  private audioError: string | null = null;
  private readonly openMicrophone: ((deviceId?: string) => Promise<AudioSource>) | null;
  private readonly openSpeech: OpenSpeech | null;
  private readonly responder: Responder;
  private requestCounter = 0;
  private replies: Array<{ id: string; response: Response; readyAt: number }> = [];
  private speech: SpeechCapture | null = null;
  private pttHeld = false;
  readonly conversation: ConversationEntry[] = [];
  private readonly clock: () => Date;
  readonly vault: LoadedVault | null;
  private readonly answerer: AnswerProvider;
  /** The knowledge request in flight: search spin, then reading the focused result. */
  private job: { id: string; phase: 'search' | 'read'; at: number; assessment: Assessment; focus: number } | null = null;
  /** Last completed search, for "next result". */
  private lastSearch: { assessment: Assessment; focus: number } | null = null;
  /** Last search of any outcome (Lab status). */
  private lastAssessed: { assessment: Assessment; focus: number } | null = null;
  private readonly storage: KeyValueStore;
  /** Daily word ritual (on by default; local only). */
  dailyWord: boolean;
  private idleForMs = 0;
  private ritualCounter = 0;
  private contextSent = '';
  private contextCheckInMs = 0;
  /** Lab override (mock) takes precedence over live weather. */
  private weather: { condition: WeatherCondition; mock: boolean } | null = null;
  private liveWeather: { condition: WeatherCondition; mock: boolean } | null = null;
  private occasionOverride: string[] | null = null;
  private entryCounter = 0;
  private readonly conversationL = new Set<() => void>();
  /** A mock performance audition that bypasses the runtime (Laboratory only). */
  private preview: {
    steps: Array<{ intent: ExpressionIntent; ms: number }>;
    index: number;
    elapsed: number;
    results: number;
    shown: number;
    readMs: number;
  } | null = null;

  constructor(options: {
    seed: number;
    tuning: MoteTuning;
    storage: KeyValueStore;
    /** Host adapter for an opt-in microphone; absent where unsupported. */
    openMicrophone?: (deviceId?: string) => Promise<AudioSource>;
    /** Host adapter for on-device push-to-talk; absent where unsupported. */
    openSpeech?: OpenSpeech;
    responder?: Responder;
    /** Local knowledge source (fixture vault now; read-only real vault in M6). */
    knowledge?: { vault: LoadedVault; provider?: AnswerProvider };
    /** Local clock for seasons and time of day (injectable for tests). */
    clock?: () => Date;
  }) {
    this.clock = options.clock ?? (() => new Date());
    this.vault = options.knowledge?.vault ?? null;
    this.answerer = options.knowledge?.provider ?? extractiveProvider;
    this.seed = options.seed;
    this.tuning = options.tuning;
    this.presets = new PresetStore(options.storage);
    this.storage = options.storage;
    this.dailyWord = options.storage.getItem(DAILY_WORD_KEY) !== 'off';
    this.openMicrophone = options.openMicrophone ?? null;
    this.openSpeech = options.openSpeech ?? null;
    this.responder = options.responder ?? new ScriptedResponder();
    this.build(options.seed);
  }

  // ── lifecycle ────────────────────────────────────────────────────────────

  private build(seed: number): void {
    this.stopAudio('world reset');
    this.abortSpeech();
    this.replies = [];
    this.scenarioAudio = null;
    this.detach.forEach((d) => d());
    this.body?.dispose();
    this.text?.dispose();
    this.seed = seed;
    this.runtime = new CharacterRuntime({ character: MOTE, seed, timeScale: this.tuning.timing });
    this.body = new MoteBody(seed, this.tuning);
    this.body.setViewport(this.viewport.w, this.viewport.h);
    this.text = new TextEmbodiment(MOTE.displayName);
    this.text.onLine((l) => this.textL.forEach((f) => f(l.text, l.kind)));
    this.detach = [
      this.runtime.attach(this.body),
      this.runtime.attach(this.text),
      this.runtime.onTrace((e) => {
        // Privacy stop and sleep end capture immediately, inside the same dispatch.
        if (e.type === 'transition' && (e.to === 'stopped' || e.to === 'dormant')) {
          this.stopAudio(e.to === 'stopped' ? 'privacy stop' : 'sleep');
          this.abortSpeech();
          this.replies = [];
        }
        this.traceL.forEach((f) => f(e));
      }),
    ];
    this.runtime.start();
    this.contextSent = '';
    this.contextCheckInMs = 0;
    this.changed();
  }

  reset(seed: number): void {
    this.player = null;
    this.recordingEvents = null;
    this.build(seed >>> 0);
  }

  setViewport(w: number, h: number): void {
    this.viewport = { w, h };
    this.body.setViewport(w, h);
  }

  tick(realDtMs: number): void {
    this.frameTimes.push(realDtMs);
    if (this.frameTimes.length > 30) this.frameTimes.shift();
    if (this.paused && !this.stepOnce) return;
    const dt = this.stepOnce ? 16 : realDtMs * this.speed;
    this.stepOnce = false;
    this.processAudio(realDtMs);
    if (this.player) {
      this.player.advance(dt);
      if (this.player.done) {
        this.player = null;
        this.changed();
      }
    } else if (this.preview) {
      this.advancePreview(dt);
    } else {
      this.runtime.advance(dt);
    }
    this.flushReplies();
    this.advanceKnowledge();
    this.maybeDailyWord(dt);
    this.contextCheckInMs -= realDtMs;
    if (this.contextCheckInMs <= 0) {
      this.contextCheckInMs = 5000;
      this.syncContext();
    }
    this.body.step(dt);
  }

  // ── rituals ─────────────────────────────────────────────────────────────

  setDailyWord(on: boolean): void {
    this.dailyWord = on;
    this.storage.setItem(DAILY_WORD_KEY, on ? 'on' : 'off');
    this.changed();
  }

  /** Once per local day, after a calm idle stretch: a drumroll and the word of the day. */
  private maybeDailyWord(dt: number): void {
    const s = this.runtime.snapshot();
    this.idleForMs = s.state === 'idle' && !this.player && !this.preview ? this.idleForMs + dt : 0;
    if (!this.dailyWord || this.idleForMs < DAILY_WORD_IDLE_MS) return;
    const now = this.clock();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    if (this.storage.getItem(DAILY_WORD_LAST_KEY) === today) return;
    this.storage.setItem(DAILY_WORD_LAST_KEY, today);
    this.idleForMs = 0;
    const id = `ritual-${++this.ritualCounter}`;
    this.dispatch({ type: 'request.start', requestId: id, via: 'ritual' });
    if (this.runtime.snapshot().pendingRequest !== id) return;
    const response = respondTo('word of the day', { now, ...s.context });
    this.replies.push({ id, response, readyAt: this.runtime.snapshot().now + MIN_THINK_MS });
  }

  // ── ambient context (local calendar; weather is mock until a source is approved) ──

  /** Send season/holiday/time-of-day/weather to the runtime when it changes. Not during playback. */
  private syncContext(): void {
    if (this.player || this.runtime.snapshot().state === 'stopped') return;
    const now = this.clock();
    const ctx = { occasions: this.occasionOverride ?? occasionsOn(now), daypart: daypartOf(now), weather: this.weather ?? this.liveWeather };
    const key = JSON.stringify(ctx);
    if (key === this.contextSent) return;
    this.contextSent = key;
    this.dispatch({ type: 'context.update', ...ctx });
  }

  /** Live weather from an approved source (opt-in). `null` clears it. */
  setLiveWeather(condition: WeatherCondition | null): void {
    this.liveWeather = condition ? { condition, mock: false } : null;
    this.syncContext();
    this.changed();
  }

  /** Lab: pretend weather (labeled mock). `null` clears it. */
  setMockWeather(condition: WeatherCondition | null): void {
    this.weather = condition ? { condition, mock: true } : null;
    this.syncContext();
    this.changed();
  }

  /** Lab: preview another occasion (e.g. halloween) instead of today's. `null` = use the calendar. */
  setOccasionOverride(occasions: string[] | null): void {
    this.occasionOverride = occasions;
    this.syncContext();
    this.changed();
  }

  get ambient(): AmbientContext {
    return this.runtime.snapshot().context;
  }

  /** What the local calendar says today, regardless of overrides. */
  get occasionsToday(): string[] {
    return occasionsOn(this.clock());
  }

  readonly allOccasions: readonly string[] = OCCASIONS;
  readonly allWeather: readonly WeatherCondition[] = WEATHER;

  // ── input ────────────────────────────────────────────────────────────────

  /** Live input from the user (pointer, keyboard, buttons). */
  dispatch(event: InputEvent): void {
    if (this.preview && event.type !== 'pointer.move' && event.type !== 'pointer.leave' && event.type !== 'context.update') this.endPreview();
    // Privacy stop always works, including during scenario playback.
    if (event.type === 'privacy.stop' && this.player) this.stopScenario();
    // Other live input is ignored during playback so replays stay reproducible.
    if (this.player) return;
    if (this.recordingEvents && (event.type !== 'pointer.move' || this.recordingEvents.length < 5000)) {
      this.recordingEvents.push({ at: Math.round(this.runtime.snapshot().now - this.recordStart), event });
    }
    this.runtime.dispatch(event);
    if (event.type === 'privacy.resume') {
      // Context updates are ignored while stopped; bring the runtime up to date.
      this.contextSent = '';
      this.syncContext();
    }
    this.changed();
  }

  // ── audio (opt-in, local analysis only) ─────────────────────────────────

  get audioStatus(): LabAudioStatus {
    const s = this.audio?.source;
    return {
      source: s ? s.kind : this.scenarioAudio ? 'synthetic' : null,
      label: s?.label ?? (this.scenarioAudio ? 'Synthetic band (mock, scenario)' : ''),
      mock: s ? s.mock : Boolean(this.scenarioAudio),
      features: this.features,
      error: this.audioError,
      microphoneAvailable: this.openMicrophone !== null,
    };
  }

  /** Owner-initiated only: opens the microphone and turns on music mode. */
  async startMicrophone(deviceId?: string): Promise<void> {
    this.audioError = null;
    if (!this.openMicrophone) {
      this.audioError = 'Microphone input is not available here.';
      return this.changed();
    }
    if (this.runtime.snapshot().state === 'stopped') {
      this.audioError = 'Resume from privacy stop first.';
      return this.changed();
    }
    if (this.player) {
      this.audioError = 'Stop the scenario first.';
      return this.changed();
    }
    try {
      const source = await this.openMicrophone(deviceId);
      // The owner may have pressed privacy stop while the permission prompt was open.
      if (this.runtime.snapshot().state === 'stopped' || this.player) {
        source.stop();
        return this.changed();
      }
      this.useAudio(source);
    } catch (e) {
      const err = e as Error;
      this.audioError = err.name === 'NotAllowedError' ? 'Microphone permission was declined.' : err.message;
      this.changed();
    }
  }

  /** Mock audio for tuning and demos without a microphone. */
  startSynthetic(style: SyntheticStyle = 'groove'): void {
    this.audioError = null;
    if (this.player || this.runtime.snapshot().state === 'stopped') return;
    if (this.audio) this.stopAudio('switch style');
    this.useAudio(new SyntheticMusicSource({ style }));
  }

  private useAudio(source: AudioSource): void {
    this.stopAudio('switching source');
    this.audio = { source, extractor: new AudioFeatureExtractor() };
    if (this.runtime.snapshot().state === 'dormant') this.dispatch({ type: 'command.wake' });
    this.dispatch({ type: 'audio.mode', mode: 'music' });
  }

  stopAudio(_reason = 'stopped'): void {
    const had = this.audio;
    if (!had) return;
    this.audio = null;
    had.source.stop();
    this.features = null;
    this.mood.reset();
    this.reportedMood = null;
    this.body?.setAudioFeatures(null);
    const state = this.runtime?.snapshot().state;
    // On privacy stop / sleep the runtime already cleared music mode.
    if (state && state !== 'stopped' && state !== 'dormant' && this.runtime.snapshot().musicMode) {
      this.runtime.dispatch({ type: 'audio.mode', mode: 'off' });
    }
    this.changed();
  }

  private processAudio(dtMs: number): void {
    if (this.audio?.source.ended) {
      this.audioError = 'The audio input ended.';
      this.stopAudio('ended');
    }
    // Scenario replay with music mode: drive visuals from labeled mock audio, no presence events.
    if (!this.audio && this.player && this.runtime.snapshot().musicMode) {
      this.scenarioAudio ??= { source: new SyntheticMusicSource({ leadInS: 0 }), extractor: new AudioFeatureExtractor() };
    } else if (this.scenarioAudio && (!this.player || !this.runtime.snapshot().musicMode)) {
      this.scenarioAudio = null;
      this.features = null;
      this.body.setAudioFeatures(null);
    }
    const active = this.audio ?? this.scenarioAudio;
    if (!active) return;
    const frame = active.source.read(dtMs);
    if (!frame) return;
    const { features, presence } = active.extractor.push(frame, dtMs);
    this.features = features;
    this.body.setAudioFeatures(features);
    if (presence !== undefined && active === this.audio) this.dispatch({ type: 'audio.presence', active: presence });
    // Mood: from live audio only (scenario visuals are mock and replay their own events).
    if (active === this.audio) {
      this.mood.push(frame, features, dtMs);
      if (this.mood.current !== this.reportedMood) {
        this.reportedMood = this.mood.current;
        this.dispatch({ type: 'audio.mood', mood: this.reportedMood });
      }
    }
  }

  /** Latest mood measurements (Laboratory readout). */
  get moodStatus(): { mood: MusicMood | null; beatsPerSecond: number; tiltDb: number } {
    return { mood: this.mood.current, ...this.mood.stats };
  }

  // ── performance previews (proposals; mock, Laboratory only) ─────────────

  get previewing(): boolean {
    return this.preview !== null;
  }

  /**
   * Proposed M5 retrieval animation, as a labeled mock (director notes 2026-12-08):
   * - the loading spin lasts at least 2 s, longer if the search takes longer;
   * - the zoom holds on the result dot for as long as the result is being read;
   * - the best result is shown, with the others announced and available on request.
   * Drives the body directly; the runtime is held still until it ends. Nothing is searched.
   */
  previewRetrieval(found: boolean, opts: { searchMs?: number; readMs?: number; results?: number } = {}): void {
    if (this.player || this.runtime.snapshot().state === 'stopped') return;
    const searchMs = Math.max(MIN_SEARCH_SPIN_MS, opts.searchMs ?? 1200);
    const results = found ? Math.max(1, opts.results ?? 3) : 0;
    this.preview = { steps: [], index: 0, elapsed: 0, results, shown: 0, readMs: opts.readMs ?? 2400 };
    this.preview.steps.push({ intent: { requestId: this.previewId('search'), kind: 'search', intensity: 0.6, mock: true }, ms: searchMs });
    if (found) this.preview.steps.push(...this.resultSteps(0));
    else
      this.preview.steps.push({
        intent: { requestId: this.previewId('none'), kind: 'discover', intensity: 0.5, durationMs: 2600, variant: 'none', mock: true, message: 'No matching notes (mock preview).' },
        ms: 2600,
      });
    this.startPreviewStep();
  }

  /** "Show me another one": zoom into the next-best result (mock preview only). */
  previewNextResult(): boolean {
    const pv = this.preview;
    if (!pv || pv.results < 2) return false;
    const next = (pv.shown + 1) % pv.results;
    pv.steps = this.resultSteps(next);
    pv.index = 0;
    pv.elapsed = 0;
    pv.shown = next;
    this.startPreviewStep();
    return true;
  }

  get previewResults(): { shown: number; total: number } | null {
    return this.preview && this.preview.results > 0 ? { shown: this.preview.shown, total: this.preview.results } : null;
  }

  private resultSteps(k: number): Array<{ intent: ExpressionIntent; ms: number }> {
    const pv = this.preview!;
    const others = pv.results - 1;
    const rank = k === 0 ? 'Best match' : `Result ${k + 1} of ${pv.results}`;
    return [
      {
        intent: { requestId: this.previewId(`read-${k}`), kind: 'discover', intensity: 0.8, referenceId: `mock-note-${k}`, alternates: others, mock: true },
        ms: pv.readMs,
      },
      {
        intent: {
          requestId: this.previewId(`show-${k}`),
          kind: 'present',
          intensity: 0.7,
          durationMs: 4500,
          symbol: 'check',
          variant: 'answer',
          mock: true,
          message: `${rank}: “Sample note ${String.fromCharCode(65 + k)}” [mock preview — nothing was searched]${
            others ? ` · ${others} other result${others > 1 ? 's' : ''} available — ask for “next result”.` : ''
          }`,
        },
        ms: 4500,
      },
    ];
  }

  private previewId(s: string): string {
    return `preview-${s}-${this.runtime.snapshot().now.toFixed(0)}`;
  }

  private startPreviewStep(): void {
    const step = this.preview!.steps[this.preview!.index]!;
    this.body.perform(step.intent);
    this.text.perform(step.intent);
    this.changed();
  }

  private advancePreview(dt: number): void {
    const pv = this.preview!;
    pv.elapsed += dt;
    if (pv.elapsed < pv.steps[pv.index]!.ms) return;
    pv.index++;
    pv.elapsed = 0;
    if (!pv.steps[pv.index]) return this.endPreview();
    this.startPreviewStep();
  }

  private endPreview(): void {
    if (!this.preview) return;
    this.preview = null;
    const current = this.runtime.snapshot().current;
    if (current) this.body.perform(current);
    this.changed();
  }

  // ── communication (M4) ───────────────────────────────────────────────────

  /** Owner prompt (typed or transcribed). Returns an error message if refused. */
  submitPrompt(raw: string, via: 'typed' | 'speech' = 'typed'): string | null {
    const text = raw.replace(/\s+/g, ' ').trim();
    if (!text) return 'Type something first.';
    if (text.length > MAX_PROMPT_CHARS) return `Keep it under ${MAX_PROMPT_CHARS} characters.`;
    if (this.player) return 'Stop the scenario first.';
    if (this.runtime.snapshot().state === 'stopped') return 'Paused for privacy. Resume first.';
    const id = `req-${++this.requestCounter}`;
    this.log({ role: 'owner', text, via });
    this.dispatch({ type: 'request.start', requestId: id, via });
    if (this.runtime.snapshot().pendingRequest !== id) return 'Busy with something important (warning). Dismiss it first.';
    const startedAt = this.runtime.snapshot().now;
    this.responder.respond(text, { now: this.clock(), ...this.runtime.snapshot().context }).then(
      (response) => this.replies.push({ id, response, readyAt: startedAt + (response.knowledge && this.vault ? 0 : MIN_THINK_MS) }),
      () =>
        this.replies.push({
          id,
          response: { result: { tone: 'error', caption: 'OOPS', message: 'Something went wrong while answering.', source: 'scripted' } },
          readyAt: startedAt,
        }),
    );
    return null;
  }

  cancelRequest(): void {
    const id = this.runtime.snapshot().pendingRequest;
    if (id) this.dispatch({ type: 'request.cancel', requestId: id });
    this.replies = [];
  }

  private flushReplies(): void {
    if (!this.replies.length) return;
    const now = this.runtime.snapshot().now;
    const due = this.replies.filter((r) => r.readyAt <= now);
    if (!due.length) return;
    this.replies = this.replies.filter((r) => r.readyAt > now);
    for (const { id, response } of due) {
      if (this.runtime.snapshot().pendingRequest !== id) continue; // superseded, cancelled or abandoned
      if (response.knowledge && this.vault) {
        this.startKnowledge(id, response.knowledge);
        continue;
      }
      let result;
      try {
        result = parseRequestResult(response.result);
      } catch {
        result = { tone: 'error' as const, caption: 'OOPS', message: 'I produced an invalid reply, so I discarded it.', source: 'scripted' as const };
      }
      this.dispatch({ type: 'request.result', requestId: id, result });
      this.log({
        role: 'character',
        text: result.message,
        source: result.source,
        ...(result.symbol ? { symbol: result.symbol } : {}),
        ...(result.caption ? { caption: result.caption } : {}),
      });
      const action = response.action;
      if (isAllowedAction(action)) this.dispatch(action);
    }
  }

  // ── knowledge (M5): real local retrieval, choreographed ─────────────────

  private startKnowledge(id: string, k: NonNullable<Response['knowledge']>): void {
    const vault = this.vault!;
    const now = this.runtime.snapshot().now;
    if (k.kind === 'next') {
      const last = this.lastSearch;
      const next = last ? last.focus + 1 : 0;
      if (!last || next >= last.assessment.results.length) {
        const message = last ? 'That was the last result.' : "There's no earlier search to show more results from.";
        this.finishWith(id, { tone: 'uncertain', symbol: 'question', message, source: 'knowledge' });
        return;
      }
      const doc = last.assessment.results[next]!.id;
      this.dispatch({ type: 'knowledge.focus', requestId: id, documentId: doc, alternates: last.assessment.results.length - 1 - next });
      this.job = { id, phase: 'read', at: now + READ_MS, assessment: last.assessment, focus: next };
      return;
    }
    const assessment = assess(vault.index, k.query, this.clock());
    this.dispatch({ type: 'knowledge.search.started', requestId: id });
    this.job = { id, phase: 'search', at: now + SEARCH_SPIN_MS, assessment, focus: 0 };
  }

  private advanceKnowledge(): void {
    const job = this.job;
    if (!job) return;
    const s = this.runtime.snapshot();
    if (s.pendingRequest !== job.id) {
      this.job = null; // cancelled, superseded, privacy stop or sleep
      return;
    }
    if (s.now < job.at) return;
    if (job.phase === 'search') {
      const a = job.assessment;
      const ids = a.results.map((h) => h.id);
      // Evidence the answer leans on (a replacement or a conflicting note) counts as retrieved.
      for (const extra of [a.supersededBy, ...a.conflicts]) if (extra && !ids.includes(extra)) ids.push(extra);
      this.dispatch({
        type: 'knowledge.search.completed',
        requestId: job.id,
        documentIds: ids.slice(0, MAX_RETRIEVED),
        sufficiency: a.sufficiency,
        freshness: a.freshness,
      });
      job.phase = 'read';
      job.at = s.now + (ids.length ? READ_MS : NOTHING_FOUND_MS);
      return;
    }
    this.job = null;
    const result = this.answerer.answer(job.assessment, this.vault!.index, job.focus);
    this.lastSearch = job.assessment.results.length ? { assessment: job.assessment, focus: job.focus } : null;
    this.lastAssessed = { assessment: job.assessment, focus: job.focus };
    this.finishWith(job.id, result, job.assessment.results.length - 1 - job.focus);
  }

  /** Validate and present a knowledge result; log it with readable citations. */
  private finishWith(id: string, raw: RequestResult, more = 0): void {
    let result: RequestResult;
    try {
      result = parseRequestResult(raw);
    } catch {
      result = { tone: 'error', caption: 'OOPS', message: 'I produced an invalid reply, so I discarded it.', source: 'scripted' };
    }
    this.dispatch({ type: 'request.result', requestId: id, result });
    // Show only citations the runtime accepted (it drops ids that were not retrieved).
    const retrieved = new Set(this.runtime.snapshot().retrieval?.documentIds ?? []);
    const citations = (result.citations ?? [])
      .filter((c) => retrieved.has(c))
      .map((c) => this.vault?.index.notes.get(c))
      .filter((n): n is NonNullable<typeof n> => !!n)
      .map((n) => ({ id: n.id, title: n.title, path: n.path, status: n.status, fixture: n.fixture }));
    this.log({
      role: 'character',
      text: result.message,
      source: result.source,
      ...(result.symbol ? { symbol: result.symbol } : {}),
      ...(result.caption ? { caption: result.caption } : {}),
      ...(citations.length ? { citations } : {}),
      ...(more > 0 ? { more } : {}),
    });
  }

  knowledgeStatus(): LabKnowledgeStatus | null {
    const v = this.vault;
    if (!v) return null;
    const src = this.job ?? this.lastAssessed;
    const a = src?.assessment;
    return {
      label: v.label,
      fixture: v.fixture,
      notes: v.index.size,
      skipped: v.skipped,
      last: a
        ? { query: a.query, sufficiency: a.sufficiency, freshness: a.freshness, results: a.results.map((r) => r.id), focus: src!.focus, staleReasons: a.staleReasons, conflicts: a.conflicts }
        : null,
    };
  }

  /** Readable text of a note that was actually retrieved (for "open note"). Plain text only. */
  noteText(id: string): { title: string; path: string; status: string; fixture: boolean; text: string } | null {
    const retrieved = this.runtime.snapshot().retrieval?.documentIds ?? [];
    const cited = this.conversation.some((e) => e.citations?.some((c) => c.id === id));
    if (!retrieved.includes(id) && !cited) return null;
    const n = this.vault?.index.notes.get(id);
    return n ? { title: n.title, path: n.path, status: n.status, fixture: n.fixture, text: plain(n.body) } : null;
  }

  get speechAvailable(): boolean {
    return this.openSpeech !== null;
  }

  /** Push-to-talk pressed: attention first, then on-device capture. */
  async beginPushToTalk(): Promise<void> {
    if (this.pttHeld) return;
    this.pttHeld = true;
    this.dispatch({ type: 'attention.request' });
    if (!this.openSpeech || this.runtime.snapshot().state !== 'attentive') return;
    try {
      const capture = await this.openSpeech();
      if (!this.pttHeld || this.runtime.snapshot().state !== 'attentive') {
        capture.abort();
        return;
      }
      this.speech = capture;
      this.dispatch({ type: 'speech.start' });
    } catch (e) {
      this.log({ role: 'character', text: `Speech input failed: ${(e as Error).message}`, source: 'scripted' });
    }
  }

  /** Push-to-talk released: finish capture and submit the transcript, if any. */
  async endPushToTalk(): Promise<void> {
    if (!this.pttHeld) return;
    this.pttHeld = false;
    const capture = this.speech;
    this.speech = null;
    if (!capture) {
      this.dispatch({ type: 'attention.release' });
      return;
    }
    const text = await capture.stop();
    if (this.runtime.snapshot().state !== 'listening') return; // privacy stop / sleep in the meantime
    this.dispatch({ type: 'speech.end' });
    if (text.trim()) this.submitPrompt(text, 'speech');
    else this.dispatch({ type: 'attention.release' });
  }

  get speechInterim(): string {
    return this.speech?.interim ?? '';
  }

  private abortSpeech(): void {
    this.pttHeld = false;
    this.speech?.abort();
    this.speech = null;
  }

  onConversation(l: () => void): () => void {
    this.conversationL.add(l);
    return () => this.conversationL.delete(l);
  }

  clearConversation(): void {
    this.conversation.length = 0;
    this.conversationL.forEach((f) => f());
  }

  private log(entry: Omit<ConversationEntry, 'id'>): void {
    this.conversation.push({ id: ++this.entryCounter, ...entry });
    if (this.conversation.length > 50) this.conversation.shift();
    this.conversationL.forEach((f) => f());
  }

  setHumor(frequency: HumorFrequency): void {
    this.dispatch({ type: 'settings.humor', frequency });
  }

  // ── tuning ───────────────────────────────────────────────────────────────

  getTuning(): TuningValues {
    return { ...this.tuning };
  }

  getMoteTuning(): MoteTuning {
    return { ...this.tuning };
  }

  setTuning(t: TuningValues): void {
    this.tuning = sanitizeTuning(t, this.tuning);
    this.body.setTuning(this.tuning);
    this.runtime.setTimeScale(this.tuning.timing);
    this.changed();
  }

  setPaused(p: boolean): void {
    this.paused = p;
    this.changed();
  }

  /**
   * Fast-forward the simulation by `ms` in fixed 16 ms frames, then pause.
   * Used for reproducible reference captures (?scenario=…&at=…).
   */
  seek(ms: number): void {
    this.paused = false;
    for (let t = 0; t < ms; t += 16) this.tick(16);
    this.paused = true;
    this.changed();
  }

  stepFrame(): void {
    this.stepOnce = true;
  }

  setSpeed(s: number): void {
    this.speed = Math.min(4, Math.max(0.1, s));
    this.changed();
  }

  // ── scenarios & recording ────────────────────────────────────────────────

  get scenario() {
    return this.player ? { scenario: this.player.scenario, progress: this.player.progress } : null;
  }

  get recording(): boolean {
    return this.recordingEvents !== null;
  }

  playScenario(s: Scenario): void {
    this.build(s.seed);
    this.player = new ScenarioPlayer(s, this.runtime);
    this.changed();
  }

  stopScenario(): void {
    this.player = null;
    this.changed();
  }

  startRecording(): void {
    this.recordingEvents = [];
    this.recordStart = this.runtime.snapshot().now;
    this.changed();
  }

  stopRecording(): TimedEvent[] {
    const events = this.recordingEvents ?? [];
    this.recordingEvents = null;
    this.changed();
    return events;
  }

  // ── observation ──────────────────────────────────────────────────────────

  snapshot() {
    return this.runtime.snapshot();
  }

  dispose(): void {
    this.stopAudio('dispose');
    this.detach.forEach((d) => d());
    this.body.dispose();
  }

  fps(): number {
    const avg = this.frameTimes.reduce((a, b) => a + b, 0) / (this.frameTimes.length || 1);
    return avg > 0 ? 1000 / avg : 0;
  }

  onTrace(l: (e: TraceEntry) => void) {
    this.traceL.add(l);
    return () => this.traceL.delete(l);
  }

  onText(l: (text: string, kind: string) => void) {
    this.textL.add(l);
    return () => this.textL.delete(l);
  }

  onChange(l: () => void) {
    this.changeL.add(l);
    return () => this.changeL.delete(l);
  }

  private changed(): void {
    this.changeL.forEach((f) => f());
  }
}
