import type { Utterance } from '../communication/sound';
import { downloadText, h } from '../hosts/browser/dom';
import type { LabControl, LabVoice } from './types';

/**
 * Voice Lab: audition a character's nonverbal voice in isolation. Sound is off
 * until the owner turns it on; every utterance also appears as readable text
 * and as a grain plot, so it is reviewable without sound.
 */
export function mountVoiceLab(voice: LabVoice): { el: HTMLElement; cleanup: () => void } {
  let mood: Record<string, number> = voice.defaultMood(voice.kinds[0]!);
  let kind = voice.kinds[0]!;
  let seed = 1;
  let last: Utterance | null = null;

  const caption = h('p', { class: 'voice-caption', role: 'status', 'aria-live': 'polite' }, 'Pick an intent to hear (or read) it.');
  const msg = h('p', { class: 'msg', role: 'status' });
  const plot = h('canvas', { class: 'voice-plot', width: 320, height: 90, 'aria-hidden': 'true' });

  const soundBox = h('input', { type: 'checkbox', disabled: !voice.supported });
  soundBox.addEventListener('change', async () => {
    if (soundBox.checked) await voice.enable();
    else await voice.disable();
    msg.textContent = soundBox.checked ? 'Voice on (here and in responses). Stop or Esc silences it.' : 'Voice off.';
  });
  const runtimeLog = h('ol', { class: 'log mono', 'aria-label': 'Voice decisions in responses' });
  const offRuntime = voice.onRuntime((line) => {
    runtimeLog.append(h('li', {}, line));
    while (runtimeLog.children.length > 30) runtimeLog.firstElementChild?.remove();
    runtimeLog.scrollTop = runtimeLog.scrollHeight;
  });
  const sync = window.setInterval(() => (soundBox.checked = voice.enabled), 300);
  const volume = h('input', { type: 'range', min: 0, max: 1, step: 0.05, value: 0.5, 'aria-label': 'Voice volume' });
  volume.addEventListener('input', () => voice.setVolume(Number(volume.value)));

  const speak = () => {
    const u = voice.compose(kind, mood, seed);
    last = u;
    drawPlot(plot, u);
    const quiet = voice.quietReason();
    let note = '';
    if (quiet) note = ` (silent: ${quiet})`;
    else if (!voice.enabled) note = ' (sound is off)';
    else voice.play(u); // the body moves with it too
    caption.textContent = `${u.caption}${note}`;
    msg.textContent = `${kind} · seed ${seed} · ${u.grains.length} grains · ${(u.durationMs / 1000).toFixed(2)} s`;
    if (vary.checked) seedInput.value = String((seed = (seed + 1) >>> 0));
  };

  const moodSliders = sliders(voice.moodControls, () => mood, (k, v) => (mood = { ...mood, [k]: v }));
  const sigSliders = sliders(voice.signatureControls, () => voice.getSignature(), (k, v) => voice.setSignature({ ...voice.getSignature(), [k]: v }));

  const seedInput = h('input', { type: 'number', min: 0, step: 1, value: seed, class: 'seed', 'aria-label': 'Voice seed' });
  seedInput.addEventListener('change', () => (seed = Number(seedInput.value) >>> 0));
  const vary = h('input', { type: 'checkbox', checked: true });

  const el = h(
    'section',
    { class: 'lab-section voice-lab' },
    h('h3', {}, 'Voice Lab ', h('span', { class: 'badge mock' }, 'PROPOSAL')),
    h(
      'p',
      { class: 'sub' },
      'Draft nonverbal voice, sung by particle grains; the body moves with each sound. When on, Mote also voices its responses (with cooldowns). Synthesized live: no files, nothing recorded. Silent while the mic is on.',
    ),
    h('label', { class: 'row' }, soundBox, voice.supported ? ' Voice on (off by default; same as V)' : ' Web Audio unavailable'),
    h('div', { class: 'row' }, h('span', {}, 'Volume'), volume, btn('■ Stop sound', () => voice.stop())),
    ...voice.groups.flatMap((g) => [
      h('p', { class: 'sub' }, `${g.label} — loads its default feeling, then speaks`),
      h(
        'div',
        { class: 'grid-buttons' },
        ...g.kinds.map((k) =>
          btn(k, () => {
            kind = k;
            mood = voice.defaultMood(k);
            moodSliders.refresh();
            speak();
          }),
        ),
      ),
    ]),
    caption,
    plot,
    h('p', { class: 'sub' }, 'Feeling'),
    ...moodSliders.rows,
    h('div', { class: 'row' }, btn('▶ Speak again', speak), h('span', {}, 'Seed'), seedInput),
    h('label', { class: 'row' }, vary, ' New seed each time (off: exact replay)'),
    h('p', { class: 'sub' }, 'Voice signature (what stays the same)'),
    ...sigSliders.rows,
    h(
      'div',
      { class: 'grid-buttons' },
      btn('Save voice', () => {
        voice.saveSignature();
        msg.textContent = 'Voice saved locally (draft, not approved).';
      }),
      btn('Reset voice', () => {
        voice.resetSignature();
        sigSliders.refresh();
        msg.textContent = 'Voice reset to the default draft.';
      }),
      btn('Export voice JSON', () => downloadText('mote-voice.json', voice.exportJson())),
      btn('Replay last', () => last && voice.enabled && !voice.quietReason() && voice.play(last)),
    ),
    msg,
    h('p', { class: 'sub' }, 'In responses: what was voiced, and why other moments stayed silent'),
    runtimeLog,
  );
  drawPlot(plot, null);
  return {
    el,
    cleanup: () => {
      voice.stop();
      offRuntime();
      clearInterval(sync);
    },
  };
}

