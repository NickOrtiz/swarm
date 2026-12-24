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

import type { DesktopEnvironment, Rect } from '../../spatial/environment';
import { fromMacWindowList, type MacOverlay, type MacWindowList } from './environment/macos';
import { fromHyprland, type HyprClient, type HyprMonitor, type HyprOverlay, type HyprQueries } from './environment/hyprland';
import { OpaqueIds } from './environment/ids';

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
  /** Perching on window edges (M9.2): the page then asks the shell for window rectangles while Mote is out. */
  perch: boolean;
  voice: boolean;
  /** Iris and Void speak with the natural voices, where those are set up. */
  natural: boolean;
  /** The running narration shows on screen (answers to questions always do). */
  captions: boolean;
  /** The row of buttons above Mote shows. */
  buttons: boolean;
  /** Ears: the owner's setting (answer to the name), and whether the microphone is listening now. */
  ears: boolean;
  listening: boolean;
}

/** The companion page's own controls, as the bridge uses them. */
export interface CompanionControls {
  hitTest(x: number, y: number): boolean;
  status(): DesktopStatus;
  summon(): void;
  /** Summon with the Ask box open. */
  ask(): void;
  dismiss(): void;
  privacyStop(): void;
  setWander(on: boolean): void;
  setQuiet(on: boolean): void;
  setPerch(on: boolean): void;
  /** The desktop as plain rectangles (from the shell's window list), or null when it stops. */
  setEnvironment(env: DesktopEnvironment | null): void;
  setVoice(on: boolean): void;
  setNatural(on: boolean): void;
  setCaptions(on: boolean): void;
  setButtons(on: boolean): void;
  setEars(on: boolean): void;
  /** Forget what it remembers about time with the owner (M9.5). */
  forgetMemory(): void;
  /** The notes folder, or something in it, changed. */
  notesChanged(): void;
  /** Reminders came due (unchecked data from the shell). `shared`: they may be told on another device. */
  remindersDue(raw: unknown, shared: boolean): void;
  /** Something happened in another program the owner lets Mote hear from (unchecked data). */
  contextEvent(raw: unknown): void;
  /** Which paired devices there are, and whether they can be reached (unchecked, once a second while on). */
  travelState(raw: unknown): void;
  /** Something another paired device said (its signature checked by the shell; the rest unchecked). */
  travelMessage(from: unknown, raw: unknown): void;
  /** What should take clicks now (region mode): Mote's padded bounds and visible controls. */
  inputRects(): InputRect[];
}

export type DesktopCommand =
  | 'summon'
  | 'ask'
  | 'dismiss'
  | 'toggle'
  | 'privacy-stop'
  | 'wander-on'
  | 'wander-off'
  | 'quiet-on'
  | 'quiet-off'
  | 'perch-on'
  | 'perch-off'
  | 'voice-on'
  | 'voice-off'
  | 'natural-on'
  | 'natural-off'
  | 'captions-on'
  | 'captions-off'
  | 'buttons-on'
  | 'buttons-off'
  | 'ears-on'
  | 'ears-off'
  | 'forget-memory';
export const DESKTOP_COMMANDS: readonly DesktopCommand[] = [
  'summon',
  'ask',
  'dismiss',
  'toggle',
  'privacy-stop',
  'wander-on',
  'wander-off',
  'quiet-on',
  'quiet-off',
  'perch-on',
  'perch-off',
  'voice-on',
  'voice-off',
  'natural-on',
  'natural-off',
  'captions-on',
  'captions-off',
  'buttons-on',
  'buttons-off',
  'ears-on',
  'ears-off',
  'forget-memory',
];

export type Invoke = (command: string, args?: Record<string, unknown>) => Promise<unknown>;

export class DesktopBridge {
  private over: boolean | null = null;
  private last = '';
  private regionSent = '';
  private regionAt = -Infinity;
  private regionTrailing: ReturnType<typeof setTimeout> | null = null;
  private watching = false;
  private readonly envIds = new OpaqueIds('w');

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

