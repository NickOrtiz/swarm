import type { AppCategory, DesktopEnvironment, EnvMonitor, Occluder } from '../../../spatial/environment';
import { OpaqueIds } from './ids';

/**
 * Hyprland adapter (docs/spikes/LINUX.md, L3; contracts settled in L0): Hyprland's IPC → the
 * normalised environment.
 *
 * Hyprland has two sockets under $XDG_RUNTIME_DIR/hypr/$HYPRLAND_INSTANCE_SIGNATURE/: `.socket.sock`
 * for requests (`j/clients`, `j/monitors`, `j/activewindow`) and `.socket2.sock` for `EVENT>>DATA`
 * lines. The native side reads them; this part is pure, so it is tested on recorded fixtures:
 * - `fromHyprland`: query results → snapshot (titles and classes never leave it; a class becomes a
 *   category only through the owner's categoriser, when turned on).
 * - `parseHyprEvent` / `refreshFor`: which queries a burst of events calls for, so the adapter
 *   re-reads only what changed instead of polling.
 *
 * Field names follow `hyprctl -j` (the subset used here). Checked on Hyprland 0.56.2 (L3): `reserved`
 * is [left, top, right, bottom] and `fullscreen` a number. Stacking is still a guess (below).
 */
export interface HyprMonitor {
  id: number;
  name: string;
  /** Layout (logical) position. */
  x: number;
  y: number;
  /** Physical pixels; logical size is width / scale. */
  width: number;
  height: number;
  scale: number;
  focused: boolean;
  activeWorkspace: { id: number; name: string };
  /** Space taken by bars, [left, top, right, bottom] in logical px (checked on 0.56.2: Waybar is [0, 16, 0, 0]). */
  reserved?: [number, number, number, number] | null;
}

export interface HyprClient {
  address: string;
  mapped: boolean;
  hidden: boolean;
  /** Layout (logical) position and size. */
  at: [number, number];
  size: [number, number];
  workspace: { id: number; name: string };
  floating: boolean;
  monitor: number;
  /** Used only for the opt-in category; never copied out. The app's native side doesn't send it. */
  class?: string;
  /** Never read. Present in the real output; listed so fixtures can prove it doesn't leak. */
  title?: string;
  /** 0 none, 1 maximised, 2 fullscreen (a number on 0.56.2); a boolean in older releases. */
  fullscreen: number | boolean;
  /** 0 is the focused window, then most recent first. */
  focusHistoryID: number;
}

export interface HyprQueries {
  monitors: HyprMonitor[];
  clients: HyprClient[];
  /** `j/activewindow`: only the address is used. Empty object when nothing has focus. */
  activeWindow?: { address?: string };
}

export interface HyprOverlay {
  /** The monitor the overlay (a layer surface anchored to its edges) covers. */
  monitor: string;
  /**
   * Where the overlay sits, in Hyprland's layout coordinates (`j/layers`, namespace `mote`): the strip
   * starts below Waybar. Without it, the monitor's top-left and full size.
   */
  place?: { x: number; y: number; w: number; h: number };
  /** The owner's categoriser, or none when app categories are off. */
  categorise?: (windowClass: string) => AppCategory;
  locked?: boolean;
  away?: boolean;
}

const isFullscreen = (f: number | boolean) => (typeof f === 'boolean' ? f : f >= 2);

