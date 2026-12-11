import { downloadText, h } from '../hosts/browser/dom';
import {
  HAND_GESTURES,
  HAND_TOUCH,
  newRecording,
  recordFrame,
  TOUCH_LABEL_HINTS,
  TOUCH_LABELS,
  type HandTouchEvent,
  type PersonPose,
  type SpatialPose,
  type TouchLabel,
  type TouchReadout,
  type TouchTake,
} from '../spatial';
import type { Frame } from './compositor';

/**
 * Touch check (J) on the Stage: why touch is or isn't happening, live, plus a recorder for
 * labelled takes of the numbers touch receives (docs/SPATIAL.md, Touch → readout and recorder).
 *
 * The recorder keeps hand and body points (numbers) in memory only while the owner records,
 * and writes them only when they press Save (a file download). No images, no video. Esc
 * (privacy stop) stops a recording and drops the take in progress.
 */
const MAX_TAKE_MS = 60_000;

export class TouchLab {
  readonly panel = h('div', { class: 'touch-lab mono', role: 'region', 'aria-label': 'Touch check' });
  private readonly text = h('pre', { class: 'touch-readout', 'aria-live': 'off' });
  private readonly label = h('select', { 'aria-label': 'What this take is' }) as HTMLSelectElement;
  private readonly hint = h('div', { class: 'touch-hint' });
  private readonly recBtn = h('button', { type: 'button', onclick: () => this.toggleRecording() });
  private readonly saveBtn = h('button', { type: 'button', onclick: () => this.save() }, 'Save takes');
  private readonly dropBtn = h('button', { type: 'button', onclick: () => this.discard() }, 'Discard takes');
  private readonly status = h('div', { class: 'touch-status' });
  /** Outline of where a palm counts as on the body, and the palm itself. */
  readonly overlay = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  private readonly ring = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
  private readonly dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
  private readonly takes: TouchTake[] = [];
  private take: (TouchTake & { started: number }) | null = null;
  open = false;
  /** Called whenever recording starts or stops (the host updates its camera indicator). */
  onChange: () => void = () => {};

  constructor(private readonly aspect: () => number) {
    this.label.append(...TOUCH_LABELS.map((l) => h('option', { value: l }, l)));
    this.label.addEventListener('change', () => this.refresh());
    this.panel.append(
      h('div', { class: 'touch-title' }, 'Touch check (J hides)'),
      this.text,
      h('div', { class: 'touch-rec' }, h('label', {}, 'Take: ', this.label), this.recBtn),
      this.hint,
      h('div', { class: 'touch-rec' }, this.saveBtn, this.dropBtn),
      this.status,
    );
    this.overlay.classList.add('touch-overlay');
    this.overlay.setAttribute('aria-hidden', 'true');
    this.ring.setAttribute('class', 'touch-ring');
    this.dot.setAttribute('class', 'touch-palm');
    this.dot.setAttribute('r', '7');
    this.overlay.append(this.ring, this.dot);
    this.setOpen(false);
  }

  get recording(): boolean {
    return this.take !== null;
  }

  setOpen(on: boolean): void {
    this.open = on;
    this.panel.hidden = !on;
    this.refresh();
  }

  toggleRecording(): void {
    if (this.take) this.stopRecording(false);
    else {
      this.take = { label: this.label.value as TouchLabel, aspect: this.aspect(), frames: [], started: performance.now() };
      if (!this.open) this.setOpen(true);
    }
    this.refresh();
  }

  /** Stop recording; `drop` throws the take in progress away (privacy stop). */
  stopRecording(drop: boolean): void {
    const t = this.take;
    this.take = null;
    if (t && !drop && t.frames.length) this.takes.push({ label: t.label, aspect: t.aspect, frames: t.frames });
    this.refresh();
  }

  /** One vision frame, exactly as touch received it (only kept while recording). */
  frame(t: number, char: SpatialPose, person: PersonPose | null, events: readonly HandTouchEvent[]): void {
    if (!this.take) return;
    this.take.frames.push(recordFrame(t, char, person, events));
    if (performance.now() - this.take.started > MAX_TAKE_MS) this.stopRecording(false);
  }

  save(): void {
    if (this.take) this.stopRecording(false);
    if (!this.takes.length) return;
    const rec = newRecording(this.takes);
    downloadText(`swarm-touch-${rec.date}.json`, JSON.stringify(rec));
    this.lastSaved = `${this.takes.length} take(s) saved to your downloads`;
    this.takes.length = 0;
    this.refresh();
  }

  discard(): void {
    this.stopRecording(true);
    this.takes.length = 0;
    this.lastSaved = '';
    this.refresh();
  }

  private lastSaved = '';

