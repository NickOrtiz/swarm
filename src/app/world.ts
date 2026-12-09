import {
  CharacterRuntime,
  ScenarioPlayer,
  type HumorFrequency,
  type InputEvent,
  type Scenario,
  type TimedEvent,
  type TraceEntry,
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
import type { LabWorld, TuningValues } from '../laboratory/types';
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

  constructor(options: { seed: number; tuning: MoteTuning; storage: KeyValueStore }) {
    this.seed = options.seed;
    this.tuning = options.tuning;
    this.presets = new PresetStore(options.storage);
    this.build(options.seed);
  }

  // ── lifecycle ────────────────────────────────────────────────────────────

  private build(seed: number): void {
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
      this.runtime.onTrace((e) => this.traceL.forEach((f) => f(e))),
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
    if (this.player) {
      this.player.advance(dt);
      if (this.player.done) {
        this.player = null;
        this.changed();
      }
    } else {
      this.runtime.advance(dt);
    }
    this.body.step(dt);
  }

  // ── input ────────────────────────────────────────────────────────────────

  /** Live input from the user (pointer, keyboard, buttons). */
  dispatch(event: InputEvent): void {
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
