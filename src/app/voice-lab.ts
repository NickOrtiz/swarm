import { DEFAULT_SIGNATURE, INTENT_MOODS, composeVoice, sanitizeMood, SIGNATURE_RANGES, VOICE_GROUPS, VOICE_KINDS, type VoiceKind, type VoiceSignature } from '../characters/mote/voice/voice';
import type { VoiceDecision } from '../characters/mote/voice/channel';
import type { Utterance } from '../communication/sound';
import { SoundPlayer } from '../hosts/browser/sound-player';
import type { LabControl, LabVoice } from '../laboratory/types';

/** What the Voice Lab needs from the World (kept narrow for clarity). */
interface VoiceWorld {
  readonly characterName: string;
  readonly voiceEnabled: boolean;
  readonly voiceSignature: VoiceSignature;
  setVoiceSignature(sig: unknown, save?: boolean): void;
  voiceQuietReason(): string | null;
  vocalize(u: Utterance | null): void;
  onVoice(l: (d: VoiceDecision) => void): () => void;
}

const MOOD_CONTROLS: LabControl[] = [
  { key: 'valence', label: 'Valence', min: -1, max: 1, step: 0.05, hint: 'Unhappy ↔ happy: endings sag or lift' },
  { key: 'arousal', label: 'Arousal', min: 0, max: 1, step: 0.05, hint: 'Sleepy ↔ excited: tempo, range, register' },
  { key: 'intensity', label: 'Intensity', min: 0, max: 1, step: 0.05, hint: 'Soft ↔ emphatic' },
  { key: 'cohesion', label: 'Cohesion', min: 0, max: 1, step: 0.05, hint: 'Scattered swarm (fizzy) ↔ cohesive body (clean)' },
];

/**
 * Mote's voice + the browser player, presented to the character-independent
 * Lab. `setVoice` is the single on/off switch shared with the Habitat.
 */
export function createVoiceLab(world: VoiceWorld, player: SoundPlayer, setVoice: (on: boolean) => Promise<void>): LabVoice {
  const asKind = (k: string): VoiceKind => ((VOICE_KINDS as readonly string[]).includes(k) ? (k as VoiceKind) : 'idle');
  return {
    kinds: VOICE_KINDS,
    groups: VOICE_GROUPS,
    moodControls: MOOD_CONTROLS,
    signatureControls: (Object.keys(SIGNATURE_RANGES) as Array<keyof VoiceSignature>).map((key) => ({ key, ...SIGNATURE_RANGES[key] })),
    defaultMood: (k) => ({ ...INTENT_MOODS[asKind(k)] }),
    getSignature: () => ({ ...world.voiceSignature }),
    setSignature: (s) => world.setVoiceSignature(s),
    resetSignature: () => world.setVoiceSignature(DEFAULT_SIGNATURE),
    saveSignature: () => world.setVoiceSignature(world.voiceSignature, true),
    exportJson: () => JSON.stringify({ character: world.characterName, status: 'draft', voice: world.voiceSignature }, null, 2),
    compose: (k, mood, seed) => composeVoice(asKind(k), sanitizeMood(mood), world.voiceSignature, seed, world.characterName),
    get supported() {
      return SoundPlayer.supported();
    },
    get enabled() {
      return world.voiceEnabled && player.enabled;
    },
    enable: () => setVoice(true),
    disable: () => setVoice(false),
    setVolume: (v) => player.setVolume(v),
    play: (u) => {
      if (world.voiceQuietReason()) return false;
      world.vocalize(u);
      return player.play(u);
    },
    stop: () => {
      player.stop();
      world.vocalize(null);
    },
    quietReason: () => world.voiceQuietReason(),
    onRuntime: (l) =>
      world.onVoice((d) =>
        l(
          d.voiced
            ? `${d.intent.kind}${d.intent.variant ? `:${d.intent.variant}` : ''} → ${d.utterance.kind}`
            : `${d.intent.kind}${d.intent.variant ? `:${d.intent.variant}` : ''} · silent (${d.reason})`,
        ),
      ),
  };
}
