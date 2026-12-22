/**
 * The page side of the desktop shell (the Tauri menu bar app in `desktop/`). Only the companion page
 * uses it, and only when the shell is there; in a browser it does nothing. Mote never knows it is in a
 * window: the shell sees a few plain facts (is the pointer over Mote, is it summoned) and sends a few
 * plain commands (summon, dismiss, privacy stop, wander, voice, captions, ears). Ears themselves are
 * `./ears.ts`.
 *
 * The native side owns everything native (windows, the menu bar item, shortcuts, the cursor).
 * Click-through has two methods; the shell declares which with `?clicks=` (docs/spikes/LINUX.md, L0):
 * - `cursor` (default; macOS): the window's click-through is all or nothing, so the shell reports the
 *   cursor about 30 times a second while Mote is out, and the page answers whether it is over Mote.
 * - `region` (Wayland): the page reports the rectangles that should take clicks (Mote and its panel),
 *   and the shell makes them the surface's input region. No cursor polling.
 * Mote's code doesn't care which.
 */

export type ClickThrough = 'cursor' | 'region';

/** A rectangle that takes clicks, in page coordinates (CSS px). */
export interface InputRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Input rectangles are rounded outward to this grid, so small movements don't resend them. */
export const REGION_GRID = 8;
/** At most one input-region update per this many ms; a trailing one always follows a burst. */
export const REGION_MIN_MS = 50;

/** Round outward to the grid and drop empty or non-finite rectangles. */
export function snapRects(rects: InputRect[], grid = REGION_GRID): InputRect[] {
  return rects
    .filter((r) => [r.x, r.y, r.w, r.h].every(Number.isFinite) && r.w > 0 && r.h > 0)
    .map((r) => {
      const x0 = Math.floor(r.x / grid) * grid;
      const y0 = Math.floor(r.y / grid) * grid;
      const x1 = Math.ceil((r.x + r.w) / grid) * grid;
      const y1 = Math.ceil((r.y + r.h) / grid) * grid;
      return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    });
}

/** What the shell shows in its menu. */
export interface DesktopStatus {
  summoned: boolean;
  /** Privacy stop is on. */
  stopped: boolean;
  wander: boolean;
  /** Quiet mode: company without initiative or sound. */
  quiet: boolean;
  voice: boolean;
  /** The running narration shows on screen (answers to questions always do). */
  captions: boolean;
  /** Ears: the owner's setting (answer to the name), and whether the microphone is listening now. */
  ears: boolean;
  listening: boolean;
}

/** The companion page's own controls, as the bridge uses them. */
export interface CompanionControls {
  hitTest(x: number, y: number): boolean;
  status(): DesktopStatus;
  summon(): void;
  dismiss(): void;
  privacyStop(): void;
  setWander(on: boolean): void;
  setQuiet(on: boolean): void;
  setVoice(on: boolean): void;
  setCaptions(on: boolean): void;
  setEars(on: boolean): void;
  /** What should take clicks now (region mode): Mote's padded bounds and visible controls. */
  inputRects(): InputRect[];
}

export type DesktopCommand =
  | 'summon'
  | 'dismiss'
  | 'toggle'
  | 'privacy-stop'
  | 'wander-on'
  | 'wander-off'
  | 'quiet-on'
  | 'quiet-off'
  | 'voice-on'
  | 'voice-off'
  | 'captions-on'
  | 'captions-off'
  | 'ears-on'
  | 'ears-off';
export const DESKTOP_COMMANDS: readonly DesktopCommand[] = [
  'summon',
  'dismiss',
  'toggle',
  'privacy-stop',
  'wander-on',
  'wander-off',
  'quiet-on',
  'quiet-off',
  'voice-on',
  'voice-off',
  'captions-on',
  'captions-off',
  'ears-on',
  'ears-off',
];

export type Invoke = (command: string, args?: Record<string, unknown>) => Promise<unknown>;

