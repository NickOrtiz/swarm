import { bandPowers, rmsOf, type AudioFrame, type AudioSource } from '../../perception/audio';

/**
 * Opt-in microphone / line input via getUserMedia + Web Audio AnalyserNode.
 *
 * Privacy: the stream feeds an analyser only. It is never connected to the
 * speakers, recorded, stored or sent anywhere. stop() ends every track
 * immediately (the browser's own mic indicator turns off).
 */
export class MicrophoneSource implements AudioSource {
  readonly kind = 'microphone' as const;
  readonly mock = false;
  ended = false;
  private readonly bins: Float32Array<ArrayBuffer>;
  private readonly samples: Float32Array<ArrayBuffer>;
  private readonly binHz: number;

  private constructor(
    readonly label: string,
    private readonly stream: MediaStream,
    private readonly ctx: AudioContext,
    private readonly node: MediaStreamAudioSourceNode,
    private readonly analyser: AnalyserNode,
  ) {
    this.bins = new Float32Array(analyser.frequencyBinCount);
    this.samples = new Float32Array(analyser.fftSize);
    this.binHz = ctx.sampleRate / analyser.fftSize;
    for (const track of stream.getAudioTracks()) track.addEventListener('ended', () => (this.ended = true));
  }

  static async open(deviceId?: string): Promise<MicrophoneSource> {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('Microphone input is not available in this browser.');
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
        // Music, not calls: keep the raw signal.
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
      video: false,
    });
    const ctx = new AudioContext();
    const node = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0.2;
    node.connect(analyser); // analyser only — not connected to ctx.destination
    if (ctx.state === 'suspended') await ctx.resume();
    const label = stream.getAudioTracks()[0]?.label || 'Microphone';
    return new MicrophoneSource(label, stream, ctx, node, analyser);
  }

  read(): AudioFrame | null {
    if (this.ended) return null;
    this.analyser.getFloatFrequencyData(this.bins);
    this.analyser.getFloatTimeDomainData(this.samples);
    return { rms: rmsOf(this.samples), ...bandPowers(this.bins, this.binHz) };
  }

  stop(): void {
    if (this.ended && this.stream.getTracks().every((t) => t.readyState === 'ended')) return;
    this.ended = true;
    for (const t of this.stream.getTracks()) t.stop();
    this.node.disconnect();
    void this.ctx.close().catch(() => undefined);
  }
}

/** Audio inputs (labels are only available after permission has been granted once). */
export async function listAudioInputs(): Promise<Array<{ deviceId: string; label: string }>> {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices
    .filter((d) => d.kind === 'audioinput')
    .map((d, i) => ({ deviceId: d.deviceId, label: d.label || `Input ${i + 1}` }));
}
