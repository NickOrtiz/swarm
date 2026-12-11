// Fetches the vision models the Stage uses and copies MediaPipe's WASM runtime next to them,
// so nothing is loaded from a CDN at runtime. Run once: pnpm vision:setup
// Files land in public/vision/ (git-ignored). Downloads are checked against pinned SHA-256 hashes.
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const OUT = join(process.cwd(), 'public', 'vision');
// Google MediaPipe models (Apache-2.0), pinned to version 1 of each.
const MODELS = [
  {
    file: 'pose_landmarker_lite.task',
    url: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task',
    sha256: '59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a',
  },
  {
    file: 'selfie_segmenter.tflite',
    url: 'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/1/selfie_segmenter.tflite',
    sha256: '191ac9529ae506ee0beefa6b2c945a172dab9d07d1e802a290a4e4038226658b',
  },
  {
    file: 'hand_landmarker.task',
    url: 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
    sha256: 'fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1',
  },
];

const sha = (buf) => createHash('sha256').update(buf).digest('hex');
mkdirSync(join(OUT, 'models'), { recursive: true });

for (const m of MODELS) {
  const dest = join(OUT, 'models', m.file);
  if (existsSync(dest) && sha(readFileSync(dest)) === m.sha256) {
    console.log(`ok      ${m.file} (already present)`);
    continue;
  }
  const res = await fetch(m.url);
  if (!res.ok) throw new Error(`${m.file}: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (sha(buf) !== m.sha256) throw new Error(`${m.file}: checksum mismatch, not saved`);
  writeFileSync(dest, buf);
  console.log(`fetched ${m.file} (${(buf.length / 1e6).toFixed(1)} MB)`);
}

cpSync(join(process.cwd(), 'node_modules', '@mediapipe', 'tasks-vision', 'wasm'), join(OUT, 'wasm'), { recursive: true });
console.log('copied  MediaPipe WASM runtime');