export function fromHyprland(q: HyprQueries, overlay: HyprOverlay, ids = new OpaqueIds('w')): DesktopEnvironment {
  const home = q.monitors.find((m) => m.name === overlay.monitor) ?? q.monitors.find((m) => m.focused) ?? q.monitors[0];
  if (!home) throw new Error('Hyprland reported no monitors');
  const ox = overlay.place?.x ?? home.x;
  const oy = overlay.place?.y ?? home.y;
  const logical = (m: HyprMonitor) => ({ w: m.width / (m.scale || 1), h: m.height / (m.scale || 1) });

  const monitors: EnvMonitor[] = q.monitors.map((m) => {
    const size = logical(m);
    const [l, t, r, b] = m.reserved ?? [0, 0, 0, 0];
    return {
      id: `m${m.id}`,
      rect: { x: m.x - ox, y: m.y - oy, w: size.w, h: size.h },
      workArea: { x: m.x - ox + l, y: m.y - oy + t, w: size.w - l - r, h: size.h - t - b },
      focused: m.focused,
    };
  });

  // Visible: mapped, not hidden, on the workspace its monitor is showing.
  const showing = new Map(q.monitors.map((m) => [m.id, m.activeWorkspace.id]));
  const visible = q.clients.filter((c) => c.mapped && !c.hidden && showing.get(c.monitor) === c.workspace.id);
  // Stacking: Hyprland lists no z-order. Floating windows sit above tiled ones; within each, the more
  // recently focused is in front. (Good enough for perching; L1: check against what's on screen.)
  const ordered = [...visible].sort((a, b) => Number(b.floating) - Number(a.floating) || a.focusHistoryID - b.focusHistoryID);
  const focusedAddress = q.activeWindow?.address || visible.find((c) => c.focusHistoryID === 0)?.address;

  const windows: Occluder[] = ordered.map((c, z) => {
    const w: Occluder = {
      id: ids.of(c.address),
      rect: { x: c.at[0] - ox, y: c.at[1] - oy, w: c.size[0], h: c.size[1] },
      z,
      floating: c.floating,
      fullscreen: isFullscreen(c.fullscreen),
      focused: c.address === focusedAddress,
    };
    if (overlay.categorise) w.category = overlay.categorise(c.class ?? '');
    return w;
  });
  ids.keepOnly(q.clients.map((c) => c.address));

  const focusedMonitor = q.monitors.find((m) => m.focused) ?? home;
  const focused = windows.find((w) => w.focused);
  const context: DesktopEnvironment['context'] = {
    fullscreen: windows.some((w) => w.fullscreen),
    locked: overlay.locked ?? false,
    away: overlay.away ?? false,
  };
  if (overlay.categorise && focused?.category) context.category = focused.category;
  return {
    surface: overlay.place ? { w: overlay.place.w, h: overlay.place.h } : logical(home),
    monitors,
    occluders: windows,
    workspace: `ws${focusedMonitor.activeWorkspace.id}`,
    context,
    capabilities: { updates: 'pushed', focus: true, fullscreen: 'exact', workspaces: true, appCategory: Boolean(overlay.categorise) },
  };
}

export interface HyprEvent {
  name: string;
  /** The raw data. Window titles are in some events' data; nothing here reads them. */
  data: string;
}

/** One `EVENT>>DATA` line from `.socket2.sock`; null for anything else. */
export function parseHyprEvent(line: string): HyprEvent | null {
  const i = line.indexOf('>>');
  if (i <= 0) return null;
  const name = line.slice(0, i).trim();
  return /^[a-z0-9]+$/.test(name) ? { name, data: line.slice(i + 2).replace(/\n$/, '') } : null;
}

export type HyprQuery = 'clients' | 'monitors' | 'activewindow';

/** Which query each event makes stale. Unknown events (Hyprland adds them) need nothing. */
const STALE: Record<string, HyprQuery[]> = {
  openwindow: ['clients'],
  closewindow: ['clients'],
  movewindow: ['clients'],
  movewindowv2: ['clients'],
  changefloatingmode: ['clients'],
  fullscreen: ['clients'],
  windowtitle: [], // titles are never read
  windowtitlev2: [],
  activewindow: [], // carries class and title: ignored; v2 has the address
  activewindowv2: ['activewindow', 'clients'], // focus order changes stacking
  workspace: ['monitors', 'clients'],
  workspacev2: ['monitors', 'clients'],
  focusedmon: ['monitors'],
  focusedmonv2: ['monitors'],
  monitoradded: ['monitors', 'clients'],
  monitoraddedv2: ['monitors', 'clients'],
  monitorremoved: ['monitors', 'clients'],
  monitorremovedv2: ['monitors', 'clients'],
  createworkspace: [],
  destroyworkspace: [],
};

/**
 * The queries to re-run for a burst of events (the adapter coalesces bursts, e.g. while a window is
 * dragged, then calls this once). Deterministic order: monitors, clients, activewindow.
 */
export function refreshFor(events: Iterable<HyprEvent>): HyprQuery[] {
  const want = new Set<HyprQuery>();
  for (const e of events) for (const q of STALE[e.name] ?? []) want.add(q);
  return (['monitors', 'clients', 'activewindow'] as const).filter((q) => want.has(q));
}