  private refresh(): void {
    this.onChange();
    const n = this.takes.length;
    this.recBtn.textContent = this.take ? 'Stop take (N)' : 'Record take (N)';
    this.hint.textContent = TOUCH_LABEL_HINTS[this.label.value as TouchLabel] ?? '';
    this.saveBtn.toggleAttribute('disabled', !n && !this.take);
    this.dropBtn.toggleAttribute('disabled', !n && !this.take);
    this.status.textContent = this.take
      ? `● recording "${this.take.label}": hand and body points only, no video`
      : `${n} take(s) kept in memory until saved or discarded${this.lastSaved ? ` · ${this.lastSaved}` : ''}`;
  }

  /** Update the readout and outline (each frame while open). */
  render(r: TouchReadout, now: number, frame: Frame | null, pose: SpatialPose, clean: boolean): void {
    const show = this.open && !clean;
    this.overlay.style.display = show && frame ? 'block' : 'none';
    if (this.take) this.status.textContent = `● recording "${this.take.label}" ${((now - this.take.started) / 1000).toFixed(1)} s: hand and body points only, no video`;
    if (!show) return;
    this.text.textContent = readoutText(r, now);
    if (!frame) return;
    // Where a palm counts as on the body: onBody character radii around the centre.
    const cx = frame.x + pose.x * frame.w;
    const cy = frame.y + pose.y * frame.h;
    this.ring.setAttribute('cx', cx.toFixed(1));
    this.ring.setAttribute('cy', cy.toFixed(1));
    this.ring.setAttribute('r', ((HAND_TOUCH.onBody * pose.size * frame.w) / 2).toFixed(1));
    this.ring.classList.toggle('on', !!r.hand && r.hand.distance < HAND_TOUCH.onBody);
    const p = r.hand?.palm;
    this.dot.style.display = p ? 'block' : 'none';
    if (p) {
      this.dot.setAttribute('cx', (frame.x + p.x * frame.w).toFixed(1));
      this.dot.setAttribute('cy', (frame.y + p.y * frame.h).toFixed(1));
    }
  }
}

const tick = (ok: boolean) => (ok ? '✓' : '✗');

/** The readout as text: each pet condition, its number, and whether it holds (not by colour alone). */
export function readoutText(r: TouchReadout, now: number): string {
  const lines: string[] = [];
  const poke = r.lastPoke === null ? 'none yet' : `${((now - r.lastPoke) / 1000).toFixed(1)} s ago`;
  if (r.blocked) {
    const why = { off: 'touch is off (T)', tracking: 'not tracking you well', crossing: 'Mote is crossing behind you', behind: 'Mote is behind you (F / G to bring it out)' }[r.blocked];
    return `touch paused: ${why}\nlast poke: ${poke}`;
  }
  if (r.state === 'hold') return `holding (open your hand to let go)\nlast poke: ${poke}`;
  const hd = r.hand;
  if (!hd) return `no hand seen near Mote\nlast poke: ${poke}`;
  const min = HAND_GESTURES.petMin ?? 0;
  const max = HAND_GESTURES.petMax ?? Infinity;
  const after = HAND_GESTURES.petAfter ?? 0;
  const onBody = hd.distance < HAND_TOUCH.onBody;
  const moving = hd.span >= HAND_TOUCH.strokeSpan;
  const inBand = hd.speed >= min && hd.speed <= max;
  lines.push(`palm on body    ${hd.distance.toFixed(2)} r     ${tick(onBody)} (within ${HAND_TOUCH.onBody})`);
  lines.push(`moving enough   ${hd.span.toFixed(2)} r     ${tick(moving)} (${HAND_TOUCH.strokeSpan}+ in ${HAND_TOUCH.strokeWindowMs / 1000} s)`);
  lines.push(`stroke speed    ${hd.speed.toFixed(1).padStart(4)} r/s  ${tick(inBand)} (${min}–${max})${hd.speed > max ? ' too fast' : hd.speed < min ? ' too slow' : ''}`);
  lines.push(`stroking for    ${String(Math.round(hd.strokingMs)).padStart(4)} ms   ${tick(hd.strokingMs >= after)} (pet at ${after})`);
  lines.push(`hand            ${hd.grip ?? 'shape unknown'} · seen ${(hd.confidence * 100).toFixed(0)}%`);
  const verdict =
    r.state === 'pet' ? 'PETTING' : !onBody ? 'move your palm onto Mote' : !moving ? 'stroke back and forth' : !inBand ? (hd.speed > max ? 'slower or smaller strokes' : 'stroke a little faster') : 'keep stroking…';
  lines.push(`→ ${verdict}`);
  lines.push(`last poke: ${poke}`);
  return lines.join('\n');
}
