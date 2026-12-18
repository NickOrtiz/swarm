/**
 * The desktop environment, normalised (docs/spikes/LINUX.md, "The normalised environment"; M9.2).
 *
 * What every desktop adapter (macOS window list, Hyprland IPC, later others) reduces its platform's
 * view to: plain rectangles and flags in the overlay's own coordinates (logical pixels, origin at the
 * overlay's top-left, y down). No platform handles, no window titles, no app names: at most an
 * opt-in app *category* (COMPANIONSHIP.md item 34). Behaviours read this and the adapter's declared
 * capabilities, never platform names, so they work on every platform and, later, the camera Stage.
 *
 * Shared code: no DOM, no platform imports.
 */

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Opt-in, mapped locally from a list the owner edits; never stored or sent (COMPANIONSHIP item 34). */
export type AppCategory = 'editor' | 'terminal' | 'browser' | 'notes' | 'media' | 'other';
export const APP_CATEGORIES: readonly AppCategory[] = ['editor', 'terminal', 'browser', 'notes', 'media', 'other'];

/** A display, in overlay coordinates (other displays may be off the overlay: negative or beyond it). */
export interface EnvMonitor {
  /** Opaque, stable for the session. */
  id: string;
  rect: Rect;
  /** The part not taken by bars and docks. */
  workArea: Rect;
  focused: boolean;
}

/**
 * Something on screen Mote can stand on, hide behind or step aside for (on the desktop, a visible window;
 * Mote never knows it is one: COMPANIONSHIP item 35).
 */
export interface Occluder {
  /** Opaque, stable for the session (never the platform's own handle). */
  id: string;
  rect: Rect;
  /** Stacking: 0 is frontmost. */
  z: number;
  floating: boolean;
  fullscreen: boolean;
  focused: boolean;
  /** Only when the owner turned app categories on. */
  category?: AppCategory;
}

/** What an adapter can tell; behaviours check these, never the platform. */
export interface EnvCapabilities {
  /** 'pushed': the platform reports changes (Hyprland events); 'polled': the adapter re-reads (macOS). */
  updates: 'pushed' | 'polled';
  /** Which window has focus is known (macOS: not without extra permissions). */
  focus: boolean;
  /** Fullscreen is reported exactly, or guessed from a window covering a display. */
  fullscreen: 'exact' | 'guessed';
  /** Workspaces are known. */
  workspaces: boolean;
  /** App categories are available (and turned on by the owner). */
  appCategory: boolean;
}

export interface DesktopEnvironment {
  /** The overlay's own size: the space every rect is in. */
  surface: { w: number; h: number };
  monitors: EnvMonitor[];
  /** Visible ones only (on the desktop: windows on the workspace each monitor shows), frontmost first. */
  occluders: Occluder[];
  /** Opaque id of the focused monitor's workspace, or null when unknown. */
  workspace: string | null;
  context: {
    /** Some visible window is fullscreen: go quiet or step aside. */
    fullscreen: boolean;
    /** The session is locked (Mote should be away). */
    locked: boolean;
    /** The owner is idle. */
    away: boolean;
    /** The focused window's category, when known and turned on. */
    category?: AppCategory;
  };
  capabilities: EnvCapabilities;
}

export type EnvironmentEvent =
  | { type: 'surface.changed' }
  | { type: 'occluder.added'; id: string }
  | { type: 'occluder.removed'; id: string }
  | { type: 'occluder.moved'; id: string; from: Rect; to: Rect }
  | { type: 'occluder.focused'; id: string | null }
  | { type: 'workspace.changed'; workspace: string | null }
  | { type: 'context.changed'; context: DesktopEnvironment['context'] };

const sameRect = (a: Rect, b: Rect, tolerance = 0.5) =>
  Math.abs(a.x - b.x) <= tolerance && Math.abs(a.y - b.y) <= tolerance && Math.abs(a.w - b.w) <= tolerance && Math.abs(a.h - b.h) <= tolerance;

