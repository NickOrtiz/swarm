/**
 * Opt-in camera (AGENTS.md camera rule). Opens only on an explicit request,
 * shows in the page's indicator, and stops every track at once on stop().
 * Frames stay in this page: nothing here records or uploads.
 */
export interface CameraInfo {
  deviceId: string;
  label: string;
}

export interface OpenCamera {
  readonly video: HTMLVideoElement;
  readonly label: string;
  readonly width: number;
  readonly height: number;
  stop(): void;
}

export async function listCameras(): Promise<CameraInfo[]> {
  const all = await navigator.mediaDevices.enumerateDevices();
  return all.filter((d) => d.kind === 'videoinput').map((d, i) => ({ deviceId: d.deviceId, label: d.label || `Camera ${i + 1}` }));
}

export async function openCamera(opts: { deviceId?: string; width?: number; height?: number } = {}): Promise<OpenCamera> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: {
      ...(opts.deviceId ? { deviceId: { exact: opts.deviceId } } : {}),
      width: { ideal: opts.width ?? 1280 },
      height: { ideal: opts.height ?? 720 },
      frameRate: { ideal: 30 },
    },
  });
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.srcObject = stream;
  await video.play();
  const track = stream.getVideoTracks()[0]!;
  return {
    video,
    label: track.label,
    width: video.videoWidth,
    height: video.videoHeight,
    stop: () => {
      for (const t of stream.getTracks()) t.stop();
      video.srcObject = null;
    },
  };
}
