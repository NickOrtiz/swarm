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
import type { Utterance } from '../communication/sound';
import { MoteVoiceChannel, type VoiceDecision } from '../characters/mote/voice/channel';
import { DEFAULT_SIGNATURE, sanitizeSignature, type VoiceSignature } from '../characters/mote/voice/voice';
import {
  autonomyFromTuning,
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
import { SyntheticMusicSource, SyntheticStringSource, type SyntheticStyle } from '../perception/synthetic-audio';
import { TunerTracker, type TunerReading } from '../perception/pitch';
import { MoodTracker } from '../perception/music-mood';
import type { OpenListener, OpenSpeech, PhraseListener, SpeechCapture } from '../perception/speech';
import { isTunerCommand, parseWake, stopCommand } from '../perception/wake';
import { answerIsAbout, brandIn, hexRgb, SCHEMES, type BrandScheme } from '../culture/brands';
import { brainPoints, objectOutline, objectPoints } from '../characters/mote/embodiment/objects3d';
import { PROP_MS, propFor } from '../characters/mote/props';
import { displayObject, displaySymbol, moteDisplays, type DisplayEntry } from '../characters/mote/displays';
import { sampleMark, type BrandMark } from '../culture/brand-marks';
import { daypartOf, occasionsOn, OCCASIONS } from '../perception/calendar';
import { isAllowedAction, MAX_PROMPT_CHARS, type AllowedAction, type Responder, type ResponderContext, type Response } from '../cognition/responder';
import type { WeatherReading } from '../perception/weather';
import { Play, type SurfacePointer } from './play';
import { GuestStage, speakable, type GuestPack } from './guest';
import { EYE, introduction, IRIS, IRIS_SPEECH, onlineChirp, searchReport, signOff, systemReport } from '../characters/iris';
import { arrival, BLACK_HOLE, introduction as voidIntroduction, release, VOID, VOID_SPEECH } from '../characters/void';
import { isGap, type ReportMode, type SearchOutcome, type SystemStatus } from '../cognition/status';
import type { SpeechOutput } from '../communication/speech-out';
import { respondTo, ScriptedResponder } from '../cognition/scripted-responder';
import {
  assess,
  draftInboxNote,
  externalAnswer,
  extractiveProvider,
  findDuplicate,
  isoDay,
  loadVault,
  plain,
  sourceRelevant,
  validSource,
  type AnswerProvider,
  type Assessment,
  type Draft,
  type ExternalSource,
  type LoadedVault,
  type ResearchApi,
  type VaultFile,
} from '../knowledge';
import type { InboxStore } from './inbox';
import { noteCapabilities } from './note-capabilities';
import { Familiar } from './familiar';
import { addDeskCapabilities, type DeskHost, type Reminder } from './desk-capabilities';
import type { Capabilities } from '../capabilities';
import { ContextInbox, parseContextEvent, type HeldEvent, type Machine } from '../perception/context-events';
import type { CapabilityCall } from '../cognition/note-talk';
import { CultureCache, chooseExpression, rankNew, watchlist, type TopicalItem } from '../culture';
import { buildArtifact, detectDomains, gatherContext, generateIdeas, PATTERNS, type Domain, type Idea, type IdeaContext } from '../creative';
import { glanceOf, MAX_RETRIEVED, parseRequestResult, simulateAutonomy, socialNearness, verdictOf, type AutonomyReport, type RequestResult, type SimulationReport } from '../core';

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
  /** For character entries: a guest character speaking instead of the host character. */
  speaker?: string;
  via?: 'typed' | 'speech';
  /** For character entries: where the content came from. */
  source?: 'scripted' | 'model' | 'knowledge';
  symbol?: string;
  caption?: string;
  /** Notes the reply is grounded in (only ids a real retrieval returned). */
  citations?: Citation[];
  /** More retrieved results the owner can ask for ("next result"). */
  more?: number;
  /** External sources shown with the reply (validated https links). */
  links?: Array<{ text: string; href: string; license?: string }>;
  /** A topical item shown in this reply (M8). */
  topical?: { itemId: string; status: 'shown' | 'dismissed'; unsolicited: boolean };
  /** Ideas offered in this reply (M7), with their current status. */
  ideas?: IdeaView[];
  /** A provisional Inbox note drafted from research. */
  proposal?: { noteId: string; path: string; title: string; status: ProposalStatus; store: string };
  /** What the owner may want next, as prompts ("undo that"). */
  followUps?: ReadonlyArray<{ label: string; prompt: string }>;
  /** News from another program, not a reply. */
  news?: true;
}

type NoteExtras = Pick<ConversationEntry, 'followUps' | 'news'>;

/** Minimum visible "thinking" before a local, instant reply is shown (pacing only). */
const MIN_THINK_MS = 700;
/** Knowledge: the search spin shows for at least this long (director decision), then the result is "read". */
const SEARCH_SPIN_MS = 2000;
const READ_MS = 1800;
const NOTHING_FOUND_MS = 1500;
const RESEARCH_KEY = 'swarm.research.v1';
const IRIS_MODE_KEY = 'swarm.guest.iris.v1';
const READ_ALOUD_KEY = 'swarm.guest.iris.read.v1';
/** An answer this long (spoken length) counts as long: Iris may read it aloud. */
export const LONG_ANSWER_CHARS = 120;
export type ReadAloudMode = 'off' | 'long' | 'all';
const IRIS_PACK: GuestPack = { definition: IRIS, formation: EYE, speech: IRIS_SPEECH, online: onlineChirp, offline: signOff };
const VOID_PACK: GuestPack = { definition: VOID, formation: BLACK_HOLE, speech: VOID_SPEECH, online: arrival, offline: release };
const AUTOSAVE_KEY = 'swarm.inbox.autosave.v1';
/** Give up on an external lookup after this long (the request then reports failure honestly). */
const RESEARCH_TIMEOUT_MS = 12_000;

const IDEAS_KEY = 'swarm.ideas.v1';
const TOPICAL_KEY = 'swarm.culture.enabled.v1';
const PROACTIVE_KEY = 'swarm.culture.proactive.v1';
const PUBLIC_KEY = 'swarm.public.v1';
const NAME_LISTEN_KEY = 'swarm.listen.name.v1';
const CAPTIONS_KEY = 'swarm.listen.captions.v1';
/** "Brain details on" / "brain detail off": the prototype's detail layer, to compare. */
const BRAIN_DETAIL = /^(?:mote,? )?brain details? (on|off)[.!]*$/i;
/**
 * Asking for the brain (whole prompt, forgiving): "brain", "brain mode", "show brain", "show me
 * your brain", "can you become a brain?", "turn into a brain please"; and the way back: "hide the
 * brain", "stop being a brain", "no more brain". Questions about a brain ("what's in my second
 * brain about…") don't match and are asked as usual.
 */
const BRAIN_ASK = /^(?:(?:hey|ok|okay) )?(?:mote,? )?(?:(?:can|could|would|will) you |please )?(?:(?:show|hide|do|make)(?: me)?(?: (?:your|the|a))? brain(?: mode)?|(?:be|become|turn into|go|switch to)(?: (?:a|the|your))? brain(?: mode)?|brain(?: mode)?(?: (?:on|off))?|(?:stop|enough|no more|end)(?: being)?(?: (?:a|the|your))? brain(?: mode)?)(?:,? please)?[.!?]*$/i;
/** The way back, within a brain ask. */
const BRAIN_OFF = /\b(?:hide|stop|enough|no more|end|off)\b/i;
/** How long a live caption stays up after the last words heard. */
const CAPTION_MS = 4000;
/** A brand's logo starts forming once its colour has spread through the body. */
const MARK_AFTER_S = 1.0;
/** After just the name, how long Mote waits (attentive) for the rest of the request. */
const NAME_WAIT_MS = 8000;
/** Heard its name in words still in progress: turn to the owner, and wait this long for the rest. */
const EARLY_NAME_MS = 5000;
/** Follow-ups (owner opt-in): after answering a spoken question, listen this long without the name. */
const FOLLOW_UP_MS = 6000;
const FOLLOW_UP_KEY = 'swarm.listen.followup.v1';
/** Unsolicited topical suggestions per local day (CULTURE.md starting cap). */
export const SUGGESTION_CAP = 2;
const SUGGEST_IDLE_MS = 60_000;
const SUGGEST_RECHECK_MS = 6 * 3600_000;
const MAX_WATCHED = 5;
type TopicalJobResult = { items: TopicalItem[]; checked: string[]; errors: string[]; fromCache: boolean; noData: boolean };
export type IdeaStatus = 'new' | 'accepted' | 'deferred' | 'dismissed';
export interface IdeaView {
  id: string;
  title: string;
  pitch: string;
  effort: string;
  firstStep: string;
  domains: string[];
  status: IdeaStatus;
}