function sliders(controls: ReadonlyArray<LabControl>, get: () => Record<string, number>, set: (k: string, v: number) => void) {
  const items = controls.map((c) => {
    const id = `voice-${c.key}`;
    const out = h('output', { for: id, class: 'mono' });
    const input = h('input', { id, type: 'range', min: c.min, max: c.max, step: c.step, 'aria-describedby': `${id}-hint` });
    input.addEventListener('input', () => {
      set(c.key, Number(input.value));
      out.value = fmt(Number(input.value));
    });
    const row = h('div', { class: 'slider' }, h('label', { for: id }, c.label), input, out, h('small', { id: `${id}-hint` }, c.hint));
    return { c, input, out, row };
  });
  const refresh = () => {
    const v = get();
    for (const { c, input, out } of items) {
      input.value = String(v[c.key]);
      out.value = fmt(Number(v[c.key]));
    }
  };
  refresh();
  return { rows: items.map((i) => i.row), refresh };
}

/** Time → pitch scatter of the grains: a silent view of the voice. */
function drawPlot(canvas: HTMLCanvasElement, u: Utterance | null): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const { width: w, height: hgt } = canvas;
  ctx.clearRect(0, 0, w, hgt);
  ctx.fillStyle = 'rgba(255,255,255,0.04)';
  ctx.fillRect(0, 0, w, hgt);
  if (!u || !u.grains.length) return;
  const span = Math.max(400, u.durationMs);
  const lo = Math.log2(150);
  const hi = Math.log2(6000);
  for (const g of u.grains) {
    const x = (g.atMs / span) * w;
    const y = hgt - ((Math.log2(g.hz) - lo) / (hi - lo)) * hgt;
    ctx.globalAlpha = Math.min(1, 0.25 + g.gain * 1.5);
    ctx.fillStyle = g.wave === 'noise' ? '#e9a3dd' : '#73eac5';
    const len = Math.max(1.5, (g.durMs / span) * w);
    ctx.fillRect(x, y - 1, g.wave === 'noise' ? 2 : len, 2);
  }
  ctx.globalAlpha = 1;
}

function btn(label: string, onclick: () => void): HTMLButtonElement {
  return h('button', { type: 'button', onclick }, label);
}

function fmt(v: number): string {
  return Number.isInteger(v) ? String(v) : v.toFixed(2);
}
