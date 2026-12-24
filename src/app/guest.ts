import type { Formation, GuestDefinition, InputEvent, RuntimeSnapshot, RuntimeState } from '../core';
import type { Utterance } from '../communication/sound';
import type { SpeechOutput, SpeechStyle } from '../communication/speech-out';
import { planSpeech, SpeechFollower } from '../communication/speech-envelope';

/** What a guest character brings: who it is, the figure it forms, how it sounds. */
export interface GuestPack {
  definition: GuestDefinition;
  formation: Formation;
  speech: SpeechStyle;
  online(): Utterance;
  offline(): Utterance;
}

export interface GuestHost {
  dispatch(e: InputEvent): void;
  snapshot(): RuntimeSnapshot;
  body(): { setFormation(f: Formation | null): void; setFormationLevel(level: number): void } | undefined;
  /** Log a line in the conversation, spoken by the guest. */
  say(text: string, speaker: string): void;
  /** Sounds and speech only when the owner has the voice on and nothing forbids it (mic open, privacy). */
  voiceAllowed(): boolean;
  playSound(u: Utterance): void;
  speech: SpeechOutput | null;
  replaying(): boolean;
  /** The host's own moment is still showing (e.g. a brand's colours): wait, don't step in yet. */
  holding?(): boolean;
}

/** Resting states a queued guest may step in from (plus "presenting", once the answer has been seen). */
const CAN_FRONT: ReadonlySet<RuntimeState> = new Set(['idle', 'curious', 'celebrating', 'playing', 'music', 'touched', 'tuning']);
/** Let the host character's own answer be seen before the guest takes over. */
const AFTER_PRESENTING_MS = 1600;
/** The dots circle up and settle before the guest speaks. */
const FORM_MS = 1300;
/** After the last word (shown, not heard): a beat of silence before stepping back. */
const TAIL_MS = 900;
/** If the voice never reports its end, give up this long after the plan says it should have finished. */
const SPEECH_GRACE_MS = 6000;
/** Longest wait for a voice that is still being made. */
const VOICE_WAIT_MS = 30_000;
/** Drop a queued report that never found a calm moment. */
const QUEUE_TTL_MS = 20_000;
/** Keep the colours while the dots travel home, then hand the body back fully. */
const RETURN_MS = 1500;
/** Most of an answer read aloud; the rest stays on screen. */
export const MAX_SPOKEN_CHARS = 600;

/**
 * An answer as it should be read aloud: no links, markdown, bracketed references or symbols that
 * a voice would spell out; at most a few sentences (whole ones), then "The rest is on screen."
 */