  /**
   * The shell's window list (macOS helper: rectangles and layers only, no titles or app names), with
   * where the overlay sits. Checked field by field; anything malformed is dropped. Ignored unless watching.
   */
  environment(raw: unknown): void {
    if (!this.watching) return;
    if ((raw as { kind?: unknown } | null)?.kind === 'hyprland') {
      const hypr = parseHyprEnvironment(raw);
      if (hypr) this.controls.setEnvironment(fromHyprland(hypr.queries, hypr.overlay, this.envIds));
      return;
    }
    const parsed = parseMacEnvironment(raw);
    if (parsed) this.controls.setEnvironment(fromMacWindowList(parsed.list, parsed.overlay, this.envIds));
  }

  /** A command from the menu or a shortcut. Anything unknown is ignored. */
  command(name: string): void {
    const c = this.controls;
    switch (name as DesktopCommand) {
      case 'summon':
        c.summon();
        break;
      case 'ask':
        c.ask();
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
      case 'perch-on':
      case 'perch-off':
        c.setPerch(name === 'perch-on');
        break;
      case 'voice-on':
      case 'voice-off':
        c.setVoice(name === 'voice-on');
        break;
      case 'natural-on':
      case 'natural-off':
        c.setNatural(name === 'natural-on');
        break;
      case 'captions-on':
      case 'captions-off':
        c.setCaptions(name === 'captions-on');
        break;
      case 'buttons-on':
      case 'buttons-off':
        c.setButtons(name === 'buttons-on');
        break;
      case 'ears-on':
      case 'ears-off':
        c.setEars(name === 'ears-on');
        break;
      case 'forget-memory':
        c.forgetMemory();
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
    // Window rectangles only while they're needed: perching on, Mote out, no privacy stop.
    const watch = status.perch && status.summoned && !status.stopped;
    if (watch !== this.watching) {
      this.watching = watch;
      void this.invoke('environment_watch', { on: watch }).catch(() => undefined);
      if (!watch) this.controls.setEnvironment(null);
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
    __swarmDesktop: {
      cursor: (x: number, y: number) => bridge.cursor(x, y),
      command: (name: string) => bridge.command(name),
      environment: (raw: unknown) => bridge.environment(raw),
      notesChanged: () => controls.notesChanged(),
      remindersDue: (raw: unknown, shared?: unknown) => controls.remindersDue(raw, shared === true),
      contextEvent: (raw: unknown) => controls.contextEvent(raw),
      travel: (raw: unknown) => controls.travelState(raw),
      travelMessage: (from: unknown, raw: unknown) => controls.travelMessage(from, raw),
    },
  });
  w.setInterval(() => bridge.sync(), 250);
  bridge.sync();
  return bridge;
}

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 1e6;
function rect(v: unknown): Rect | null {
  const r = v as Record<string, unknown> | null;
  if (!r || !num(r.x) || !num(r.y) || !num(r.w) || !num(r.h) || r.w < 0 || r.h < 0) return null;
  return { x: r.x, y: r.y, w: r.w, h: r.h };
}

/** The shell's environment message, rebuilt from known numeric fields only (at most 16 displays, 300 windows). */
export function parseMacEnvironment(raw: unknown): { list: MacWindowList; overlay: MacOverlay } | null {
  const m = raw as Record<string, unknown> | null;
  if (!m || typeof m !== 'object') return null;
  const o = m.overlay as Record<string, unknown> | undefined;
  const origin = o?.origin as Record<string, unknown> | undefined;
  const size = o?.size as Record<string, unknown> | undefined;
  if (!origin || !size || !num(origin.x) || !num(origin.y) || !num(size.w) || !num(size.h)) return null;
  if (!Array.isArray(m.displays) || !Array.isArray(m.windows)) return null;
  const displays = m.displays.slice(0, 16).map(rect);
  if (displays.some((d) => !d)) return null;
  const windows: MacWindowList['windows'] = [];
  for (const w of m.windows.slice(0, 300)) {
    const v = w as Record<string, unknown> | null;
    const r = rect(v?.rect);
    // Layers and window numbers are integers that can be large (macOS uses 2147483630 for some overlays).
    if (!v || !r || !Number.isSafeInteger(v.layer)) return null;
    windows.push({ ...(Number.isSafeInteger(v.id) ? { id: v.id as number } : {}), layer: v.layer as number, rect: r });
  }
  const workAreas = Array.isArray(o!.workAreas) ? o!.workAreas.slice(0, 16).map(rect) : null;
  return {
    list: { displays: displays as Rect[], windows },
    overlay: { origin: { x: origin.x, y: origin.y }, size: { w: size.w, h: size.h }, ...(workAreas && workAreas.every(Boolean) ? { workAreas: workAreas as Rect[] } : {}) },
  };
}

const int = (v: unknown): v is number => Number.isSafeInteger(v);
const pair = (v: unknown): [number, number] | null => (Array.isArray(v) && v.length === 2 && num(v[0]) && num(v[1]) ? [v[0], v[1]] : null);

/**
 * The shell's Hyprland message (desktop/src-tauri/src/hyprland.rs: query results with numbers, flags,
 * window addresses and connector names only), checked field by field. Anything malformed drops the whole
 * message; a malformed window drops just that window. At most 16 monitors and 300 windows.
 */
export function parseHyprEnvironment(raw: unknown): { queries: HyprQueries; overlay: HyprOverlay } | null {
  const m = raw as Record<string, unknown> | null;
  if (!m || m.kind !== 'hyprland' || !Array.isArray(m.monitors) || !Array.isArray(m.clients)) return null;
  const monitors: HyprMonitor[] = [];
  for (const v of m.monitors.slice(0, 16) as Array<Record<string, unknown> | null>) {
    const ws = v?.activeWorkspace as Record<string, unknown> | undefined;
    if (!v || !int(v.id) || typeof v.name !== 'string' || !/^[A-Za-z0-9-]{1,32}$/.test(v.name)) return null;
    if (![v.x, v.y, v.width, v.height, v.scale].every(num) || (v.scale as number) <= 0 || !int(ws?.id)) return null;
    const reserved = Array.isArray(v.reserved) && v.reserved.length === 4 && v.reserved.every(num) ? (v.reserved as [number, number, number, number]) : null;
    monitors.push({
      id: v.id, name: v.name, x: v.x as number, y: v.y as number, width: v.width as number, height: v.height as number,
      scale: v.scale as number, focused: v.focused === true, activeWorkspace: { id: ws!.id as number, name: '' }, reserved,
    });
  }
  const clients: HyprClient[] = [];
  for (const v of m.clients.slice(0, 300) as Array<Record<string, unknown> | null>) {
    const ws = v?.workspace as Record<string, unknown> | undefined;
    const at = pair(v?.at);
    const size = pair(v?.size);
    if (!v || typeof v.address !== 'string' || !/^0x[0-9a-fA-F]{1,16}$/.test(v.address) || !at || !size) continue;
    if (!int(ws?.id) || !int(v.monitor) || !int(v.fullscreen) || !int(v.focusHistoryID)) continue;
    clients.push({
      address: v.address, mapped: v.mapped === true, hidden: v.hidden === true, at, size,
      workspace: { id: ws!.id as number, name: '' }, floating: v.floating === true, monitor: v.monitor,
      fullscreen: v.fullscreen, focusHistoryID: v.focusHistoryID,
    });
  }
  if (!monitors.length) return null;
  const o = m.overlay as Record<string, unknown> | null | undefined;
  const place = o && [o.x, o.y, o.w, o.h].every(num) && (o.w as number) > 0 && (o.h as number) > 0 ? { x: o.x as number, y: o.y as number, w: o.w as number, h: o.h as number } : undefined;
  const fallback = monitors.find((x) => x.focused) ?? monitors[0]!;
  const monitor = o && typeof o.monitor === 'string' && monitors.some((x) => x.name === o.monitor) ? o.monitor : fallback.name;
  const active = (m.activeWindow as Record<string, unknown> | null | undefined)?.address;
  return {
    queries: { monitors, clients, activeWindow: typeof active === 'string' && /^0x[0-9a-fA-F]{1,16}$/.test(active) ? { address: active } : {} },
    overlay: { monitor, ...(place ? { place } : {}) },
  };
}
