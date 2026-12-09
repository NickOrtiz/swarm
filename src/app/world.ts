import {
  CharacterRuntime,
  ScenarioPlayer,
  type HumorFrequency,
  type InputEvent,
  type Scenario,
  type TimedEvent,
  type TraceEntry,
  type ExpressionIntent,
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
import type { LabAudioStatus, LabWorld, TuningValues } from '../laboratory/types';
import { AudioFeatureExtractor, type AudioFeatures, type AudioSource } from '../perception/audio';
import { SyntheticMusicSource } from '../perception/synthetic-audio';
import type { OpenSpeech, SpeechCapture } from '../perception/speech';
import { ALLOWED_ACTIONS, MAX_PROMPT_CHARS, type Responder, type Response } from '../cognition/responder';
import { ScriptedResponder } from '../cognition/scripted-responder';
import { parseRequestResult } from '../core';

export interface ConversationEntry {
  id: number;
  role: 'owner' | 'character';
  text: string;
  via?: 'typed' | 'speech';
  /** For character entries: where the content came from. */
  source?: 'scripted' | 'model' | 'knowledge';
  symbol?: string;
  caption?: string;
}

/** Minimum visible "thinking" before a local, instant reply is shown (pacing only). */
const MIN_THINK_MS = 700;
import { SCENARIOS } from '../../fixtures/scenarios';

/**
 * Composition root for the browser app: wires the shared runtime to Mote's
 * body and the text double, owns virtual time, scenario playback and
 * recording. This is the only place that knows both the core and Mote.
 */
export class World implements LabWorld {
  readonly characterName = MOTE.displayName;
  readonly gags = MOTE.gags.map((g) => ({ id: g.id, caption: g.caption }));
  readonly habits = MOTE.ambientHabits.map((h) => ({ id: h.id }));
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
  private audioError: string | null = null;
  private readonly openMicrophone: ((deviceId?: string) => Promise<AudioSource>) | null;
  private readonly openSpeech: OpenSpeech | null;
  private readonly responder: Responder;
  private requestCounter = 0;
  private replies: Array<{ id: string; response: Response; readyAt: number }> = [];
  private speech: SpeechCapture | null = null;
  private pttHeld = false;
  readonly conversation: ConversationEntry[] = [];
  private entryCounter = 0;
  private readonly conversationL = new Set<() => void>();
  /** A mock performance audition that bypasses the runtime (Laboratory only). */
  private preview: { steps: Array<{ intent: ExpressionIntent; ms: number }>; index: number; elapsed: number } | null = null;

  constructor(options: {
    seed: number;
    tuning: MoteTuning;
    storage: KeyValueStore;
    /** Host adapter for an opt-in microphone; absent where unsupported. */
    openMicrophone?: (deviceId?: string) => Promise<AudioSource>;
    /** Host adapter for on-device push-to-talk; absent where unsupported. */
    openSpeech?: OpenSpeech;
    responder?: Responder;
  }) {
    this.seed = options.seed;
    this.tuning = options.tuning;
    this.presets = new PresetStore(options.storage);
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
    this.body.step(dt);
  }

  // ── input ────────────────────────────────────────────────────────────────

  /** Live input from the user (pointer, keyboard, buttons). */
  dispatch(event: InputEvent): void {
    if (this.preview && event.type !== 'pointer.move' && event.type !== 'pointer.leave') this.endPreview();
    // Privacy stop always works, including during scenario playback.
    if (event.type === 'privacy.stop' && this.player) this.stopScenario();
    // Other live input is ignored during playback so replays stay reproducible.
    if (this.player) return;
    if (this.recordingEvents && (event.type !== 'pointer.move' || this.recordingEvents.length < 5000)) {
      this.recordingEvents.push({ at: Math.round(this.runtime.snapshot().now - this.recordStart), event });
    }
    this.runtime.dispatch(event);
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
  startSynthetic(): void {
    this.audioError = null;
    if (this.player || this.runtime.snapshot().state === 'stopped') return;
    this.useAudio(new SyntheticMusicSource());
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
  }

  // ── performance previews (proposals; mock, Laboratory only) ─────────────

  get previewing(): boolean {
    return this.preview !== null;
  }

  /**
   * Proposed M5 retrieval animation, as a labeled mock: loading spin, then a
   * result dot lights up and the camera zooms in (or, with nothing found, a shrug).
   * Drives the body directly; the runtime is held still until it ends.
   */
  previewRetrieval(found: boolean): void {
    if (this.player || this.runtime.snapshot().state === 'stopped') return;
    const id = (s: string) => `preview-${s}-${this.runtime.snapshot().now.toFixed(0)}`;
    const steps: Array<{ intent: ExpressionIntent; ms: number }> = [
      { intent: { requestId: id('search'), kind: 'search', intensity: 0.6, mock: true }, ms: 2000 },
      found
        ? { intent: { requestId: id('found'), kind: 'discover', intensity: 0.8, durationMs: 4600, referenceId: 'mock-note', mock: true }, ms: 4600 }
        : { intent: { requestId: id('none'), kind: 'discover', intensity: 0.5, durationMs: 2600, variant: 'none', mock: true }, ms: 2600 },
    ];
    this.preview = { steps, index: 0, elapsed: 0 };
    this.body.perform(steps[0]!.intent);
    this.text.perform(steps[0]!.intent);
    this.changed();
  }

  private advancePreview(dt: number): void {
    const pv = this.preview!;
    pv.elapsed += dt;
    if (pv.elapsed < pv.steps[pv.index]!.ms) return;
    pv.index++;
    pv.elapsed = 0;
    const next = pv.steps[pv.index];
    if (!next) return this.endPreview();
    this.body.perform(next.intent);
    this.text.perform(next.intent);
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
    this.responder.respond(text).then(
      (response) => this.replies.push({ id, response, readyAt: startedAt + MIN_THINK_MS }),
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
      if (action && ALLOWED_ACTIONS.has(action.type)) this.dispatch({ type: action.type });
    }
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