export function speakable(text: string, max = MAX_SPOKEN_CHARS): string {
  let t = text
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1') // [title](url) → title
    .replace(/https?:\/\/\S+/g, '')
    .replace(/\[\d+\]|\[\[|\]\]/g, '')
    .replace(/[*_`#>|]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('? '), cut.lastIndexOf('! '));
  t = (end > max * 0.3 ? cut.slice(0, end + 1) : `${cut.slice(0, cut.lastIndexOf(' '))}…`).trim();
  return `${t} The rest is on screen.`;
}

type Job =
  | { phase: 'queued'; pack: GuestPack; text: string; since: number; log: boolean }
  | { phase: 'forming'; pack: GuestPack; text: string; at: number }
  | { phase: 'speaking'; pack: GuestPack; text: string; heard: boolean; waiting: boolean; follow: SpeechFollower; done: boolean; endBy: number }
  | { phase: 'returning'; pack: GuestPack; until: number };

/**
 * Stages a guest character's turn at the front: queue → the swarm circles up
 * into the guest's figure (with its online chirp) → it speaks (or, with the
 * voice off, its words are shown and the figure pulses in time) → it signs
 * off and the host character comes back. Interruptions (a new request,
 * privacy stop, sleep) end the turn immediately.
 */
export class GuestStage {
  private job: Job | null = null;

  constructor(
    private readonly host: GuestHost,
    /** The default guest (Iris, for status reports). */
    readonly pack: GuestPack,
  ) {}

  get active(): boolean {
    return this.job !== null && this.job.phase !== 'returning';
  }

  /** The guest at the front, or arriving or leaving (null = none). */
  get current(): GuestPack | null {
    return this.job?.pack ?? null;
  }

  /**
   * Queue a turn (by default for the first guest). A newer turn replaces one that hasn't started yet.
   * `log: false` reads words already in the conversation (relaying an answer) without logging them twice.
   */
  report(text: string, pack: GuestPack = this.pack, opts: { log?: boolean } = {}): void {
    if (this.host.replaying()) return;
    if (this.job && this.job.phase !== 'queued' && this.job.phase !== 'returning') this.end(false);
    this.job = { phase: 'queued', pack, text, since: this.host.snapshot().now, log: opts.log !== false };
    if (this.host.voiceAllowed()) this.host.speech?.prepare?.(text, pack.speech);
  }

  /** A turn waiting for a calm moment (for tests and the host). */
  get queued(): string | null {
    return this.job?.phase === 'queued' ? this.job.text : null;
  }

  tick(): void {
    const job = this.job;
    if (!job) return;
    const s = this.host.snapshot();
    const now = s.now;
    switch (job.phase) {
      case 'queued': {
        if (now - job.since > QUEUE_TTL_MS) {
          this.job = null;
          return;
        }
        const ready = !this.host.holding?.() && (CAN_FRONT.has(s.state) || (s.state === 'presenting' && now - s.stateSince >= AFTER_PRESENTING_MS));
        if (!ready) return;
        this.host.body()!.setFormation(job.pack.formation);
        this.host.dispatch({ type: 'guest.front', guest: job.pack.definition.id });
        if (this.host.snapshot().state !== 'guest') {
          this.host.body()!.setFormation(null);
          return; // not now; try again next frame until the queue expires
        }
        if (this.host.voiceAllowed()) this.host.playSound(job.pack.online());
        if (job.log) this.host.say(job.text, job.pack.definition.displayName);
        this.job = { phase: 'forming', pack: job.pack, text: job.text, at: now + FORM_MS };
        return;
      }
      case 'forming':
        if (s.state !== 'guest') return this.interrupted();
        if (now < job.at) return;
        this.startSpeaking(job.pack, job.text, now);
        return;
      case 'speaking': {
        if (s.state !== 'guest') return this.interrupted();
        // The figure follows the predicted loudness of the words (re-anchored by the voice when it's heard).
        this.host.body()!.setFormationLevel(job.waiting ? 0 : ((job.heard ? this.host.speech?.level?.() : null) ?? job.follow.level(now)));
        if (!job.heard && job.follow.remainingMs(now) <= 0 && now >= job.endBy) job.done = true;
        if (job.heard && now >= job.endBy) job.done = true; // the voice never said it finished
        if (job.done) this.end(true);
        return;
      }
      case 'returning':
        if (s.state === 'guest') return;
        if (now >= job.until) {
          this.host.body()!.setFormation(null);
          this.job = null;
        }
        return;
    }
  }

  /** Stop at once (privacy stop, sleep, reset). */
  reset(): void {
    this.host.speech?.stop();
    this.host.body()?.setFormation(null); // the body may not exist yet on first build
    this.job = null;
  }

  private startSpeaking(pack: GuestPack, text: string, now: number): void {
    const plan = planSpeech(text, pack.speech.rate);
    const job: Extract<Job, { phase: 'speaking' }> = { phase: 'speaking', pack, text, heard: false, waiting: false, follow: new SpeechFollower(plan, now), done: false, endBy: now + plan.durationMs + TAIL_MS };
    this.job = job;
    if (this.host.voiceAllowed() && this.host.speech) {
      job.heard = this.host.speech.speak(text, pack.speech, {
        onWord: (charIndex) => {
          if (this.job !== job) return;
          const at = this.host.snapshot().now;
          job.follow.wordAt(charIndex, at);
          if (!job.waiting) return;
          job.waiting = false;
          job.endBy = at + job.follow.remainingMs(at) * 1.6 + SPEECH_GRACE_MS;
        },
        onWait: () => {
          if (this.job !== job) return;
          job.waiting = true;
          job.endBy = this.host.snapshot().now + VOICE_WAIT_MS;
        },
        onEnd: () => {
          if (this.job === job) job.done = true;
        },
      });
      if (job.heard && !job.waiting) job.endBy = now + plan.durationMs * 1.6 + SPEECH_GRACE_MS;
    }
  }

  private end(signOff: boolean): void {
    const pack = this.job?.pack ?? this.pack;
    this.host.speech?.stop();
    this.host.body()?.setFormationLevel(0);
    if (this.host.snapshot().state === 'guest') this.host.dispatch({ type: 'guest.release' });
    if (signOff && this.host.voiceAllowed()) this.host.playSound(pack.offline());
    this.job = { phase: 'returning', pack, until: this.host.snapshot().now + RETURN_MS };
  }

  private interrupted(): void {
    const pack = this.job?.pack ?? this.pack;
    this.host.speech?.stop();
    this.host.body()?.setFormationLevel(0);
    this.job = { phase: 'returning', pack, until: this.host.snapshot().now + RETURN_MS };
  }
}