export type ProposalStatus = 'proposed' | 'saved' | 'duplicate' | 'rejected' | 'removed' | 'failed';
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
  voiceChannel!: MoteVoiceChannel;

  private tuning: MoteTuning;
  /** Nonverbal voice: off until the owner turns it on (each session). */
  private voiceOn = false;
  private voiceSig: VoiceSignature = DEFAULT_SIGNATURE;
  private readonly voiceOut: { play(u: Utterance): boolean; stop(): void } | null;
  private readonly voiceL = new Set<(d: VoiceDecision) => void>();
  private player: ScenarioPlayer | null = null;
  private recordingEvents: TimedEvent[] | null = null;
  private recordStart = 0;
  private stepOnce = false;
  private frameTimes: number[] = [];
  private viewport: { w: number; h: number; fixedUnit?: number } = { w: 1200, h: 800 };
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
  private readonly openMicrophone: ((deviceId?: string, purpose?: 'music' | 'tuner') => Promise<AudioSource>) | null;
  private readonly tuner = new TunerTracker();
  private tunerReading: TunerReading | null = null;
  private readonly openSpeech: OpenSpeech | null;
  private readonly responder: Responder;
  private requestCounter = 0;
  private replies: Array<{ id: string; response: Response; readyAt: number; extras?: NoteExtras }> = [];
  private speech: SpeechCapture | null = null;
  /** A released capture still hearing the last words (privacy stop and sleep abort it too). */
  private speechEnding: SpeechCapture | null = null;
  private pttHeld = false;
  // ── answering to its name (owner opt-in; on-device recognition; visible indicator) ──
  private readonly openListener: OpenListener | null;
  private listener: PhraseListener | null = null;
  private listenerStarting = false;
  /** The name listener's microphone is capturing right now (not mid-restart). */
  private listenerCapturing = false;
  /** Live captions (owner opt-in, for testing): what is being heard, shown briefly, kept nowhere. */
  private captionsOn = false;
  /** Follow-ups without the name (owner opt-in, off by default) and the open window, if any. */
  private followUpOn = false;
  private followUntil: number | null = null;
  /** How the last request came in, so only spoken questions open a follow-up window. */
  private lastVia: 'typed' | 'speech' | null = null;
  /** The request being answered and its words (for a yes-or-no verdict). */
  private asking: { id: string; text: string } | null = null;
  /** A prop to show once the answer is done (an umbrella when rain is coming), and until when one is up. */
  private propNext: { id: string; object: string } | null = null;
  private propUp: { object: string; until: number } | null = null;
  /** Where the newest source card is on the surface (the host measures it), and whether Mote points at it. */
  private sourceAnchor: { x: number; y: number } | null = null;
  private pointingSource = false;
  /** Notes the body has shown filing away (each gets the "filed" sound). */
  private filedSeen = 0;
  private hearing: { text: string; final: boolean; at: number } | null = null;
  /** The owner's setting: listen for the name whenever Mote is awake and not privacy-stopped. */
  private nameListenOn: boolean;
  private nameListenError: string | null = null;
  /** Heard just the name: waiting (runtime ms) for the rest of the request. */
  private nameWaitUntil: number | null = null;
  /** A brand named in the pending request: if the answer is about it, the dots take its colours. */
  private brandAsk: { id: string; brand: BrandScheme } | null = null;
  private readonly brandMarks: ReadonlyMap<string, BrandMark>;
  /** The brand Mote is showing now (for indicators and tests), or null. */
  brandShown: BrandScheme | null = null;
  /** The last request heard after the name, for the readable line (text only, never audio). */
  private lastHeard: { text: string; at: number } | null = null;
  readonly conversation: ConversationEntry[] = [];
  private readonly clock: () => Date;
  vault: LoadedVault | null;
  private inbox: InboxStore | null;
  /** What Mote can do for the owner without a model (docs/ASSISTANT.md). */
  readonly capabilities: Capabilities;
  private readonly desk: ReturnType<typeof addDeskCapabilities>;
  private readonly nests: boolean;
  /** News from other programs, waiting for a good moment. */
  private readonly news = new ContextInbox();
  /** Newer contents of the same notes folder, waiting for the current search to finish. */
  private newerVault: LoadedVault | null = null;
  private research: ResearchApi | null;
  /** External research is off until the owner enables it. */
  researchEnabled: boolean;
  /** Save research drafts to the Inbox without asking (off by default). */
  autoSave: boolean;
  private readonly fetchTopical: ((repo: string, now: Date) => Promise<TopicalItem[]>) | null;
  private readonly culture: CultureCache;
  /** On-demand "what's new" checks (off until enabled). */
  topicalEnabled: boolean;
  /** Occasional unsolicited suggestions (off until enabled; capped). */
  proactive: boolean;
  /** Public recording: only original/licensed expressions; private details hidden by the host. */
  publicMode: boolean;
  private drafts = new Map<string, { draft: Draft; status: ProposalStatus }>();
  private readonly answerer: AnswerProvider;
  /** The knowledge request in flight: search spin, then reading the focused result. */
  private job: {
    id: string;
    query: string;
    phase: 'search' | 'read' | 'shrug' | 'research' | 'read-external';
    at: number;
    assessment: Assessment;
    focus: number;
    /** External lookup outcome: undefined while pending. */
    found?: ExternalSource | null;
    error?: string;
  } | null = null;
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
  /** Full live reading (forecast, sun, UV, air) for answers; never used while a mock weather overrides it. */
  private liveReading: WeatherReading | null = null;
  private occasionOverride: string[] | null = null;
  private entryCounter = 0;
  private readonly conversationL = new Set<() => void>();
  /** Touch gestures, focus timer and catch (Habitat play and utilities). */
  readonly play: Play;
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
    openMicrophone?: (deviceId?: string, purpose?: 'music' | 'tuner') => Promise<AudioSource>;
    /** Host adapter for on-device push-to-talk; absent where unsupported. */
    openSpeech?: OpenSpeech;
    /** Host adapter for listening for the name (continuous, on-device); absent where unsupported. */
    openListener?: OpenListener;
    /** Brand marks (logos) the owner keeps locally; absent = colours only. */
    brandMarks?: ReadonlyMap<string, BrandMark>;
    responder?: Responder;
    /** Lay a nest to sleep and be quiet in (docs/NEST.md). Off on the Stage. Default on. */
    nest?: boolean;
    /** Have the ball lie beside it. Off on the Stage. Default on. */
    toys?: boolean;
    /** Local knowledge source (fixture vault now; read-only real vault in M6). */
    knowledge?: {
      vault: LoadedVault;
      provider?: AnswerProvider;
      inbox?: InboxStore;
      research?: ResearchApi;
      /** Current-context source (M8): releases for one watched repo. */
      topical?: (repo: string, now: Date) => Promise<TopicalItem[]>;
      /** Open a note in the owner's editor; absent where the host can't. */
      openNote?: (path: string) => Promise<boolean>;
    };
    /** Everyday actions (open, reminders, clipboard); absent outside the desktop app. */
    desk?: DeskHost;
    /** Local clock for seasons and time of day (injectable for tests). */
    clock?: () => Date;
    /** Host sound output for Mote's nonverbal voice; absent = silent (the body still moves). */
    voiceOutput?: { play(u: Utterance): boolean; stop(): void };
    /** Wall clock (epoch ms) for timers; injectable for tests. */
    wallClock?: () => number;
    /** Keep what it remembers about time with the owner (M9.5); absent = it remembers nothing. */
    remember?: (text: string) => void;
    /** A random name for this device in what's remembered, if devices share it. */
    deviceName?: () => string;
    /** Host speech output (on-device voices only) for verbal guest characters; absent = text only. */
    speechOutput?: SpeechOutput;
  }) {
    this.voiceOut = options.voiceOutput ?? null;
    this.voiceSig = sanitizeSignature(parseStored(options.storage.getItem(VOICE_KEY)) ?? DEFAULT_SIGNATURE);
    this.clock = options.clock ?? (() => new Date());
    this.nests = options.nest ?? true;
    this.vault = options.knowledge?.vault ?? null;
    this.inbox = options.knowledge?.inbox ?? null;
    this.research = options.knowledge?.research ?? null;
    this.researchEnabled = options.storage.getItem(RESEARCH_KEY) === 'on';
    this.autoSave = options.storage.getItem(AUTOSAVE_KEY) === 'on';
    this.fetchTopical = options.knowledge?.topical ?? null;
    this.culture = new CultureCache(options.storage);
    this.topicalEnabled = options.storage.getItem(TOPICAL_KEY) === 'on';
    this.proactive = options.storage.getItem(PROACTIVE_KEY) === 'on';
    this.publicMode = options.storage.getItem(PUBLIC_KEY) === 'on';
    if (this.vault && this.inbox) this.vault = this.withInbox(this.vault);
    this.capabilities = noteCapabilities({
      storage: options.storage,
      clock: () => this.clock(),
      vault: () => this.vault,
      inbox: () => this.inbox,
      current: () => {
        const s = this.lastSearch;
        const hit = s?.assessment.results[s.focus];
        return hit ? (this.vault?.index.notes.get(hit.id) ?? null) : null;
      },
      saved: (_id, file) => {
        if (this.vault) this.vault = this.addFiles(this.vault, [file]);
      },
      removed: (_id, file) => {
        const v = this.vault;
        if (v) this.vault = loadVault(v.files.filter((f) => f.path !== file.path), v.label, v.fixture, { lenient: v.lenient });
      },
      open: options.knowledge?.openNote ?? null,
      clipboard: options.desk ? () => options.desk!.clipboard() : null,
    });
    this.desk = addDeskCapabilities(this.capabilities, options.desk ?? null, () => this.clock());
    this.answerer = options.knowledge?.provider ?? extractiveProvider;
    this.seed = options.seed;
    this.tuning = options.tuning;
    this.presets = new PresetStore(options.storage);
    this.storage = options.storage;
    this.dailyWord = options.storage.getItem(DAILY_WORD_KEY) !== 'off';
    this.openMicrophone = options.openMicrophone ?? null;
    this.openSpeech = options.openSpeech ?? null;
    this.openListener = options.openListener ?? null;
    this.brandMarks = options.brandMarks ?? new Map();
    this.nameListenOn = options.storage.getItem(NAME_LISTEN_KEY) === 'on';
    this.captionsOn = options.storage.getItem(CAPTIONS_KEY) === 'on';
    this.followUpOn = options.storage.getItem(FOLLOW_UP_KEY) === 'on';
    this.responder = options.responder ?? new ScriptedResponder();
    const wall = options.wallClock ?? (() => Date.now());
    this.play = new Play({
      dispatch: (e) => this.dispatch(e),
      snapshot: () => this.runtime.snapshot(),
      body: () => this.body,
      present: (r) => this.presentRitual(r),
      note: (text) => this.log({ role: 'character', text, source: 'scripted' }),
      replaying: () => this.player !== null,
      storage: options.storage,
      toys: options.toys ?? true,
      now: wall,
      seed: () => this.seed,
    });
    this.irisMode = (['off', 'gaps', 'all'] as const).find((m) => m === options.storage.getItem(IRIS_MODE_KEY)) ?? 'gaps';
    this.readAloud = (['off', 'long', 'all'] as const).find((m) => m === options.storage.getItem(READ_ALOUD_KEY)) ?? 'long';
    this.guest = new GuestStage(
      {
        dispatch: (e) => this.dispatch(e),
        snapshot: () => this.runtime.snapshot(),
        body: () => this.body,
        say: (text, speaker) => this.log({ role: 'character', speaker, text, source: 'scripted' }),
        voiceAllowed: () => this.voiceOn && this.voiceQuietReason() === null,
        playSound: (u) => void this.voiceOut?.play(u),
        speech: options.speechOutput ?? null,
        replaying: () => this.player !== null,
        // A brand moment (colours, a mark) plays out before Iris reports on the search.
        holding: () => this.brandShown !== null,
      },
      IRIS_PACK,
    );
    this.speechOut = options.speechOutput ?? null;
    this.familiar = options.remember
      ? new Familiar({
          now: () => this.clock(),
          newName: options.deviceName ?? (() => 'here'),
          save: options.remember,
          free: () => !this.player && !this.preview && !this.quiet && ['idle', 'curious'].includes(this.runtime.snapshot().state),
          greet: () => this.presentRitual({ tone: 'greeting', caption: 'HI!', message: 'Good to see you!', source: 'scripted' }),
          habits: () => this.runtime.habitsAgo(),
        })
      : null;
    this.build(options.seed);
  }

  // ── familiarity (M9.5): counts and dates only ────────────────────────────

  private readonly familiar: Familiar | null;

  /** What was kept from before, read by the host. Until then nothing is remembered. */
  recall(saved: string | null): void {
    this.familiar?.recall(saved);
    this.applyFamiliarity();
  }

  /** The owner called it out or put it away. `greet`: a small greeting fits, if it has been a while. */
  here(greet: boolean): void {
    this.familiar?.here(greet);
  }

  /** Save what it remembers now. */
  keepFamiliarity(): void {
    this.familiar?.keep();
  }

  /** What it remembers, for the owner's other devices; null: nothing to share (yet). */
  sharedFamiliarity(): string | null {
    return this.familiar?.shared() ?? null;
  }

  /** What it remembers on another device, unchecked. False: unreadable. */
  joinFamiliarity(text: string): boolean {
    if (!this.familiar?.join(text)) return false;
    this.applyFamiliarity();
    return true;
  }

  forgetFamiliarity(): void {
    this.familiar?.forget();
    this.applyFamiliarity();
  }

  private applyFamiliarity(): void {
    const f = this.familiar?.state;
    if (!f) return;
    const now = this.clock().getTime();
    this.runtime.recallHabits(Object.fromEntries(Object.entries(f.habits).map(([id, at]) => [id, Math.max(0, now - at)])));
    this.runtime.setFavourite(f.favourite);
  }

  // ── guest characters (Iris: the swarm's verbal status voice) ─────────────

  readonly guest: GuestStage;
  private readonly speechOut: SpeechOutput | null;
  /** When Iris speaks up after a search: off, only when the notes came up short, or every search. */
  irisMode: ReportMode;
  private lastOutcome: SearchOutcome | null = null;
  /** Whether Iris reads Mote's answers aloud (the interpreter): off, long answers, or every answer. */
  readAloud: ReadAloudMode;

  setReadAloud(mode: ReadAloudMode): void {
    this.readAloud = mode;
    this.storage.setItem(READ_ALOUD_KEY, mode);
    this.changed();
  }

  /**
   * The interpreter: Mote found the answer and showed it; Iris reads it aloud. Only with the voice
   * on and an on-device voice to speak with (otherwise the text on screen is the whole story), only
   * for answers (not greetings, rituals or errors), and never logged twice.
   */
  private relay(result: RequestResult): void {
    if (this.readAloud === 'off' || !this.voiceOn || !this.speechOut || this.irisVoice === null) return;
    if (result.tone !== 'answer' || result.flourish) return;
    const text = speakable(result.message);
    if (!text || (this.readAloud === 'long' && text.length < LONG_ANSWER_CHARS)) return;
    this.guest.report(text, IRIS_PACK, { log: false });
  }

  setIrisMode(mode: ReportMode): void {
    this.irisMode = mode;
    this.storage.setItem(IRIS_MODE_KEY, mode);
    this.changed();
  }

  /** The on-device voice Iris would use (null = none available, text only). */
  get irisVoice(): string | null {
    return this.speechOut?.voiceFor(IRIS_SPEECH) ?? null;
  }

  /** The on-device voice Void would use (null = none available, text only). */
  get voidVoice(): string | null {
    return this.speechOut?.voiceFor(VOID_SPEECH) ?? null;
  }

  /** Void takes the front. Without an AI model, all it can honestly do is introduce itself. */
  voidIntro(): void {
    this.guest.report(voidIntroduction(), VOID_PACK);
  }

  /** What's on and off right now, as facts for a status check. */
  systemStatus(): SystemStatus {
    const v = this.vault;
    const t = this.play.timer.current;
    return {
      notes: v ? { label: v.label, count: v.index.size, fixture: v.fixture } : null,
      research: this.canResearch,
      weather: this.liveWeather ? 'live' : this.weather ? 'mock' : 'off',
      microphone: this.audio?.source.kind === 'microphone' ? (this.audio.source.purpose === 'tuner' ? 'tuner' : 'music') : 'off',
      model: 'none',
      voice: this.voiceOn,
      timer: t ? `${t.kind === 'focus' ? 'focus session' : t.label === 'break' ? 'break' : 'timer'}, ${Math.ceil(this.play.timer.remainingMs() / 60_000)} min left` : null,
      lastSearch: this.lastOutcome,
    };
  }

  /** Iris takes the front: a status check, the last search, or an introduction. */
  irisReport(what: 'status' | 'search' | 'intro'): void {
    const text =
      what === 'status'
        ? systemReport(this.systemStatus())
        : what === 'search'
          ? this.lastOutcome
            ? searchReport(this.lastOutcome)
            : 'No searches yet this session. Ask me something about your notes, and I will report what the search finds.'
          : introduction();
    this.guest.report(text);
  }

  private noteOutcome(o: SearchOutcome): void {
    this.lastOutcome = o;
    if (this.irisMode === 'all' || (this.irisMode === 'gaps' && isGap(o))) this.guest.report(searchReport(o));
  }

  private outcomeOf(a: Assessment, focus: number, research: SearchOutcome['research'], source?: SearchOutcome['source']): SearchOutcome {
    const v = this.vault;
    return {
      query: a.query,
      notes: v ? { label: v.label, count: v.index.size, fixture: v.fixture } : null,
      matches: a.results.map((h) => v?.index.notes.get(h.id)?.title).filter((t): t is string => !!t),
      sufficiency: a.sufficiency,
      freshness: a.freshness,
      staleReasons: a.staleReasons,
      research,
      ...(source ? { source } : {}),
      more: Math.max(0, a.results.length - 1 - focus),
    };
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
    this.guest?.reset();
    this.runtime = new CharacterRuntime({ character: MOTE, seed, timeScale: this.tuning.timing, guests: [IRIS, VOID], autonomy: autonomyFromTuning(this.tuning) });
    this.applyFamiliarity();
    this.body = new MoteBody(seed, this.tuning);
    // Searching its own notes, Mote becomes a turning brain and the finders hop through it.
    this.body.setSearchForm(brainPoints(this.body.particles.length));
    this.brandShown = null;
    this.brandAsk = null;
    this.body.setViewport(this.viewport.w, this.viewport.h, this.viewport.fixedUnit);
    this.text = new TextEmbodiment(MOTE.displayName);
    this.text.wording = (intent) => {
      if (!this.nests) return null;
      if (intent.kind === 'rest' && intent.variant === 'sleep') return `${MOTE.displayName} settles into its nest and sleeps.`;
      return intent.kind === 'idle' && this.runtime?.snapshot().quiet ? `${MOTE.displayName} is resting quietly in its nest.` : null;
    };
    this.text.onLine((l) => this.textL.forEach((f) => f(l.text, l.kind)));
    const runtime = this.runtime;
    this.voiceChannel = new MoteVoiceChannel({
      seed,
      name: MOTE.displayName,
      now: () => runtime.snapshot().now,
      signature: () => this.voiceSig,
      quiet: () => this.voiceQuietReason(),
      enabled: () => this.voiceOn,
      humor: () => runtime.snapshot().humor,
      emit: (u) => {
        this.body.vocalize(u);
        this.voiceOut?.play(u);
      },
      silence: () => this.silenceVoice(),
    });
    this.detach = [
      this.runtime.attach(this.body),
      this.runtime.attach(this.text),
      this.runtime.attach(this.voiceChannel),
      this.voiceChannel.onDecision((d) => this.voiceL.forEach((f) => f(d))),
      this.runtime.onTrace((e) => {
        // Privacy stop and sleep end capture immediately, inside the same dispatch.
        if (e.type === 'transition' && e.to === 'stopped') this.silenceVoice();
        if (e.type === 'transition' && (e.to === 'stopped' || e.to === 'dormant')) {
          this.stopAudio(e.to === 'stopped' ? 'privacy stop' : 'sleep');
          this.abortSpeech();
          this.stopListener();
          this.replies = [];
          this.play?.reset(e.to === 'stopped' ? 'privacy stop' : 'sleep');
          this.guest?.reset();
          this.stopDisplayPreview();
          this.showObject(null);
          this.propNext = null;
          this.propUp = null;
        }
        // Answered a spoken question: with follow-ups on, listen a few seconds without the name.
        if (e.type === 'transition' && e.from === 'presenting' && e.to !== 'presenting' && e.to !== 'stopped' && e.to !== 'dormant') {
          this.followUntil = this.followUpOn && this.lastVia === 'speech' && this.listener ? this.runtime.snapshot().now + FOLLOW_UP_MS : null;
        }
        // Done presenting (or interrupted): stop pointing at the source card.
        if (e.type === 'transition' && e.from === 'presenting' && e.to !== 'presenting' && this.pointingSource) {
          this.pointingSource = false;
          this.body.pointAt(null);
        }
        // Done presenting: show the answer's prop for a moment (not when stopped, asleep or replaced).
        if (e.type === 'transition' && e.from === 'presenting' && e.to !== 'presenting') {
          const prop = this.propNext;
          this.propNext = null;
          if (prop && e.to !== 'stopped' && e.to !== 'dormant' && e.to !== 'thinking' && !this.shownObject && !this.displayPreviewing && this.showObject(prop.object)) {
            this.propUp = { object: prop.object, until: this.runtime.snapshot().now + PROP_MS };
          }
        }
        // Done presenting (or interrupted): the brand colours fade back to Mote's own.
        if (e.type === 'transition' && e.from === 'presenting' && e.to !== 'presenting' && this.brandShown) this.showBrand(null);
        // Awake again (woken, resumed from privacy stop): listen for the name again if the owner said so.
        if (e.type === 'transition' && e.to !== 'stopped' && e.to !== 'dormant') this.ensureListener();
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

  /** `fixedUnit`: keep Mote's size on a canvas much taller than usual (see `MoteBody.setViewport`). */
  setViewport(w: number, h: number, fixedUnit?: number): void {
    this.viewport = { w, h, fixedUnit };
    this.body.setViewport(w, h, fixedUnit);
  }

  tick(realDtMs: number): void {
    this.frameTimes.push(realDtMs);
    if (this.frameTimes.length > 30) this.frameTimes.shift();
    if (this.paused && !this.stepOnce) return;
    const dt = this.stepOnce ? 16 : realDtMs * this.speed;
    this.stepOnce = false;
    this.processAudio(realDtMs);
    if (this.nameWaitUntil !== null && this.runtime.snapshot().now > this.nameWaitUntil) {
      // Called by name, then nothing: stop waiting and settle back.
      this.nameWaitUntil = null;
      if (this.runtime.snapshot().state === 'attentive' && !this.pttHeld) this.dispatch({ type: 'attention.release' });
    }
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
    this.advanceDisplayPreview();
    this.applyNewerVault();
    this.flushNews();
    this.flushReplies();
    this.advanceKnowledge();
    this.advanceCreative();
    this.advanceTopical();
    this.maybeSuggest();
    this.maybeDailyWord(dt);
    this.familiar?.update();
    if (!this.player) this.play.tick(dt);
    if (!this.player) this.guest.tick();
    this.contextCheckInMs -= realDtMs;
    if (this.contextCheckInMs <= 0) {
      this.contextCheckInMs = 5000;
      this.syncContext();
    }
    // The prop goes after a moment, or as soon as a new question comes (unless something else took its place).
    if (this.propUp && (this.runtime.snapshot().now >= this.propUp.until || this.runtime.snapshot().state === 'thinking')) {
      if (this.shownObject === this.propUp.object) this.showObject(null);
      this.propUp = null;
    }
    const { state, quiet } = this.runtime.snapshot();
    this.body.setNest(this.nests && (state === 'dormant' || (quiet && (state === 'idle' || state === 'waking'))));
    this.body.step(dt);
    if (this.body.filedCount !== this.filedSeen) {
      this.filedSeen = this.body.filedCount;
      this.voiceChannel.filed();
    }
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
    const response = respondTo('word of the day', this.responderContext(now));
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

  /** Live weather from an approved source (opt-in). `null` clears it. A bare condition is accepted for tests. */
  setLiveWeather(reading: WeatherReading | WeatherCondition | null): void {
    const r = typeof reading === 'string' ? null : reading;
    const condition = typeof reading === 'string' ? reading : reading?.condition;
    this.liveReading = r;
    this.liveWeather = condition ? { condition, mock: false } : null;
    this.syncContext();
    this.changed();
  }

  /** Dev/smoke observation of the live reading (read-only). */
  get liveReadingForSmoke(): WeatherReading | null {
    return this.liveReading;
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
    if (this.familiar && this.runtime.snapshot().state !== 'stopped') {
      this.familiar.event(event);
      this.runtime.setFavourite(this.familiar.state?.favourite ?? null);
    }
    if (event.type === 'request.result' && this.brandAsk?.id === event.requestId) {
      const { brand } = this.brandAsk;
      this.brandAsk = null;
      const r = event.result;
      // Only once the answer is actually about the brand (and Mote is presenting it).
      if (r.tone !== 'error' && this.runtime.snapshot().state === 'presenting' && answerIsAbout(brand, `${r.caption ?? ''} ${r.message}`)) this.showBrand(brand);
    }
    if (event.type === 'privacy.resume') {
      // Context updates are ignored while stopped; bring the runtime up to date.
      this.contextSent = '';
      this.syncContext();
    }
    this.changed();
  }

  // ── voice (opt-in nonverbal sounds; the body moves with them) ───────────

  get voiceEnabled(): boolean {
    return this.voiceOn;
  }

  setVoiceEnabled(on: boolean): void {
    this.voiceOn = on;
    if (!on) this.silenceVoice();
    this.changed();
  }

  /** Why Mote must be silent now, or null. Never while the mic is open: it must not hear itself. */
  voiceQuietReason(): string | null {
    const s = this.runtime.snapshot().state;
    if (s === 'stopped') return 'privacy stop is on';
    if (this.runtime.snapshot().quiet) return 'quiet mode is on';
    if (this.audio?.source.kind === 'microphone') return 'the microphone is on, so Mote stays quiet and never hears itself';
    if (s === 'listening') return 'Mote is listening';
    return null;
  }

  get voiceSignature(): VoiceSignature {
    return { ...this.voiceSig };
  }

  setVoiceSignature(sig: unknown, save = false): void {
    this.voiceSig = sanitizeSignature(sig);
    if (save) this.storage.setItem(VOICE_KEY, JSON.stringify(this.voiceSig));
  }

  /** Lab audition: the body moves with a sound composed outside the runtime. */
  vocalize(u: Utterance | null): void {
    this.body.vocalize(u);
  }

  onVoice(l: (d: VoiceDecision) => void): () => void {
    this.voiceL.add(l);
    return () => this.voiceL.delete(l);
  }

  private silenceVoice(): void {
    this.voiceOut?.stop();
    this.speechOut?.stop();
    this.body?.vocalize(null);
  }

  // ── audio (opt-in, local analysis only) ─────────────────────────────────

  get audioStatus(): LabAudioStatus {
    const s = this.audio?.source;
    return {
      source: s ? s.kind : this.scenarioAudio ? 'synthetic' : null,
      purpose: s?.purpose ?? 'music',
      label: s?.label ?? (this.scenarioAudio ? 'Synthetic band (mock, scenario)' : ''),
      mock: s ? s.mock : Boolean(this.scenarioAudio),
      features: this.features,
      error: this.audioError,
      microphoneAvailable: this.openMicrophone !== null,
    };
  }

  /** Owner-initiated only: opens the microphone for the tuner. */
  startTuner(deviceId?: string): Promise<void> {
    return this.startMicrophone(deviceId, 'tuner');
  }

  /** Mock tuner input (Laboratory, tests and demos without a guitar). */
  startSyntheticTuner(): void {
    this.audioError = null;
    if (this.player || this.runtime.snapshot().state === 'stopped') return;
    if (this.play.gameRunning) this.play.stopGame();
    this.useAudio(new SyntheticStringSource());
  }

  /** What the tuner hears right now (null when the tuner is off). */
  get tunerStatus(): TunerReading | null {
    return this.audio?.source.purpose === 'tuner' ? this.tunerReading : null;
  }

  /** Owner-initiated only: opens the microphone and turns on music mode (or the tuner). */
  async startMicrophone(deviceId?: string, purpose: 'music' | 'tuner' = 'music'): Promise<void> {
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
      const source = await this.openMicrophone(deviceId, purpose);
      // The owner may have pressed privacy stop while the permission prompt was open.
      if (this.runtime.snapshot().state === 'stopped' || this.player) {
        source.stop();
        return this.changed();
      }
      if (purpose === 'tuner' && this.play.gameRunning) this.play.stopGame();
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
    this.tuner.reset();
    this.tunerReading = null;
    if (this.runtime.snapshot().state === 'dormant') this.dispatch({ type: 'command.wake' });
    this.dispatch({ type: 'audio.mode', mode: source.purpose === 'tuner' ? 'tuner' : 'music' });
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
    this.body?.setTuner(null);
    this.tuner.reset();
    this.tunerReading = null;
    const state = this.runtime?.snapshot().state;
    // On privacy stop / sleep the runtime already cleared music mode.
    if (state && state !== 'stopped' && state !== 'dormant' && (this.runtime.snapshot().musicMode || this.runtime.snapshot().tunerMode)) {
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
    if (active.source.purpose === 'tuner') {
      // Tuner: the note, not the groove. No dancing features, no mood.
      const r = this.tuner.push(frame.pitch ?? null, dtMs);
      this.tunerReading = r;
      this.body.setTuner(r.active && r.note ? { label: r.note.name, cents: r.note.cents, inTune: r.inTune } : null);
      return;
    }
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
  /** Requests about where to be ("go to the laptop"), answered by the host; null for anything else. */
  private travelAsk: ((text: string) => { text: string; no: boolean } | null) | null = null;
  setTravelRequests(answer: ((text: string) => { text: string; no: boolean } | null) | null): void {
    this.travelAsk = answer;
  }

  submitPrompt(raw: string, via: 'typed' | 'speech' = 'typed'): string | null {
    const text = raw.replace(/\s+/g, ' ').trim();
    if (!text) return 'Type something first.';
    if (text.length > MAX_PROMPT_CHARS) return `Keep it under ${MAX_PROMPT_CHARS} characters.`;
    if (this.player) return 'Stop the scenario first.';
    if (this.runtime.snapshot().state === 'stopped') return 'Paused for privacy. Resume first.';
    const travel = this.travelAsk?.(text);
    if (travel) {
      this.log({ role: 'owner', text, via });
      if (travel.no) this.decline(travel.text);
      else this.log({ role: 'character', text: travel.text, source: 'scripted' });
      return null;
    }
    // Prototype (director preview): the turning brain, on request only. Handled here, no AI.
    const detail = BRAIN_DETAIL.exec(text);
    if (detail) {
      this.setBrainDetail(detail[1]!.toLowerCase() === 'on');
      return null;
    }
    const brain = BRAIN_ASK.exec(text);
    if (brain) {
      this.showBrain(!BRAIN_OFF.test(brain[0]));
      return null;
    }
    const id = `req-${++this.requestCounter}`;
    this.lastVia = via;
    this.asking = { id, text };
    const brand = brandIn(text);
    this.brandAsk = brand ? { id, brand } : null;
    this.log({ role: 'owner', text, via });
    this.dispatch({ type: 'request.start', requestId: id, via });
    if (this.runtime.snapshot().pendingRequest !== id) return 'Busy with something important (warning). Dismiss it first.';
    const startedAt = this.runtime.snapshot().now;
    this.responder.respond(text, this.responderContext()).then(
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

  /** What a responder may know: local time, ambient context and (live only) the weather details. */
  private responderContext(now = this.clock()): ResponderContext {
    const t = this.play.timer.current;
    return {
      now,
      ...this.runtime.snapshot().context,
      forecast: this.weather ? null : this.liveReading,
      timer: t ? { kind: t.kind, label: t.label, remainingMs: this.play.timer.remainingMs() } : null,
      playing: this.play.gameRunning,
    };
  }

  /** Allowlisted actions from a reply: runtime commands, or play and timers handled here. */
  private runAction(action: AllowedAction): void {
    switch (action.type) {
      case 'timer.start': {
        const err = this.play.startTimer(action.kind, action.ms, action.label ?? null);
        if (err) this.log({ role: 'character', text: err, source: 'scripted' });
        return;
      }
      case 'timer.stop':
        this.play.stopTimer();
        return;
      case 'play.catch': {
        const err = this.play.startGame();
        if (err) this.log({ role: 'character', text: err, source: 'scripted' });
        return;
      }
      case 'play.stop':
        this.play.stopGame();
        return;
      case 'play.ball':
        this.play.setBallOut(action.out);
        return;
      case 'play.touch':
        this.play.scriptedTouch(action.touch);
        return;
      case 'guest.report':
        if (action.guest === 'void') this.voidIntro();
        else this.irisReport(action.what);
        return;
      case 'guest.mode':
        this.setIrisMode(action.mode);
        return;
      default:
        this.dispatch(action);
    }
  }

  /** A short local announcement (timer done) presented like a ritual: thinking briefly, then the result. */
  private presentRitual(result: RequestResult, extras: NoteExtras = {}): void {
    const id = `ritual-${++this.ritualCounter}`;
    this.dispatch({ type: 'request.start', requestId: id, via: 'ritual' });
    if (this.runtime.snapshot().pendingRequest !== id) {
      this.log({ role: 'character', text: result.message, source: result.source, ...extras });
      return;
    }
    this.replies.push({ id, response: { result }, readyAt: this.runtime.snapshot().now + 300, extras });
  }

  /** Reminders the owner set are due: show them like a finished timer. Returns the readable line.
   *  `from`: the other device they were set on. */
  remind(due: Reminder[], from?: string): Pick<ConversationEntry, 'text' | 'followUps'> {
    const out = this.desk.due(due, from);
    this.presentRitual({ tone: 'answer', caption: 'REMINDER', message: out.message, source: 'scripted' }, out.followUps ? { followUps: out.followUps } : {});
    return { text: out.message, followUps: out.followUps };
  }

  /** A plain "no", hummed with a shake of the head, and why (it can't go to that device, for one). */
  decline(message: string): void {
    this.presentRitual({ tone: 'answer', verdict: 'no', message, source: 'scripted' });
  }

  /**
   * Something happened in another program (unchecked data from the host). At most, Mote shows a sign.
   * `machine` and `age`: which device it was on, and how long ago, when devices share their news.
   */
  contextEvent(raw: unknown, machine?: Machine, age = 0): void {
    const e = parseContextEvent(raw);
    if (e && this.runtime.snapshot().state !== 'stopped') this.news.add(e, this.clock().getTime(), age, machine);
  }

  /** News still held here, handed back: Mote is leaving, and it should be told where Mote is. */
  takeNews(): Array<HeldEvent & { machine?: Machine }> {
    const held = this.news.fresh(this.clock().getTime());
    this.news.clearHeld();
    return held;
  }

  /** Show held news when Mote is free; quiet mode, a focus session, a game or an answer on show each hold it. */
  private flushNews(): void {
    const state = this.runtime.snapshot().state;
    if (state === 'stopped') return this.news.clear();
    if (this.quiet || this.player || this.preview || !['idle', 'curious', 'playing', 'music', 'dormant'].includes(state)) return;
    const n = this.news.take(this.clock().getTime());
    if (n) this.presentRitual({ tone: 'answer', caption: n.caption, ...(n.detail ? { detail: n.detail } : {}), symbol: n.symbol, message: n.message, source: 'scripted' }, { news: true });
  }

  /** Raw pointer input from the host (gestures, catch, and ambient movement). */
  pointer(p: SurfacePointer): void {
    this.play.pointer(p);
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
    for (const { id, response, extras } of due) {
      if (this.runtime.snapshot().pendingRequest !== id) continue; // superseded, cancelled or abandoned
      if (response.capability) {
        void this.runCapability(id, response.capability);
        continue;
      }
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
      result = this.shaped(id, result);
      this.dispatch({ type: 'request.result', requestId: id, result });
      this.relay(result);
      this.log({
        role: 'character',
        text: result.message,
        source: result.source,
        ...(result.symbol ? { symbol: result.symbol } : {}),
        ...(result.caption ? { caption: result.caption } : {}),
        ...extras,
      });
      const action = response.action;
      if (isAllowedAction(action)) this.runAction(action);
    }
  }

  /** Do it, then say what happened: the reply waits for the real outcome. */
  private async runCapability(id: string, call: CapabilityCall): Promise<void> {
    const out = await this.capabilities.run(call.id, call.input);
    this.finishWith(
      id,
      { tone: out.ok ? 'acknowledge' : 'uncertain', symbol: out.ok ? 'check' : 'question', message: out.message.slice(0, 2000), source: 'scripted' },
      0,
      out.followUps ? { followUps: out.followUps } : {},
    );
    if (!['note.capture', 'note.clip'].includes(call.id) || !out.noteId) return;
    this.dispatch({ type: 'knowledge.write.completed', noteId: out.noteId, status: 'saved' });
    this.body.fileAway(this.body.knowledgeDot(out.noteId)); // filed into the brain, as research notes are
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
      this.job = { id, query: last.assessment.query, phase: 'read', at: now + READ_MS, assessment: last.assessment, focus: next };
      return;
    }
    if (k.kind === 'ideas') {
      this.finishIdeaList(id);
      return;
    }
    if (k.kind === 'create') {
      // A real search of the owner's project and knowledge notes for context.
      const domains = detectDomains(k.query);
      const ctx = gatherContext(vault.index, domains, k.query);
      this.ideaRound = k.more ? this.ideaRound + 1 : 0;
      const domainsUsed = k.more && this.lastIdeaDomains ? this.lastIdeaDomains : domains;
      this.lastIdeaDomains = domainsUsed;
      const ideas = generateIdeas(domainsUsed, k.more && this.lastIdeaCtx ? this.lastIdeaCtx : ctx, this.ideaRound);
      if (!k.more) this.lastIdeaCtx = ctx;
      this.dispatch({ type: 'knowledge.search.started', requestId: id });
      this.creative = { id, ideas, domains: domainsUsed, at: now + SEARCH_SPIN_MS, phase: 'search' };
      return;
    }
    if (k.kind === 'topical') {
      this.startTopical(id, false);
      return;
    }
    const assessment = assess(vault.index, k.query, this.clock());
    this.dispatch({ type: 'knowledge.search.started', requestId: id });
    this.job = { id, query: k.query, phase: 'search', at: now + SEARCH_SPIN_MS, assessment, focus: 0 };
  }

  // ── current context (M8): dated, sourced, expiring; on demand first ──────

  private topical: {
    id: string;
    at: number;
    phase: 'research' | 'read';
    unsolicited: boolean;
    result?: { item: TopicalItem | null; checked: string[]; errors: string[]; fromCache: boolean; noData: boolean };
  } | null = null;
  private suggestCheckAt = -Infinity;
  private suggestBusy = false;

  setTopicalEnabled(on: boolean): void {
    this.topicalEnabled = on;
    this.storage.setItem(TOPICAL_KEY, on ? 'on' : 'off');
    this.changed();
  }
  setProactive(on: boolean): void {
    this.proactive = on;
    this.storage.setItem(PROACTIVE_KEY, on ? 'on' : 'off');
    this.changed();
  }
  setPublicMode(on: boolean): void {
    this.publicMode = on;
    this.storage.setItem(PUBLIC_KEY, on ? 'on' : 'off');
    this.changed();
  }
  get topicalAvailable(): boolean {
    return this.fetchTopical !== null;
  }
  /** Repos the current notes watch (from `watch:` frontmatter). */
  get watched(): string[] {
    return this.vault ? [...watchlist(this.vault.index.notes.values()).keys()] : [];
  }

  /** Gather items for watched repos: fresh cache first, then one request per stale repo. */
  private async gatherTopical(): Promise<TopicalJobResult> {
    const now = this.clock();
    const repos = this.watched.slice(0, MAX_WATCHED);
    const items: TopicalItem[] = [];
    const errors: string[] = [];
    let fromCache = true;
    for (const repo of repos) {
      const cached = this.culture.get(repo, now);
      if (cached?.fresh) {
        items.push(...cached.items);
        continue;
      }
      try {
        const got = await this.fetchTopical!(repo, now);
        this.culture.put(repo, got, now);
        items.push(...got);
        fromCache = false;
      } catch (e) {
        errors.push(`${repo}: ${(e as Error).message}`);
        if (cached) items.push(...cached.items); // stale, labeled below
      }
    }
    return { items, checked: repos, errors, fromCache, noData: items.length === 0 && errors.length === repos.length };
  }

  private startTopical(id: string, unsolicited: boolean, prefetched?: TopicalJobResult): void {
    const now = this.runtime.snapshot().now;
    if (!this.topicalEnabled || !this.fetchTopical) {
      this.finishWith(id, { tone: 'uncertain', symbol: 'question', source: 'knowledge', message: "Checking what's new is off. Turn on “Check what's new” in the notes panel (GitHub releases for repos your notes watch)." });
      return;
    }
    if (!this.watched.length) {
      this.finishWith(id, { tone: 'uncertain', symbol: 'question', source: 'knowledge', message: 'None of your notes watch anything yet. Add `watch: [owner/repo]` to a project note and ask again.' });
      return;
    }
    this.dispatch({ type: 'research.started', requestId: id, reason: 'topical' });
    const job: NonNullable<typeof this.topical> = { id, at: now + SEARCH_SPIN_MS, phase: 'research', unsolicited };
    this.topical = job;
    const pick = (r: TopicalJobResult) => {
      const nowD = this.clock();
      const fresh = rankNew(r.items, nowD, this.culture).filter((i) => !unsolicited || (!this.culture.isShown(i.id) && !this.culture.coolingDown(i.repo, nowD)));
      job.result = { item: fresh[0] ?? null, checked: r.checked, errors: r.errors, fromCache: r.fromCache, noData: r.noData };
    };
    if (prefetched) pick(prefetched);
    else
      this.gatherTopical().then(pick, (e: unknown) => {
        job.result = { item: null, checked: this.watched, errors: [e instanceof Error ? e.message : 'failed'], fromCache: false, noData: true };
      });
  }

  private advanceTopical(): void {
    const job = this.topical;
    if (!job) return;
    const s = this.runtime.snapshot();
    if (s.pendingRequest !== job.id) {
      this.topical = null;
      return;
    }
    if (s.now < job.at || !job.result) return;
    const r = job.result;
    if (job.phase === 'research') {
      const note = r.item ? (watchlist(this.vault!.index.notes.values()).get(r.item.repo) ?? [])[0] : undefined;
      if (r.item) {
        this.dispatch({ type: 'research.source.found', requestId: job.id, sourceId: r.item.id });
        if (note) this.dispatch({ type: 'research.source.found', requestId: job.id, sourceId: note.id });
      }
      this.dispatch({ type: 'research.completed', requestId: job.id, status: r.item ? 'found' : r.noData ? 'failed' : 'nothing' });
      // discover focuses the last found id; re-focus the release itself.
      if (r.item) this.dispatch({ type: 'knowledge.focus', requestId: job.id, documentId: r.item.id, alternates: 0 });
      job.phase = 'read';
      job.at = s.now + (r.item ? READ_MS : NOTHING_FOUND_MS);
      return;
    }
    this.topical = null;
    const now = this.clock();
    const stale = r.errors.length ? ` (Couldn't refresh ${r.errors.join('; ')}; anything shown for those may be out of date.)` : '';
    if (!r.item) {
      const names = r.checked.map((x) => x.split('/')[1]).join(', ');
      const message = r.noData
        ? `Couldn't check what's new: ${r.errors.join('; ')}. I won't guess.`
        : `Nothing new in the last 30 days for ${names} (${r.fromCache ? 'from a recent check' : 'checked just now'}).${stale}`;
      this.finishWith(job.id, { tone: 'uncertain', symbol: 'question', source: 'knowledge', message });
      return;
    }
    const item = r.item;
    const note = (watchlist(this.vault!.index.notes.values()).get(item.repo) ?? [])[0]!;
    this.culture.markShown(item, now, job.unsolicited);
    const domains = detectDomains(`${note.title} ${note.tags.join(' ')}`);
    const idea = generateIdeas(domains, gatherContext(this.vault!.index, domains, note.title))[0];
    if (idea) this.rememberIdea(idea, 'new');
    const days = Math.max(0, Math.round((now.getTime() - Date.parse(item.publishedAt)) / 86_400_000));
    const when = days === 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`;
    const expr = chooseExpression('new-release', { publicMode: this.publicMode, allowMedia: false });
    const message =
      `${job.unsolicited ? 'Something new you might care about: ' : 'New: '}${item.title}, released ${item.publishedAt.slice(0, 10)} (${when}; official GitHub release, ${r.fromCache ? 'checked recently' : 'checked just now'}).` +
      `${item.summary ? ` Notes: ${item.summary}` : ''} It's relevant to “${note.title}”, which watches ${item.repo}.` +
      `${idea ? ` Experiment: ${idea.title} — ${idea.firstStep}` : ''}${stale}`;
    this.finishWith(
      job.id,
      { tone: 'answer', source: 'knowledge', message: message.slice(0, 2000), ...(expr.kind === 'formation' && expr.caption ? { caption: expr.caption } : { symbol: 'star' }), citations: [item.id, note.id] },
      0,
      { links: [{ text: `${item.repo} — ${item.title.replace(/^\S+\s/, '')}`, href: item.sourceUrl }], topical: { itemId: item.id, status: 'shown', unsolicited: job.unsolicited }, ...(idea ? { ideas: [this.ideaView(idea)] } : {}) },
    );
    this.topicalItems.set(item.id, item);
  }

  private topicalItems = new Map<string, TopicalItem>();

  /** "Not interested": never show this item again; the repo cools down for two weeks. */
  dismissTopic(itemId: string): void {
    const item = this.topicalItems.get(itemId);
    if (!item) return;
    this.culture.dismiss(item, this.clock());
    for (const e of this.conversation) if (e.topical?.itemId === itemId) e.topical = { ...e.topical, status: 'dismissed' };
    this.conversationL.forEach((f) => f());
  }

  /**
   * Opt-in suggestions: at most SUGGESTION_CAP a day, only after a calm idle
   * stretch, never during music, listening, warnings, privacy stop or sleep.
   * The check is quiet (no animation); Mote only speaks up if there's
   * something new, relevant, unshown and not cooling down.
   */
  private maybeSuggest(): void {
    if (!this.proactive || !this.topicalEnabled || !this.fetchTopical || !this.vault || this.suggestBusy) return;
    const s = this.runtime.snapshot();
    // Calm = idle and no owner activity for a while (Mote's own fidgets don't count).
    if (s.state !== 'idle' || s.now - s.lastActivityAt < SUGGEST_IDLE_MS || this.player || this.preview || this.job || this.creative || this.topical) return;
    if (s.now - this.suggestCheckAt < SUGGEST_RECHECK_MS) return;
    const now = this.clock();
    if (this.culture.unsolicitedToday(now) >= SUGGESTION_CAP || !this.watched.length) return;
    this.suggestCheckAt = s.now;
    this.suggestBusy = true;
    void this.gatherTopical()
      .then((r) => {
        const nowD = this.clock();
        const fresh = rankNew(r.items, nowD, this.culture).filter((i) => !this.culture.isShown(i.id) && !this.culture.coolingDown(i.repo, nowD));
        const snap = this.runtime.snapshot();
        if (!fresh.length || snap.state !== 'idle') return; // nothing worth an interruption
        const id = `suggest-${++this.ritualCounter}`;
        this.dispatch({ type: 'request.start', requestId: id, via: 'suggestion' });
        if (this.runtime.snapshot().pendingRequest !== id) return;
        this.startTopical(id, true, { ...r, items: fresh });
      })
      .catch(() => undefined)
      .finally(() => {
        this.suggestBusy = false;
      });
  }

  // ── creative partner (M7): template ideas from the owner's notes ─────────

  private creative: { id: string; ideas: Idea[]; domains: Domain[]; at: number; phase: 'search' | 'read' } | null = null;
  private ideaRound = 0;
  private lastIdeaDomains: Domain[] | null = null;
  private lastIdeaCtx: IdeaContext | null = null;

  private advanceCreative(): void {
    const c = this.creative;
    if (!c) return;
    const s = this.runtime.snapshot();
    if (s.pendingRequest !== c.id) {
      this.creative = null;
      return;
    }
    if (s.now < c.at) return;
    const ids = [...new Set(c.ideas.flatMap((i) => i.sources))].filter((x) => this.vault?.index.notes.has(x));
    if (c.phase === 'search') {
      this.dispatch({ type: 'knowledge.search.completed', requestId: c.id, documentIds: ids.slice(0, MAX_RETRIEVED), sufficiency: ids.length ? 'partial' : 'none', freshness: 'unknown' });
      c.phase = 'read';
      c.at = s.now + (ids.length ? READ_MS : NOTHING_FOUND_MS);
      return;
    }
    this.creative = null;
    for (const i of c.ideas) this.rememberIdea(i, 'new');
    const lines = c.ideas.map((i, n) => `${n + 1}. ${i.title} (${i.effort}) — ${i.pitch}`);
    const message = `Ideas for ${c.domains.length ? c.domains.join(' + ') : 'you'}, from ${ids.length ? 'your notes' : 'general patterns (no notes matched)'} (template-based, no AI): ${lines.join(' ')} Accept one and I'll write a brief and shot list.`;
    this.finishWith(c.id, { tone: 'answer', caption: 'IDEAS', message: message.slice(0, 2000), source: 'knowledge', ...(ids.length ? { citations: ids.slice(0, 5) } : {}) }, 0, {
      ideas: c.ideas.map((i) => this.ideaView(i)),
    });
  }

  private ideaStore(): Array<{ idea: Idea; status: IdeaStatus; at: string }> {
    try {
      const raw = JSON.parse(this.storage.getItem(IDEAS_KEY) ?? '[]') as unknown;
      return Array.isArray(raw) ? (raw as Array<{ idea: Idea; status: IdeaStatus; at: string }>).filter((x) => x && typeof x.idea?.id === 'string' && PATTERNS.some((p) => p.id === x.idea.patternId)) : [];
    } catch {
      return [];
    }
  }

  private rememberIdea(idea: Idea, status: IdeaStatus): void {
    const all = this.ideaStore();
    const existing = all.find((x) => x.idea.id === idea.id);
    if (existing) {
      if (status !== 'new') existing.status = status;
    } else all.push({ idea, status, at: isoDay(this.clock()) });
    this.storage.setItem(IDEAS_KEY, JSON.stringify(all.slice(-100)));
  }

  private ideaView(i: Idea): IdeaView {
    const st = this.ideaStore().find((x) => x.idea.id === i.id)?.status ?? 'new';
    return { id: i.id, title: i.title, pitch: i.pitch, effort: i.effort, firstStep: i.firstStep, domains: i.domains, status: st };
  }

  /** Accept, defer or dismiss an idea. Accepting earns a small delight. */
  setIdeaStatus(ideaId: string, status: Exclude<IdeaStatus, 'new'>): void {
    const rec = this.ideaStore().find((x) => x.idea.id === ideaId);
    if (!rec) return;
    this.rememberIdea(rec.idea, status);
    for (const e of this.conversation) if (e.ideas) e.ideas = e.ideas.map((v) => (v.id === ideaId ? { ...v, status } : v));
    this.conversationL.forEach((f) => f());
    if (status === 'accepted' && ['idle', 'presenting'].includes(this.runtime.snapshot().state)) this.dispatch({ type: 'command.delight' });
  }

  /** The brief / outline / shot list for an accepted idea (Markdown). */
  artifactFor(ideaId: string): { fileName: string; markdown: string } | null {
    const rec = this.ideaStore().find((x) => x.idea.id === ideaId);
    return rec && rec.status === 'accepted' ? buildArtifact(rec.idea, this.vault?.index ?? null, isoDay(this.clock())) : null;
  }

  /** Save an accepted idea's brief to the Inbox (provisional; never overwrites). */
  async saveArtifact(ideaId: string): Promise<'saved' | 'duplicate' | 'failed'> {
    const art = this.artifactFor(ideaId);
    if (!art || !this.inbox) return 'failed';
    const file = { path: `Inbox/${art.fileName}`, text: art.markdown };
    let status: 'saved' | 'duplicate' | 'failed';
    try {
      status = await this.inbox.write(file);
    } catch {
      status = 'failed';
    }
    const noteId = art.fileName.replace(/\.md$/, '');
    this.dispatch({ type: 'knowledge.write.completed', noteId, status });
    if (status === 'saved' && this.vault) this.vault = this.addFiles(this.vault, [file]);
    this.log({
      role: 'character',
      source: 'knowledge',
      text: status === 'saved' ? `Saved the brief to ${file.path} (${this.inbox.label}).` : status === 'duplicate' ? `${file.path} already exists; I never overwrite notes.` : 'Saving the brief failed. Nothing was written.',
    });
    return status;
  }

  get ideas(): Array<{ idea: Idea; status: IdeaStatus; at: string }> {
    return this.ideaStore();
  }

  private finishIdeaList(id: string): void {
    const all = this.ideaStore().filter((x) => x.status !== 'dismissed');
    const order: IdeaStatus[] = ['accepted', 'deferred', 'new'];
    all.sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status));
    const message = all.length
      ? `Your ideas: ${all.slice(0, 8).map((x) => `${x.idea.title} (${x.status === 'new' ? 'not decided' : x.status})`).join('; ')}.`
      : 'No ideas yet. Ask me for an experiment, e.g. “an experiment with guitar, AI and video”.';
    this.finishWith(id, { tone: 'answer', symbol: 'lightbulb', message, source: 'knowledge' }, 0, all.length ? { ideas: all.slice(0, 8).map((x) => this.ideaView(x.idea)) } : {});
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
    const a = job.assessment;
    switch (job.phase) {
      case 'search': {
        const ids = a.results.map((h) => h.id);
        // Evidence the answer leans on (a replacement or a conflicting note) counts as retrieved.
        for (const extra of [a.supersededBy, ...a.conflicts]) if (extra && !ids.includes(extra)) ids.push(extra);
        this.dispatch({ type: 'knowledge.search.completed', requestId: job.id, documentIds: ids.slice(0, MAX_RETRIEVED), sufficiency: a.sufficiency, freshness: a.freshness });
        const gap = a.sufficiency === 'none' || a.sufficiency === 'insufficient';
        job.phase = gap && this.canResearch ? 'shrug' : 'read';
        job.at = s.now + (ids.length ? READ_MS : NOTHING_FOUND_MS);
        if (gap && this.canResearch && ids.length) job.at = s.now + NOTHING_FOUND_MS;
        return;
      }
      case 'shrug': {
        // Local search came up short and research is permitted: reach outward.
        this.dispatch({ type: 'research.started', requestId: job.id, reason: a.sufficiency === 'none' ? 'missing' : 'insufficient' });
        job.phase = 'research';
        job.at = s.now + SEARCH_SPIN_MS;
        const timeout = new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timed out')), RESEARCH_TIMEOUT_MS));
        Promise.race([this.research!.lookup(job.query, this.clock()), timeout]).then(
          (src) => {
            job.found = src && validSource(src) && sourceRelevant(job.query, src) ? src : null;
          },
          (e: unknown) => {
            job.found = null;
            job.error = e instanceof Error ? e.message : 'failed';
          },
        );
        return;
      }
      case 'research': {
        if (job.found === undefined) return; // still looking (minimum spin already shown)
        if (job.found) this.dispatch({ type: 'research.source.found', requestId: job.id, sourceId: job.found.id });
        this.dispatch({ type: 'research.completed', requestId: job.id, status: job.error ? 'failed' : job.found ? 'found' : 'nothing' });
        job.phase = 'read-external';
        job.at = s.now + (job.found ? READ_MS : NOTHING_FOUND_MS);
        return;
      }
      case 'read-external': {
        this.job = null;
        this.lastAssessed = { assessment: a, focus: 0 };
        this.lastSearch = null;
        this.noteOutcome(this.outcomeOf(a, 0, job.found ? 'found' : job.error ? 'failed' : 'nothing', job.found ? { title: job.found.title, site: 'Wikipedia' } : undefined));
        if (!job.found) {
          const message = job.error
            ? `Your notes don't cover this, and the lookup failed (${job.error}). I won't guess.`
            : "Your notes don't cover this, and I couldn't find a source that clearly answers it. I won't guess.";
          this.finishWith(job.id, { tone: 'uncertain', caption: 'NOT FOUND', message, source: 'knowledge' });
          return;
        }
        this.finishExternal(job.id, job.query, job.found, a);
        return;
      }
      case 'read': {
        this.job = null;
        const result = this.answerer.answer(a, this.vault!.index, job.focus);
        this.lastSearch = a.results.length ? { assessment: a, focus: job.focus } : null;
        this.lastAssessed = { assessment: a, focus: job.focus };
        this.finishWith(job.id, result, a.results.length - 1 - job.focus);
        this.noteOutcome(this.outcomeOf(a, job.focus, 'off'));
      }
    }
  }

  private get canResearch(): boolean {
    return this.researchEnabled && this.research !== null;
  }

  /** Present an external answer, then draft (and maybe save) a provisional Inbox note. */
  private finishExternal(id: string, query: string, src: ExternalSource, local: Assessment): void {
    const links = [{ text: `${src.title} — Wikipedia`, href: src.url, license: src.license.name }];
    const draft = draftInboxNote(query, src, isoDay(this.clock()));
    const dup = this.vault ? findDuplicate(this.vault.index, draft) : null;
    if (dup || !this.inbox) {
      const note = dup ? ` You already have “${dup.title}” from this source, so I didn't draft another note.` : ' (No Inbox is available to save it to.)';
      const r = externalAnswer(query, src, local);
      this.finishWith(id, { ...r, message: (r.message + note).slice(0, 2000) }, 0, { links });
      return;
    }
    this.drafts.set(draft.id, { draft, status: 'proposed' });
    this.dispatch({ type: 'knowledge.write.proposed', noteId: draft.id });
    const proposal = { noteId: draft.id, path: draft.file.path, title: src.title, status: 'proposed' as ProposalStatus, store: this.inbox.label };
    this.finishWith(id, externalAnswer(query, src, local), 0, { links, proposal });
    if (this.autoSave) void this.saveProposal(draft.id);
  }

  /** Write a proposed draft to the Inbox. Reports success only after the store confirms it. */
  async saveProposal(noteId: string): Promise<ProposalStatus> {
    const d = this.drafts.get(noteId);
    if (!d || !this.inbox || d.status !== 'proposed') return d?.status ?? 'failed';
    let status: ProposalStatus;
    try {
      status = (await this.inbox.write(d.draft.file)) === 'saved' ? 'saved' : 'duplicate';
    } catch {
      status = 'failed';
    }
    d.status = status;
    this.dispatch({ type: 'knowledge.write.completed', noteId, status });
    if (status === 'saved' && this.vault) this.vault = this.addFiles(this.vault, [d.draft.file]);
    // The new knowledge is filed away: at the next quiet moment Mote becomes the brain and the
    // dot that now holds it (the same dot that will light up when it's found again) travels into
    // a fold and settles, with a ripple and signals. Mote keeps the same dots.
    if (status === 'saved') this.body.fileAway(this.body.knowledgeDot(noteId));
    this.setProposalStatus(noteId, status);
    this.log({
      role: 'character',
      source: 'knowledge',
      text:
        status === 'saved'
          ? `Saved “${d.draft.source.title}” to ${d.draft.file.path} (${this.inbox.label}) as a provisional note. I'll find it next time.`
          : status === 'duplicate'
            ? `Not saved: ${d.draft.file.path} already exists, and I never overwrite notes.`
            : 'Saving failed. Nothing was written.',
    });
    return status;
  }

  discardProposal(noteId: string): void {
    const d = this.drafts.get(noteId);
    if (!d || d.status !== 'proposed') return;
    d.status = 'rejected';
    this.dispatch({ type: 'knowledge.write.completed', noteId, status: 'rejected' });
    this.setProposalStatus(noteId, 'rejected');
  }

  /** Undo a save: remove the note Mote wrote, only if it is unchanged. */
  async removeSaved(noteId: string): Promise<boolean> {
    const d = this.drafts.get(noteId);
    if (!d || d.status !== 'saved' || !this.inbox) return false;
    const ok = await this.inbox.remove(d.draft.file.path, d.draft.file.text);
    if (!ok) {
      this.log({ role: 'character', source: 'knowledge', text: `I didn't remove ${d.draft.file.path}: it changed since I wrote it (or is gone).` });
      return false;
    }
    d.status = 'removed';
    this.dispatch({ type: 'knowledge.write.completed', noteId, status: 'removed' });
    if (this.vault) this.vault = loadVault(this.vault.files.filter((f) => f.path !== d.draft.file.path), this.vault.label, this.vault.fixture, { lenient: this.vault.lenient });
    this.setProposalStatus(noteId, 'removed');
    return true;
  }

  private setProposalStatus(noteId: string, status: ProposalStatus): void {
    for (const e of this.conversation) if (e.proposal?.noteId === noteId) e.proposal = { ...e.proposal, status };
    this.conversationL.forEach((f) => f());
  }

  setResearchEnabled(on: boolean): void {
    this.researchEnabled = on;
    this.storage.setItem(RESEARCH_KEY, on ? 'on' : 'off');
    this.changed();
  }

  setAutoSave(on: boolean): void {
    this.autoSave = on;
    this.storage.setItem(AUTOSAVE_KEY, on ? 'on' : 'off');
    this.changed();
  }

  get researchAvailable(): boolean {
    return this.research !== null;
  }

  get inboxLabel(): string | null {
    return this.inbox?.label ?? null;
  }

  /** Switch the knowledge source (e.g. the owner's vault folder, or back to the fixture vault). */
  setKnowledge(vault: LoadedVault, inbox: InboxStore | null): void {
    if (this.job) this.cancelRequest();
    this.newerVault = null;
    this.inbox = inbox;
    this.vault = inbox ? this.withInbox(vault) : vault;
    this.lastSearch = null;
    this.lastAssessed = null;
    this.drafts.clear();
    this.changed();
  }

  /** The same folder, read again: takes over once no search is using the old contents. */
  refreshKnowledge(vault: LoadedVault): void {
    this.newerVault = vault;
    this.applyNewerVault();
  }

  private applyNewerVault(): void {
    if (!this.newerVault || this.job || this.creative || this.topical) return;
    const vault = this.newerVault;
    this.newerVault = null;
    this.vault = this.inbox ? this.withInbox(vault) : vault;
    // A result that is gone can't be shown again or opened.
    const gone = (s: { assessment: Assessment } | null) => s?.assessment.results.some((r) => !vault.index.notes.has(r.id)) ?? false;
    if (gone(this.lastSearch)) this.lastSearch = null;
    if (gone(this.lastAssessed)) this.lastAssessed = null;
    this.changed();
  }

  private withInbox(v: LoadedVault): LoadedVault {
    const extra = this.inbox!.list().filter((f) => !v.files.some((x) => x.path === f.path));
    if (!extra.length) return v;
    return this.addFiles({ ...v, label: `${v.label} + ${this.inbox!.label}` }, extra);
  }

  private addFiles(v: LoadedVault, files: VaultFile[]): LoadedVault {
    return loadVault([...v.files, ...files], v.label, v.fixture, { lenient: v.lenient });
  }

  /** Validate and present a knowledge result; log it with readable citations. */
  /**
   * What Mote can show of an answer without words: a yes, no or not sure to a yes-or-no question,
   * and a short fact at a glance (a time, a temperature, a chance, a count, YES or NO), formed big.
   * A fact outranks a decorative symbol (the time beats an hourglass); a responder's own sign stays.
   */
  private shaped(id: string, input: RequestResult): RequestResult {
    let result = input;
    const asked = this.asking?.id === id ? this.asking.text : null;
    if (asked === null) return result;
    if (!result.verdict) {
      const verdict = verdictOf(asked, result.message, result.tone);
      if (verdict) result = { ...result, verdict };
    }
    if (!result.caption && !result.flourish) {
      const glance = glanceOf(asked, result.message, result.verdict);
      if (glance && (!result.symbol || /\d/.test(glance))) {
        const { symbol: _symbol, ...rest } = result;
        result = { ...rest, caption: glance };
      }
    }
    const prop = result.tone === 'answer' ? propFor(asked, result.message, result.verdict) : null;
    this.propNext = prop ? { id, object: prop } : null;
    return result;
  }

  private finishWith(id: string, raw: RequestResult, more = 0, extras: Pick<ConversationEntry, 'links' | 'proposal' | 'ideas' | 'topical' | 'followUps'> = {}): void {
    let result: RequestResult;
    try {
      result = parseRequestResult(raw);
    } catch {
      result = { tone: 'error', caption: 'OOPS', message: 'I produced an invalid reply, so I discarded it.', source: 'scripted' };
    }
    result = this.shaped(id, result);
    this.dispatch({ type: 'request.result', requestId: id, result });
    this.relay(result);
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
      ...extras,
    });
    // A found note: while the answer shows, Mote points at its source card.
    if (citations.length && result.tone === 'answer') {
      this.pointingSource = true;
      this.body.pointAt(this.sourceAnchor);
    }
  }

  /**
   * Where the newest source card is, normalized to the surface (0..1, y down), or null when there is
   * none or the panel is hidden. The host measures it (the world knows no layout).
   */
  setSourceAnchor(at: { x: number; y: number } | null): void {
    this.sourceAnchor = at && Number.isFinite(at.x) && Number.isFinite(at.y) ? { x: at.x, y: at.y } : null;
    if (this.pointingSource) this.body.pointAt(this.sourceAnchor);
  }

  /** Mote is pointing at a source card right now (for the host and tests). */
  get pointingAtSource(): boolean {
    return this.pointingSource && this.sourceAnchor !== null;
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

  // ── brand colours: thinking about a brand, shown in colour only ─────────

  /** Tint Mote's dots in a brand's colours while it presents (null: back to its own). */
  private showBrand(brand: BrandScheme | null): void {
    this.brandShown = brand;
    // The colours spread out from the dot that held the answer, then (with a local mark) the
    // coloured dots gather into the logo once the colour has reached them.
    this.body.setTint(brand ? brand.colors.map((c) => ({ rgb: hexRgb(c.hex), weight: c.weight })) : null, this.body.highlightId);
    const mark = brand ? this.brandMarks.get(brand.id) : undefined;
    this.body.setMark(mark ? sampleMark(mark, Math.floor(this.body.particles.length * 0.85)) : null, MARK_AFTER_S);
  }

  // ── answering to its name ────────────────────────────────────────────────

  /** The names Mote answers to (display name first, then how recognizers tend to hear it). */
  private get answersTo(): string[] {
    return [MOTE.displayName.toLowerCase(), ...(MOTE.heardAs ?? [])];
  }

  /** For indicators: is listening offered, wanted, running, and why not. */
  get nameListening(): { available: boolean; enabled: boolean; active: boolean; error: string | null; heard: string | null; followUp: boolean } {
    const now = this.runtime.snapshot().now;
    return {
      followUp: this.listener !== null && this.followUntil !== null && now <= this.followUntil,
      available: this.openListener !== null,
      enabled: this.nameListenOn,
      active: this.listener !== null,
      error: this.nameListenError,
      heard: this.lastHeard && now - this.lastHeard.at < 6000 ? this.lastHeard.text : this.nameWaitUntil !== null ? '' : null,
    };
  }

  /** Owner setting: follow-ups without the name, for a few seconds after a spoken answer. Off by default. */
  setFollowUps(on: boolean): void {
    this.followUpOn = on;
    this.storage.setItem(FOLLOW_UP_KEY, on ? 'on' : 'off');
    if (!on) this.followUntil = null;
    this.changed();
  }

  get followUpsEnabled(): boolean {
    return this.followUpOn;
  }

  /** Owner setting: answer to the name. Turning it off stops the recognizer at once. */
  setNameListening(on: boolean): void {
    this.nameListenOn = on;
    this.storage.setItem(NAME_LISTEN_KEY, on ? 'on' : 'off');
    this.nameListenError = null;
    if (on) this.ensureListener();
    else this.stopListener();
    this.changed();
  }

  private ensureListener(): void {
    if (!this.nameListenOn || !this.openListener || this.listener || this.listenerStarting || this.pttHeld) return;
    const state = this.runtime.snapshot().state;
    if (state === 'stopped' || state === 'dormant') return;
    this.listenerStarting = true;
    this.openListener(
      (text) => this.hearPhrase(text),
      (reason) => {
        this.listener = null;
        this.listenerCapturing = false;
        this.nameListenError = reason;
        this.changed();
      },
      {
        capturing: (on) => {
          this.listenerCapturing = on;
          this.changed();
        },
        // Words in progress: its name turns it to you at once; captions (if on) show them.
        interim: (text: string) => this.hearInterim(text),
      },
    ).then(
      (l) => {
        this.listenerStarting = false;
        const st = this.runtime.snapshot().state;
        // Turned off, privacy-stopped or put to sleep while starting: stop at once.
        if (!this.nameListenOn || st === 'stopped' || st === 'dormant' || this.pttHeld) return l.stop();
        this.listener = l;
        this.nameListenError = null;
        this.changed();
      },
      (err: Error) => {
        this.listenerStarting = false;
        this.nameListenError = err.message;
        this.changed();
      },
    );
  }

  private stopListener(): void {
    this.listener?.stop();
    this.listener = null;
    this.listenerCapturing = false;
    this.nameWaitUntil = null;
    this.followUntil = null;
    this.hearing = null;
  }

  // ── 3D objects: Mote becomes a slowly turning object made of its own dots ──
  private shownObject: string | null = null;

  /** Become a 3D object from the library ('brain', 'mug', …), or null to be Mote again. False if unknown. */
  showObject(id: string | null): boolean {
    if (id && this.runtime.snapshot().state === 'stopped') return false;
    if (id === this.shownObject) return true;
    const points = id ? objectPoints(id, this.body.particles.length) : null; // every dot
    if (id && !points) return false;
    this.shownObject = id;
    this.body.setObject3D(points, id ? objectOutline(id) : []);
    this.changed();
    return true;
  }

  get objectShown(): string | null {
    return this.shownObject;
  }

  /** The turning brain on request ("show me your brain", Stage U). */
  showBrain(on: boolean): void {
    if (on || this.shownObject === 'brain') this.showObject(on ? 'brain' : null);
  }

  get brainShown(): boolean {
    return this.shownObject === 'brain';
  }

  // ── the display library and its gallery (Laboratory) ──
  private displayPreview: { id: string; until: number | null; end: () => void } | null = null;

  /** Everything Mote's dots can become (docs/DISPLAYS.md), plus the local brand logos. */
  get displays(): Array<Omit<DisplayEntry, 'kind' | 'status'> & { kind: DisplayEntry['kind'] | 'logo'; status: DisplayEntry['status'] | 'local' }> {
    const logos = [...this.brandMarks.keys()].sort().map((id) => {
      const scheme = SCHEMES.find((b) => b.id === id);
      return {
        id: `logo-${id}`,
        kind: 'logo' as const,
        label: scheme?.name ?? id,
        text: `Mote takes on ${scheme?.name ?? id}’s colours and forms its logo.`,
        status: 'local' as const,
        provenance: 'a trademark of its owner: a local file only, never committed or published',
        reducedMotion: 'forms without the cascade',
        tags: ['brand', scheme?.kind ?? 'company'],
        humor: 'none' as const,
      };
    });
    return [...moteDisplays(), ...logos];
  }

  /** Which display the gallery is previewing, or null. */
  get displayPreviewing(): string | null {
    return this.displayPreview?.id ?? null;
  }

  /** Gallery: show one display now (mock; nothing is searched or saved). An error message if it can't. */
  previewDisplay(id: string): string | null {
    if (this.player) return 'Stop the scenario first.';
    const state = this.runtime.snapshot().state;
    if (state === 'stopped') return 'Paused for privacy. Resume first.';
    const entry = this.displays.find((d) => d.id === id);
    if (!entry) return 'Unknown display.';
    this.stopDisplayPreview();
    const now = this.runtime.snapshot().now;
    const symbol = displaySymbol(id);
    const object = displayObject(id);
    if (symbol) {
      this.preview = { steps: [{ intent: { requestId: this.previewId(id), kind: 'present', intensity: 0.7, durationMs: 3500, symbol, mock: true, message: `${entry.text} (gallery preview)` }, ms: 3500 }], index: 0, elapsed: 0, results: 0, shown: 0, readMs: 0 };
      this.startPreviewStep();
      this.displayPreview = { id, until: null, end: () => this.endPreview() };
    } else if (object) {
      const before = this.shownObject;
      if (!this.showObject(object)) return 'That object has no points.';
      this.displayPreview = { id, until: now + 10000, end: () => this.showObject(before === object ? before : null) };
    } else if (id === 'ritual-discovery') {
      this.previewRetrieval(true);
      this.displayPreview = { id, until: null, end: () => this.endPreview() };
    } else if (id === 'ritual-filing') {
      if (state !== 'idle') return 'Mote files notes away only when awake and idle: wake it and try again.';
      this.body.fileAway(this.body.knowledgeDot('gallery-preview-note'));
      this.displayPreview = { id, until: now + 3500, end: () => {} };
    } else if (id.startsWith('logo-')) {
      const scheme = SCHEMES.find((b) => b.id === id.slice(5));
      if (!scheme) return 'Unknown brand.';
      this.showBrand(scheme);
      this.displayPreview = { id, until: now + 7000, end: () => this.showBrand(null) };
    } else return 'Nothing to preview.';
    this.changed();
    return null;
  }

  /** Gallery: end the preview now. */
  stopDisplayPreview(): void {
    const pv = this.displayPreview;
    if (!pv) return;
    this.displayPreview = null;
    pv.end();
    this.changed();
  }

  private advanceDisplayPreview(): void {
    const pv = this.displayPreview;
    if (!pv) return;
    // A symbol or ritual preview ends with its steps; timed ones end on the clock.
    if ((pv.until === null && !this.preview) || (pv.until !== null && this.runtime.snapshot().now >= pv.until)) this.stopDisplayPreview();
  }

  /** The brain's detail layer (beads of light and pulses on its lines): on by default, to compare. */
  setBrainDetail(on: boolean): void {
    this.body.object3DDetail = on;
    this.changed();
  }

  get brainDetail(): boolean {
    return this.body.object3DDetail;
  }

  // ── live captions (testing): can it hear me, and what is it hearing? ──

  /** Owner setting, off by default: show what is being heard, briefly. */
  setLiveCaptions(on: boolean): void {
    this.captionsOn = on;
    this.storage.setItem(CAPTIONS_KEY, on ? 'on' : 'off');
    this.hearing = null;
    this.changed();
  }

  /**
   * What the captions show (null while they are off): whether the microphone can hear right
   * now, and the words being recognized (push-to-talk first, else the name listener), for a
   * few seconds. Shown on screen only; never logged or kept.
   */
  get liveCaption(): { canHear: boolean; text: string; final: boolean; source: 'push-to-talk' | 'name' | null } | null {
    if (!this.captionsOn) return null;
    const ptt = this.speech ?? this.speechEnding;
    if (ptt) return { canHear: this.speech !== null, text: ptt.interim, final: false, source: 'push-to-talk' };
    const now = this.runtime.snapshot().now;
    const h = this.hearing && now - this.hearing.at < CAPTION_MS ? this.hearing : null;
    const listening = this.listener !== null;
    return { canHear: listening && this.listenerCapturing, text: h?.text ?? '', final: h?.final ?? false, source: listening ? 'name' : null };
  }

  get liveCaptionsEnabled(): boolean {
    return this.captionsOn;
  }

  private caption(text: string, final: boolean): void {
    if (!this.captionsOn) return;
    const state = this.runtime.snapshot().state;
    if (state === 'stopped' || state === 'dormant') return;
    this.hearing = { text: text.replace(/\s+/g, ' ').trim().slice(0, 200), final, at: this.runtime.snapshot().now };
    this.changed();
  }

  /**
   * A finished phrase from the listener. Only phrases that start with the name do anything;
   * the rest are dropped unread (not logged, not kept). "Mote" alone: Mote perks up and waits
   * a few seconds for the rest. "Mote, tune my guitar": the tuner. "Mote, stop": stops the
   * tuner or music. Anything else is a request, exactly as if typed.
   */
  /**
   * Words still being recognized. Only one thing is done with them: if they start with the name,
   * Mote turns to the owner right away instead of after the phrase ends. The words are dropped
   * (captions, if on, show them briefly); what it acts on is the finished phrase.
   */
  hearInterim(raw: string): void {
    const state = this.runtime.snapshot().state;
    if (state === 'stopped' || state === 'dormant' || this.player || this.pttHeld) return;
    this.caption(raw, false);
    if (state === 'attentive' || this.nameWaitUntil !== null) return;
    if (!parseWake(raw, this.answersTo)) return;
    this.nameWaitUntil = this.runtime.snapshot().now + EARLY_NAME_MS;
    this.followUntil = null;
    this.dispatch({ type: 'attention.request' });
  }

  hearPhrase(raw: string): void {
    const state = this.runtime.snapshot().state;
    if (state === 'stopped' || state === 'dormant' || this.player || this.pttHeld) return;
    this.caption(raw, true); // captions (if on) show every phrase, acted on or not
    const now = this.runtime.snapshot().now;
    // A follow-up (owner opt-in): just after an answer to a spoken question, no name needed.
    const following = this.followUntil !== null && now <= this.followUntil;
    this.followUntil = null;
    const waiting = (this.nameWaitUntil !== null && now <= this.nameWaitUntil) || following;
    const match = parseWake(raw, this.answersTo);
    const command = match ? match.command : waiting ? raw.replace(/\s+/g, ' ').trim() : null;
    if (command === null) return;
    if (!command) {
      this.nameWaitUntil = now + NAME_WAIT_MS;
      this.dispatch({ type: 'attention.request' });
      return;
    }
    this.nameWaitUntil = null;
    this.lastHeard = { text: command, at: now };
    const stop = stopCommand(command);
    if (stop === 'listening') {
      this.log({ role: 'owner', text: command, via: 'speech' });
      this.setNameListening(false);
      this.log({ role: 'character', text: 'Stopped listening for my name. Turn it back on with the ears switch.', source: 'scripted' });
      return;
    }
    if (stop === 'audio' && this.audio) {
      this.log({ role: 'owner', text: command, via: 'speech' });
      this.stopAudio('asked to stop');
      if (this.runtime.snapshot().state === 'attentive') this.dispatch({ type: 'attention.release' });
      return;
    }
    if (isTunerCommand(command) && this.openMicrophone) {
      // Asked out loud, with listening already on: the tuner may open the microphone.
      this.log({ role: 'owner', text: command, via: 'speech' });
      if (this.runtime.snapshot().state === 'attentive') this.dispatch({ type: 'attention.release' });
      void this.startTuner();
      return;
    }
    const err = this.submitPrompt(command, 'speech');
    if (err) this.log({ role: 'character', text: err, source: 'scripted' });
  }

  get speechAvailable(): boolean {
    return this.openSpeech !== null;
  }

  /** Push-to-talk pressed: attention first, then on-device capture. */
  async beginPushToTalk(): Promise<void> {
    if (this.pttHeld || this.speechEnding) return; // still finishing the last one
    this.pttHeld = true;
    this.stopListener(); // one recognizer at a time; back on release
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
      this.ensureListener();
      return;
    }
    this.speechEnding = capture;
    const text = await capture.stop();
    const aborted = this.speechEnding !== capture;
    this.speechEnding = null;
    this.ensureListener(); // the push-to-talk recognizer has finished: listen for the name again
    if (aborted) return; // privacy stop / sleep while it finished
    if (this.runtime.snapshot().state !== 'listening') return; // privacy stop / sleep in the meantime
    this.dispatch({ type: 'speech.end' });
    if (text.trim()) this.submitPrompt(text, 'speech');
    else this.dispatch({ type: 'attention.release' });
  }

  get speechInterim(): string {
    return (this.speech ?? this.speechEnding)?.interim ?? '';
  }

  private abortSpeech(): void {
    this.pttHeld = false;
    this.hearing = null;
    this.speech?.abort();
    this.speech = null;
    this.speechEnding?.abort();
    this.speechEnding = null;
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

  /** Quiet mode: company without initiative (no habits, gags, curiosity, wandering or sounds). */
  get quiet(): boolean {
    return this.runtime.snapshot().quiet;
  }

  setQuiet(on: boolean): void {
    if (on) this.silenceVoice();
    this.dispatch({ type: 'settings.quiet', on });
    const { state, current } = this.runtime.snapshot();
    if (state === 'idle' && current) this.text.perform(current); // the same rest, now described with (or without) the nest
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

  /** How far wandering leans toward the owner right now (the social drive, capped by attention-seeking). */
  wanderNearness(): number {
    return socialNearness(this.runtime.snapshot().autonomy.drives, MOTE.traits, this.tuning.lifeSocial);
  }

  /** Artificial life right now (M9.3): drives, every habit's standing, the last choice. */
  autonomy(): AutonomyReport {
    return this.runtime.autonomyReport();
  }

  /** Fast-forward: a headless copy, awake and alone, with the current tuning and context. The live world is untouched. */
  simulateAutonomy(hours: number): SimulationReport {
    const { context } = this.runtime.snapshot();
    return simulateAutonomy(MOTE, { seed: this.seed, hours, autonomy: autonomyFromTuning(this.tuning), context });
  }

  /** Testing aid: keep the character from dozing off after inactivity (review sessions). */
  setStayAwake(on: boolean): void {
    this.runtime.setStayAwake(on);
  }

  setTuning(t: TuningValues): void {
    this.tuning = sanitizeTuning(t, this.tuning);
    this.body.setTuning(this.tuning);
    this.body.setSearchForm(brainPoints(this.body.particles.length)); // density may have changed
    this.runtime.setTimeScale(this.tuning.timing);
    this.runtime.setAutonomy(autonomyFromTuning(this.tuning));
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
    this.stopListener();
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

export const VOICE_KEY = 'swarm.mote.voice.signature.v1';

function parseStored(s: string | null): unknown {
  try {
    return s ? JSON.parse(s) : null;
  } catch {
    return null;
  }
}
