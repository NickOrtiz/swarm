/**
 * The page side of the desktop shell (the Tauri menu bar app in `desktop/`). Only the companion page
 * uses it, and only when the shell is there; in a browser it does nothing. Mote never knows it is in a
 * window: the shell sees a few plain facts (is the pointer over Mote, is it summoned) and sends a few
 * plain commands (summon, dismiss, privacy stop, wander, voice, captions).
 *
 * The native side owns everything native (windows, the menu bar item, shortcuts, the cursor).
 * Tauri's click-through is all or nothing, so the shell reports the cursor to the page about 30 times a
 * second while Mote is out, and the page answers whether it is over Mote; the window takes clicks only then.
 */

/** What the shell shows in its menu. */
export interface DesktopStatus {
  summoned: boolean;
  /** Privacy stop is on. */
  stopped: boolean;
  wander: boolean;
  voice: boolean;
  /** The running narration shows on screen (answers to questions always do). */
  captions: boolean;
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
  | 'captions-off';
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
];

export type Invoke = (command: string, args?: Record<string, unknown>) => Promise<unknown>;

export class DesktopBridge {
  private over: boolean | null = null;
  private last = '';

  constructor(
    private readonly invoke: Invoke,
    private readonly controls: CompanionControls,
  ) {}

  /** The shell's cursor report (page coordinates): take clicks only while the pointer is over Mote. */
  cursor(x: number, y: number): void {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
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
      default:
        return;
    }
    this.sync();
  }

  /** Tell the shell when what its menu shows has changed (and only then). Once dismissed, clicks pass through. */
  sync(): void {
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
  const bridge = new DesktopBridge(invoke, controls);
  Object.assign(w, {
    __swarmDesktop: { cursor: (x: number, y: number) => bridge.cursor(x, y), command: (name: string) => bridge.command(name) },
  });
  w.setInterval(() => bridge.sync(), 250);
  bridge.sync();
  return bridge;
}