export class DesktopBridge {
  private over: boolean | null = null;
  private last = '';
  private regionSent = '';
  private regionAt = -Infinity;
  private regionTrailing: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly invoke: Invoke,
    private readonly controls: CompanionControls,
    readonly clicks: ClickThrough = 'cursor',
  ) {}

  /**
   * Region mode: call every frame. Sends the input region when it changed (on the grid), at most every
   * REGION_MIN_MS, with a trailing send so the last position is never lost. Dismissed: an empty region.
   */
  frame(now = performance.now()): void {
    if (this.clicks !== 'region') return;
    const rects = this.controls.status().summoned ? snapRects(this.controls.inputRects()) : [];
    const key = JSON.stringify(rects);
    if (key === this.regionSent) return;
    const wait = this.regionAt + REGION_MIN_MS - now;
    if (wait > 0) {
      this.regionTrailing ??= setTimeout(() => {
        this.regionTrailing = null;
        this.frame(this.regionAt + REGION_MIN_MS);
      }, wait);
      return;
    }
    this.regionSent = key;
    this.regionAt = now;
    void this.invoke('set_input_region', { rects }).catch(() => undefined);
  }

  /** The shell's cursor report (page coordinates): take clicks only while the pointer is over Mote. */
  cursor(x: number, y: number): void {
    if (this.clicks !== 'cursor' || !Number.isFinite(x) || !Number.isFinite(y)) return;
    const over = this.controls.status().summoned && this.controls.hitTest(x, y);
    if (over === this.over) return;
    this.over = over;
    void this.invoke('set_over_mote', { over }).catch(() => undefined);
  }

  /** A command from the menu or a shortcut. Anything unknown is ignored. */
  command(name: string): void {
    const c = this.controls;
    switch (name as DesktopCommand) {
      case 'summon':
        c.summon();
        break;
      case 'dismiss':
        c.dismiss();
        break;
      case 'toggle':
        if (c.status().summoned) c.dismiss();
        else c.summon();
        break;
      case 'privacy-stop':
        c.privacyStop();
        break;
      case 'wander-on':
      case 'wander-off':
        c.setWander(name === 'wander-on');
        break;
      case 'quiet-on':
      case 'quiet-off':
        c.setQuiet(name === 'quiet-on');
        break;
      case 'voice-on':
      case 'voice-off':
        c.setVoice(name === 'voice-on');
        break;
      case 'captions-on':
      case 'captions-off':
        c.setCaptions(name === 'captions-on');
        break;
      case 'ears-on':
      case 'ears-off':
        c.setEars(name === 'ears-on');
        break;
      default:
        return;
    }
    this.sync();
  }

  /** Tell the shell when what its menu shows has changed (and only then). Once dismissed, clicks pass through. */
  sync(): void {
    this.frame();
    const status = this.controls.status();
    if (!status.summoned && this.over) {
      this.over = false;
      void this.invoke('set_over_mote', { over: false }).catch(() => undefined);
    }
    const key = JSON.stringify(status);
    if (key === this.last) return;
    this.last = key;
    void this.invoke('companion_status', { status }).catch(() => undefined);
  }
}

/** Tauri's IPC, when the page runs inside the desktop shell; null in a browser. */
export function tauriInvoke(w: unknown = globalThis): Invoke | null {
  const internals = (w as { __TAURI_INTERNALS__?: { invoke?: Invoke } }).__TAURI_INTERNALS__;
  return typeof internals?.invoke === 'function' ? internals.invoke.bind(internals) : null;
}

/**
 * Connect the companion page to the shell, if there is one: the shell calls `window.__swarmDesktop`
 * (cursor reports and commands), and the page reports its status as it changes. Returns null in a browser.
 */
export function connectDesktop(controls: CompanionControls, w: Window & typeof globalThis = window): DesktopBridge | null {
  const invoke = tauriInvoke(w);
  if (!invoke) return null;
  const clicks: ClickThrough = new URLSearchParams(w.location.search).get('clicks') === 'region' ? 'region' : 'cursor';
  const bridge = new DesktopBridge(invoke, controls, clicks);
  Object.assign(w, {
    __swarmDesktop: { cursor: (x: number, y: number) => bridge.cursor(x, y), command: (name: string) => bridge.command(name) },
  });
  w.setInterval(() => bridge.sync(), 250);
  bridge.sync();
  return bridge;
}
