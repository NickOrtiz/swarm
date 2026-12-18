import type { DesktopEnvironment, Occluder, Rect } from '../../../spatial/environment';
import { OpaqueIds } from './ids';

/**
 * macOS adapter: the window helper's list (CGWindowListCopyWindowInfo: rectangles and layers only, no
 * titles or app names, no permission prompt) → the normalised environment.
 *
 * What macOS can't tell without extra permissions: focus (the frontmost normal window is the best
 * guess, not reported as focus), workspaces (Spaces), exact fullscreen (guessed from a window covering
 * a display), app categories (no class without reading owner names). Declared in `capabilities`.
 */
export interface MacWindowList {
  /** Displays in global coordinates (points, top-left origin, y down). */
  displays: Rect[];
  /** Front to back, as the system lists them. `id` is the window number when the helper sends it. */
  windows: Array<{ id?: number; layer: number; rect: Rect }>;
}

export interface MacOverlay {
  /** Where the overlay sits, in global coordinates (the primary display's work area today). */
  origin: { x: number; y: number };
  size: { w: number; h: number };
  /** Each display's work area, in global coordinates, in the same order as `displays`. */
  workAreas?: Rect[];
}

const NORMAL_LAYER = 0;
const near = (a: number, b: number) => Math.abs(a - b) < 1;
const covers = (w: Rect, d: Rect) => near(w.x, d.x) && near(w.y, d.y) && near(w.w, d.w) && near(w.h, d.h);

export function fromMacWindowList(raw: MacWindowList, overlay: MacOverlay, ids = new OpaqueIds('w')): DesktopEnvironment {
  const local = (r: Rect): Rect => ({ x: r.x - overlay.origin.x, y: r.y - overlay.origin.y, w: r.w, h: r.h });
  const normal = raw.windows.filter((w) => w.layer === NORMAL_LAYER && w.rect.w > 0 && w.rect.h > 0);
  const windows: Occluder[] = normal.map((w, i) => ({
    // Without a window number, position in the list is the only handle (stable while nothing reorders).
    id: ids.of(w.id ?? `i${i}`),
    rect: local(w.rect),
    z: i,
    floating: true, // macOS windows all float
    fullscreen: raw.displays.some((d) => covers(w.rect, d)),
    focused: false,
  }));
  ids.keepOnly(normal.map((w, i) => w.id ?? `i${i}`));
  const monitors = raw.displays.map((d, i) => ({
    id: `m${i}`,
    rect: local(d),
    workArea: local(overlay.workAreas?.[i] ?? d),
    focused: i === 0,
  }));
  return {
    surface: { ...overlay.size },
    monitors,
    occluders: windows,
    workspace: null,
    context: { fullscreen: windows.some((w) => w.fullscreen), locked: false, away: false },
    capabilities: { updates: 'polled', focus: false, fullscreen: 'guessed', workspaces: false, appCategory: false },
  };
}
