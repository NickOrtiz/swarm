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

/**
 * Box mode (Linux layer shell, `?surface=box`): the overlay is anchored to the top right, and only as
 * wide as Mote and its controls need, because on Linux most of the overlay's cost grows with its area
 * (docs/spikes/LINUX.md, "Where the CPU goes"). The page still lays out the whole strip (its canvas is
 * the screen's width, anchored right), so nothing moves on screen; the box is a narrower window on it.
 */
export interface SurfaceBox {
  /** The overlay's width now (the page's viewport). */
  viewW(): number;
  /** The whole strip's width (the screen's). */
  screenW(): number;
}
/** Widths snap up to this grid, so small movements don't resize the surface. */
export const BOX_GRID = 64;
/** Room to the left of the leftmost thing that takes clicks, so Mote never reaches the edge mid-stride. */
export const BOX_LEAD = 160;
/** Never narrower than this. */
export const BOX_MIN = 320;
/** Shrink only after the box has been too wide for this long (growing is immediate). */
export const BOX_SHRINK_MS = 1000;

/** The width a right-anchored box needs to hold these rectangles (viewport coordinates), with lead room. */
export function boxWidthFor(rects: InputRect[], viewW: number, screenW: number): number {
  const lefts = rects.filter((r) => Number.isFinite(r.x) && r.w > 0 && r.h > 0).map((r) => r.x);
  if (lefts.length === 0) return Math.min(BOX_MIN, screenW);
  const need = viewW - Math.min(...lefts) + BOX_LEAD;
  return Math.max(Math.min(BOX_MIN, screenW), Math.min(screenW, Math.ceil(need / BOX_GRID) * BOX_GRID));
}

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
  private boxSent: number | null = null;
  private shrinkSince: number | null = null;

  constructor(
    private readonly invoke: Invoke,
    private readonly controls: CompanionControls,
    readonly clicks: ClickThrough = 'cursor',
    private readonly box: SurfaceBox | null = null,
  ) {}

  /**
   * Region mode: call every frame. Sends the input region when it changed (on the grid), at most every
   * REGION_MIN_MS, with a trailing send so the last position is never lost. Dismissed: an empty region.
   */
  frame(now = performance.now()): void {
    if (this.clicks !== 'region') return;
    const summoned = this.controls.status().summoned;
    const raw = summoned ? this.controls.inputRects() : [];
    if (summoned) this.sizeBox(raw, now);
    const rects = snapRects(raw);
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

  /** Box mode: grow the surface at once when Mote or its controls need room, shrink it once they've settled. */
  private sizeBox(rects: InputRect[], now: number): void {
    if (!this.box) return;
    const current = this.boxSent ?? this.box.viewW();
    const want = boxWidthFor(rects, this.box.viewW(), this.box.screenW());
    if (want > current || this.boxSent === null) {
      this.shrinkSince = null;
      if (want !== this.boxSent) this.sendBox(want);
      return;
    }
    if (want >= current) {
      this.shrinkSince = null;
      return;
    }
    this.shrinkSince ??= now;
    if (now - this.shrinkSince >= BOX_SHRINK_MS) {
      this.shrinkSince = null;
      this.sendBox(want);
    }
  }

  private sendBox(width: number): void {
    this.boxSent = width;
    void this.invoke('set_surface_width', { width }).catch(() => undefined);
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
  const params = new URLSearchParams(w.location.search);
  const clicks: ClickThrough = params.get('clicks') === 'region' ? 'region' : 'cursor';
  const box: SurfaceBox | null = params.get('surface') === 'box' ? { viewW: () => w.innerWidth, screenW: () => w.screen.width } : null;
  const bridge = new DesktopBridge(invoke, controls, clicks, box);
  Object.assign(w, {
    __swarmDesktop: { cursor: (x: number, y: number) => bridge.cursor(x, y), command: (name: string) => bridge.command(name) },
  });
  w.setInterval(() => bridge.sync(), 250);
  bridge.sync();
  return bridge;
}
