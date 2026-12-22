import type { AutonomyReport, HumorFrequency, InputEvent, RuntimeSnapshot, Scenario, SimulationReport, TimedEvent, TraceEntry } from '../core';

/**
 * What the Laboratory needs from the running world. The composition root
 * implements this for a concrete character; the lab never imports one.
 */
export type TuningValues = Record<string, number | boolean>;

export interface LabControl {
  key: string;
  label: string;
  min: number;
  max: number;
  step: number;
  hint: string;
}

export interface LabPreset {
  name: string;
  approved: boolean;
  savedAt: string;
  tuning: TuningValues;
  notes?: string;
}

export interface LabAudioStatus {
  source: 'microphone' | 'synthetic' | null;
  /** What the source is for. */
  purpose?: 'music' | 'tuner';
  label: string;
  mock: boolean;
  features: { level: number; bass: number; mid: number; high: number; onset: number; active: boolean } | null;
  error: string | null;
  microphoneAvailable: boolean;
}

/**
 * Movement settings for the Stage (docs/SPATIAL.md), supplied by the composition root.
 * Changes are saved and applied live in an open Stage window.
 */
export interface LabStageTuning {
  /** The characters that can appear on the Stage, each with its own movement. */
  readonly characters: ReadonlyArray<{ id: string; name: string }>;
  readonly controls: ReadonlyArray<LabControl>;
  get(id: string): Record<string, number>;
  set(id: string, values: Record<string, number>): void;
  /** Back to the character's approved profile. */
  reset(id: string): void;
}

/** One entry in the display gallery. Status is recorded in code by the director, never set here. */
export interface LabDisplay {
  id: string;
  kind: string;
  label: string;
  text: string;
  status: string;
  decided?: string;
  provenance: string;
  reducedMotion: string;
  tags: readonly string[];
}

export interface LabWorld {
  readonly characterName: string;
  readonly seed: number;
  readonly paused: boolean;
  readonly speed: number;
  readonly scenario: { scenario: Scenario; progress: number } | null;
  readonly recording: boolean;
  readonly gags: ReadonlyArray<{ id: string; caption: string }>;
  readonly habits: ReadonlyArray<{ id: string; rare?: boolean; when?: unknown }>;
  readonly scenarios: ReadonlyArray<Scenario>;
  readonly controls: ReadonlyArray<LabControl>;

  snapshot(): RuntimeSnapshot;
  /** Artificial life (M9.3): drives, every habit's standing and the last choice. */
  autonomy(): AutonomyReport;
  /** Fast-forward a headless copy for some hours with the current tuning; the live world is untouched. */
  simulateAutonomy(hours: number): SimulationReport;
  fps(): number;
  dispatch(event: InputEvent): void;
  setHumor(f: HumorFrequency): void;
  readonly quiet: boolean;
  setQuiet(on: boolean): void;

  getTuning(): TuningValues;
  setTuning(t: TuningValues): void;

  reset(seed: number): void;
  setPaused(p: boolean): void;
  stepFrame(): void;
  setSpeed(s: number): void;

  playScenario(s: Scenario): void;
  stopScenario(): void;
  startRecording(): void;
  stopRecording(): TimedEvent[];

  presets: {
    list(): LabPreset[];
    save(name: string, tuning: TuningValues): void;
    remove(name: string): void;
    exportJson(): string;
    importJson(text: string): { imported: number; rejected: number };
  };

  readonly audioStatus: LabAudioStatus;
  startSynthetic(style?: 'groove' | 'heavy' | 'chill' | 'upbeat' | 'bright'): void;
  /** Mock tuner input: plucks the six open strings, each drifting into tune. */
  startSyntheticTuner(): void;
  readonly moodStatus: { mood: string | null; beatsPerSecond: number; tiltDb: number };
  previewRetrieval(found: boolean, opts?: { searchMs?: number; readMs?: number; results?: number }): void;
  /** The display library (docs/DISPLAYS.md): everything the character's body can become. */
  readonly displays: ReadonlyArray<LabDisplay>;
  readonly displayPreviewing: string | null;
  previewDisplay(id: string): string | null;
  stopDisplayPreview(): void;
  previewNextResult(): boolean;
  setMockWeather(condition: string | null): void;
  /** Iris, the swarm's status voice: when it speaks up, and asking it for a report. */
  irisMode: 'off' | 'gaps' | 'all';
  setIrisMode(mode: 'off' | 'gaps' | 'all'): void;
  readAloud: 'off' | 'long' | 'all';
  setReadAloud(mode: 'off' | 'long' | 'all'): void;
  irisReport(what: 'status' | 'search' | 'intro'): void;
  readonly irisVoice: string | null;
  /** Void, the interpretive guest (introduction only until a model is connected). */
  voidIntro(): void;
  readonly voidVoice: string | null;
  readonly dailyWord: boolean;
  setDailyWord(on: boolean): void;
  /** Loaded knowledge source and the last real search (M5). */
  knowledgeStatus(): LabKnowledgeStatus | null;
  submitPrompt(raw: string): string | null;
  setOccasionOverride(occasions: string[] | null): void;
  readonly ambient: { occasions: string[]; daypart: string | null; weather: { condition: string; mock: boolean } | null };
  readonly occasionsToday: string[];
  readonly allOccasions: readonly string[];
  readonly allWeather: readonly string[];
  readonly previewResults: { shown: number; total: number } | null;
  readonly previewing: boolean;
  stopAudio(): void;

  onTrace(l: (e: TraceEntry) => void): () => void;
  onText(l: (text: string, kind: string) => void): () => void;
  onChange(l: () => void): () => void;
}

export interface LabKnowledgeStatus {
  label: string;
  fixture: boolean;
  notes: number;
  skipped: ReadonlyArray<{ path: string; reason: string }>;
  last: { query: string; sufficiency: string; freshness: string; results: string[]; focus: number; staleReasons: string[]; conflicts: string[] } | null;
}

/**
 * Voice Lab (proposal): a character's nonverbal voice, auditioned in isolation.
 * Not connected to runtime behaviour. Wired by the composition root.
 */
export interface LabVoice {
  readonly kinds: readonly string[];
  /** Kinds grouped for display (e.g. intents, words, silly). */
  readonly groups: ReadonlyArray<{ label: string; kinds: readonly string[] }>;
  readonly moodControls: ReadonlyArray<LabControl>;
  readonly signatureControls: ReadonlyArray<LabControl>;
  defaultMood(kind: string): Record<string, number>;
  getSignature(): Record<string, number>;
  setSignature(s: Record<string, number>): void;
  resetSignature(): void;
  saveSignature(): void;
  exportJson(): string;
  compose(kind: string, mood: Record<string, number>, seed: number): import('../communication/sound').Utterance;
  readonly supported: boolean;
  readonly enabled: boolean;
  enable(): Promise<void>;
  disable(): Promise<void>;
  setVolume(v: number): void;
  play(u: import('../communication/sound').Utterance): boolean;
  stop(): void;
  /** Why the character must stay quiet right now (mic on, listening, privacy stop), or null. */
  quietReason(): string | null;
  /** Live voice decisions from the runtime (what was voiced, and why others stayed silent). */
  onRuntime(l: (line: string) => void): () => void;
}
