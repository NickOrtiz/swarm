// Sets up Iris's and Void's natural voices on this computer (docs/DESKTOP.md, "Natural voices"):
// a Python environment with the speech model Kokoro. Run once: pnpm voice:setup (about 450 MB).
// Packages are pinned with hashes (desktop/voice/requirements.txt); the models with SHA-256 here.
// Nothing from this lands in the repository or in the app: some of it (phonemizer, espeak-ng) is GPL.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

// The same folder as folder() in desktop/src-tauri/src/voice.rs.
const DATA = process.platform === 'darwin' ? join(homedir(), 'Library/Application Support') : process.env.XDG_DATA_HOME || join(homedir(), '.local/share');
const DIR = process.env.MOTE_VOICE_DIR || join(DATA, 'dev.swarm.mote', 'voice');
const FROM = 'https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.1/';
// Kokoro-82M (Apache-2.0), exported to ONNX.
const MODELS = {
  'kokoro-v1.0.onnx': 'beb0d1848dee9a49da392cc3df26958d46cfa35d321edf434f52949153f0df3a',
  'voices-v1.0.bin': 'bca610b8308e8d99f32e6fe4197e7ec01679264efed0cac9140fe9c29f1fbf7d',
};

// pnpm voice:speed: is this computer fast enough?
if (process.argv.includes('--speed')) {
  if (!existsSync(join(DIR, 'ready'))) {
    console.error('Run this first: pnpm voice:setup');
    process.exit(1);
  }
  execFileSync(join(DIR, 'env/bin/python'), [join(import.meta.dirname, '../desktop/voice/speed.py'), DIR], { stdio: 'inherit' });
  process.exit(0);
}

async function sha(file) {
  const hash = createHash('sha256');
  await pipeline(createReadStream(file), hash);
  return hash.digest('hex');
}
async function model(name, sha256) {
  const dest = join(DIR, 'models', name);
  if (existsSync(dest) && (await sha(dest)) === sha256) return console.log(`ok       ${name} (already there)`);
  const part = `${dest}.part`;
  const res = await fetch(FROM + name);
  if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
  await pipeline(Readable.fromWeb(res.body), createWriteStream(part));
  if ((await sha(part)) !== sha256) {
    rmSync(part);
    throw new Error(`${name}: checksum mismatch, not saved`);
  }
  renameSync(part, dest);
  console.log(`fetched  ${name}`);
}
const uv = (...args) => execFileSync('uv', args, { stdio: ['ignore', 'inherit', 'inherit'] });

try {
  execFileSync('uv', ['--version'], { stdio: 'ignore' });
} catch {
  console.error('This needs uv: brew install uv, or sudo pacman -S uv. Then run it again.');
  process.exit(1);
}
rmSync(join(DIR, 'ready'), { force: true }); // written again at the end: the app looks for it
mkdirSync(join(DIR, 'models'), { recursive: true });
await Promise.all(Object.entries(MODELS).map(([name, hash]) => model(name, hash)));
const python = join(DIR, 'env/bin/python');
if (!existsSync(python)) uv('venv', '--quiet', '--python', '3.11', join(DIR, 'env'));
uv('pip', 'sync', '--quiet', '--python', python, '--require-hashes', '--only-binary', ':all:', join(import.meta.dirname, '../desktop/voice/requirements.txt'));
writeFileSync(join(DIR, 'ready'), 'kokoro-v1.0\n');
console.log(`\nNatural voices are set up in ${DIR}\nMote's menu → Settings… → Natural voices turns them on or off.`);
