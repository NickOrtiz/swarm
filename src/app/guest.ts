import type { Formation, GuestDefinition, InputEvent, RuntimeSnapshot, RuntimeState } from '../core';
import type { Utterance } from '../communication/sound';
import type { SpeechOutput, SpeechStyle } from '../communication/speech-out';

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
  body(): { setFormation(f: Formation | null): void; pulseFormation(level?: number): void } | undefined;
  /** Log a line in the conversation, spoken by the guest. */
  say(text: string, speaker: string): void;
  /** Sounds and speech only when the owner has the voice on and nothing forbids it (mic open, privacy). */
  voiceAllowed(): boolean;
  playSound(u: Utterance): void;
  speech: SpeechOutput | null;
  replaying(): boolean;
}

/** Resting states a queued guest may step in from (plus "presenting", once the answer has been seen). */
const CAN_FRONT: ReadonlySet<RuntimeState> = new Set(['idle', 'curious', 'celebrating', 'playing', 'music', 'touched', 'tuning']);
/** Let the host character's own answer be seen before the guest takes over. */
const AFTER_PRESENTING_MS = 1600;
/** The dots circle up and settle before the guest speaks. */
const FORM_MS = 1300;
/** Reading pace when the guest isn't heard (voice off): one light pulse per word. */
const WORD_MS = 300;
const TAIL_MS = 900;
/** Drop a queued report that never found a calm moment. */
const QUEUE_TTL_MS = 20_000;
/** Keep the colours while the dots travel home, then hand the body back fully. */
const RETURN_MS = 1500;

type Job =
  | { phase: 'queued'; text: string; since: number }
  | { phase: 'forming'; text: string; at: number }
  | { phase: 'speaking'; text: string; heard: boolean; words: number; next: number; done: boolean }
  | { phase: 'returning'; until: number };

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
    readonly pack: GuestPack,
  ) {}

  get active(): boolean {
    return this.job !== null && this.job.phase !== 'returning';
  }

  /** Queue a turn. A newer report replaces one that hasn't started yet. */
  report(text: string): void {
    if (this.host.replaying()) return;
    if (this.job && this.job.phase !== 'queued' && this.job.phase !== 'returning') this.end(false);
    this.job = { phase: 'queued', text, since: this.host.snapshot().now };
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
        const ready = CAN_FRONT.has(s.state) || (s.state === 'presenting' && now - s.stateSince >= AFTER_PRESENTING_MS);
        if (!ready) return;
        this.host.body()!.setFormation(this.pack.formation);
        this.host.dispatch({ type: 'guest.front', guest: this.pack.definition.id });
        if (this.host.snapshot().state !== 'guest') {
          this.host.body()!.setFormation(null);
          return; // not now; try again next frame until the queue expires
        }
        if (this.host.voiceAllowed()) this.host.playSound(this.pack.online());
        this.host.say(job.text, this.pack.definition.displayName);
        this.job = { phase: 'forming', text: job.text, at: now + FORM_MS };
        return;
      }
      case 'forming':
        if (s.state !== 'guest') return this.interrupted();
        if (now < job.at) return;
        this.startSpeaking(job.text, now);
        return;
      case 'speaking': {
        if (s.state !== 'guest') return this.interrupted();
        if (!job.heard) {
          // Shown, not heard: pulse once per word at a calm reading pace.
          if (now >= job.next && job.words > 0) {
            this.host.body()!.pulseFormation(0.8);
            job.words--;
            job.next = now + (job.words > 0 ? WORD_MS : TAIL_MS);
          } else if (now >= job.next && job.words === 0) job.done = true;
        }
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

  private startSpeaking(text: string, now: number): void {
    const words = text.split(/\s+/).filter(Boolean).length;
    const job: Extract<Job, { phase: 'speaking' }> = { phase: 'speaking', text, heard: false, words, next: now, done: false };
    this.job = job;
    if (this.host.voiceAllowed() && this.host.speech) {
      job.heard = this.host.speech.speak(text, this.pack.speech, {
        onWord: () => this.host.body()!.pulseFormation(1),
        onEnd: () => {
          if (this.job === job) job.done = true;
        },
      });
    }
  }

  private end(signOff: boolean): void {
    this.host.speech?.stop();
    if (this.host.snapshot().state === 'guest') this.host.dispatch({ type: 'guest.release' });
    if (signOff && this.host.voiceAllowed()) this.host.playSound(this.pack.offline());
    this.job = { phase: 'returning', until: this.host.snapshot().now + RETURN_MS };
  }

  private interrupted(): void {
    this.host.speech?.stop();
    this.job = { phase: 'returning', until: this.host.snapshot().now + RETURN_MS };
  }
}