/**
 * Events between two snapshots, in a fixed order (surface, workspace, removed, added, moved, focus,
 * context). Both kinds of adapter produce snapshots: a polled one each poll, a pushed one after
 * re-querying what an event touched; this turns either into the same events.
 */
export function diffEnvironment(prev: DesktopEnvironment | null, next: DesktopEnvironment): EnvironmentEvent[] {
  const out: EnvironmentEvent[] = [];
  if (!prev) {
    out.push({ type: 'surface.changed' });
    for (const w of next.occluders) out.push({ type: 'occluder.added', id: w.id });
    out.push({ type: 'occluder.focused', id: next.occluders.find((w) => w.focused)?.id ?? null });
    out.push({ type: 'context.changed', context: next.context });
    return out;
  }
  if (
    prev.surface.w !== next.surface.w ||
    prev.surface.h !== next.surface.h ||
    prev.monitors.length !== next.monitors.length ||
    prev.monitors.some((m, i) => m.id !== next.monitors[i]!.id || !sameRect(m.rect, next.monitors[i]!.rect) || !sameRect(m.workArea, next.monitors[i]!.workArea))
  ) {
    out.push({ type: 'surface.changed' });
  }
  if (prev.workspace !== next.workspace) out.push({ type: 'workspace.changed', workspace: next.workspace });
  const before = new Map(prev.occluders.map((w) => [w.id, w]));
  const after = new Map(next.occluders.map((w) => [w.id, w]));
  for (const w of prev.occluders) if (!after.has(w.id)) out.push({ type: 'occluder.removed', id: w.id });
  for (const w of next.occluders) if (!before.has(w.id)) out.push({ type: 'occluder.added', id: w.id });
  for (const w of next.occluders) {
    const was = before.get(w.id);
    if (was && !sameRect(was.rect, w.rect)) out.push({ type: 'occluder.moved', id: w.id, from: was.rect, to: w.rect });
  }
  const focusedBefore = prev.occluders.find((w) => w.focused)?.id ?? null;
  const focusedAfter = next.occluders.find((w) => w.focused)?.id ?? null;
  if (focusedBefore !== focusedAfter) out.push({ type: 'occluder.focused', id: focusedAfter });
  const c0 = prev.context;
  const c1 = next.context;
  if (c0.fullscreen !== c1.fullscreen || c0.locked !== c1.locked || c0.away !== c1.away || c0.category !== c1.category) {
    out.push({ type: 'context.changed', context: c1 });
  }
  return out;
}

/** A stretch of an occluder's top edge that Mote could stand on: nothing in front covers it. */
export interface Perch {
  occluderId: string;
  y: number;
  x0: number;
  x1: number;
}

/**
 * Perchable stretches of window top edges (anchors for M9.2): visible on the overlay, not covered by a
 * window in front, at least `minWidth` wide. Frontmost windows first.
 */
export function perches(env: DesktopEnvironment, minWidth = 60): Perch[] {
  const out: Perch[] = [];
  const front = [...env.occluders].sort((a, b) => a.z - b.z);
  front.forEach((w, i) => {
    const y = w.rect.y;
    if (y < 0 || y > env.surface.h) return;
    let spans: Array<[number, number]> = [[Math.max(0, w.rect.x), Math.min(env.surface.w, w.rect.x + w.rect.w)]];
    for (const above of front.slice(0, i)) {
      const r = above.rect;
      // A window in front hides the edge where it spans the edge's height (with a pixel of slack).
      if (y < r.y - 1 || y > r.y + r.h) continue;
      spans = spans.flatMap(([a, b]): Array<[number, number]> => {
        const c0 = Math.max(a, r.x);
        const c1 = Math.min(b, r.x + r.w);
        if (c0 >= c1) return [[a, b]];
        const keep: Array<[number, number]> = [];
        if (c0 > a) keep.push([a, c0]);
        if (c1 < b) keep.push([c1, b]);
        return keep;
      });
    }
    for (const [x0, x1] of spans) if (x1 - x0 >= minWidth) out.push({ occluderId: w.id, y, x0, x1 });
  });
  return out;
}
