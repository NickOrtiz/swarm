import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { categoriser, DEFAULT_CATEGORY_LIST } from '../src/hosts/desktop/environment/category';
import { fromHyprland, parseHyprEvent, refreshFor, type HyprQueries } from '../src/hosts/desktop/environment/hyprland';
import { OpaqueIds } from '../src/hosts/desktop/environment/ids';
import { fromMacWindowList, type MacWindowList } from '../src/hosts/desktop/environment/macos';
import { diffEnvironment, perches, type DesktopEnvironment } from '../src/spatial/environment';

const fixture = (name: string) => readFileSync(new URL(`./fixtures/desktop/${name}`, import.meta.url), 'utf8');
const hypr = (): HyprQueries => JSON.parse(fixture('hyprland-layout.json'));
const mac = (): MacWindowList & { workAreas: MacWindowList['displays'] } => JSON.parse(fixture('macos-layout.json'));

const fromMac = (raw = mac(), ids?: OpaqueIds) =>
  fromMacWindowList(raw, { origin: { x: 0, y: 0 }, size: { w: 1440, h: 900 }, workAreas: raw.workAreas }, ids);

/** What both platforms can say about a layout (macOS can't tell focus, tiling or workspaces). */
const shared = (e: DesktopEnvironment) => ({
  surface: e.surface,
  monitors: e.monitors.map(({ rect, workArea }) => ({ rect, workArea })),
  windows: e.occluders.map(({ id, rect, z, fullscreen }) => ({ id, rect, z, fullscreen })),
  fullscreen: e.context.fullscreen,
  perches: perches(e),
});

describe('normalised desktop environment', () => {
  it('reduces the same layout to the same environment on Hyprland and macOS', () => {
    const h = fromHyprland(hypr(), { monitor: 'eDP-1' });
    const m = fromMac();
    expect(shared(h)).toEqual(shared(m));
    expect(h.occluders.map((w) => w.rect)).toEqual([
      { x: 600, y: 200, w: 500, h: 400 },
      { x: 0, y: 30, w: 900, h: 870 },
    ]);
    expect(h.monitors[0]!.workArea).toEqual({ x: 0, y: 30, w: 1440, h: 870 });
  });

  it('says what each platform can and cannot tell', () => {
    const h = fromHyprland(hypr(), { monitor: 'eDP-1' });
    const m = fromMac();
    expect(h.capabilities).toEqual({ updates: 'pushed', focus: true, fullscreen: 'exact', workspaces: true, appCategory: false });
    expect(m.capabilities).toEqual({ updates: 'polled', focus: false, fullscreen: 'guessed', workspaces: false, appCategory: false });
    expect(h.occluders.find((w) => w.focused)?.rect.x).toBe(600);
    expect(m.occluders.some((w) => w.focused)).toBe(false);
    expect(h.workspace).toBe('ws1');
    expect(m.workspace).toBeNull();
  });

  it('never lets a title, class or platform handle through', () => {
    for (const env of [fromHyprland(hypr(), { monitor: 'eDP-1' }), fromHyprland(hypr(), { monitor: 'eDP-1', categorise: categoriser(DEFAULT_CATEGORY_LIST) }), fromMac()]) {
      const text = JSON.stringify(env);
      for (const leak of ['secret', 'ghostty', 'code-oss', 'obsidian', '0x5f2', '812', '"41"', '"17"']) expect(text).not.toContain(leak);
      expect(env.occluders.every((w) => /^w\d+$/.test(w.id))).toBe(true);
    }
  });

  it('gives app categories only when the owner turned them on, from their list', () => {
    expect(fromHyprland(hypr(), { monitor: 'eDP-1' }).occluders.some((w) => 'category' in w)).toBe(false);
    const on = fromHyprland(hypr(), { monitor: 'eDP-1', categorise: categoriser(DEFAULT_CATEGORY_LIST) });
    expect(on.occluders.map((w) => w.category)).toEqual(['terminal', 'editor']);
    expect(on.context.category).toBe('terminal');
    expect(on.capabilities.appCategory).toBe(true);
    const mine = categoriser({ notes: ['OBSIDIAN'], editor: ['jetbrains-*'], ['bogus' as never]: ['x'] });
    expect([mine('obsidian'), mine('jetbrains-idea'), mine('x'), mine('')]).toEqual(['notes', 'editor', 'other', 'other']);
  });

  it('shows only the workspace each monitor is showing, frontmost first', () => {
    const h = fromHyprland(hypr(), { monitor: 'eDP-1' });
    expect(h.occluders).toHaveLength(2);
    expect(h.occluders.map((w) => [w.z, w.floating])).toEqual([
      [0, true],
      [1, false],
    ]);
  });

  it('finds perches on top edges that nothing in front covers', () => {
    const p = perches(fromHyprland(hypr(), { monitor: 'eDP-1' }));
    // The terminal's whole top edge; the editor's top edge is clear (the terminal starts lower).
    expect(p).toEqual([
      { occluderId: 'w1', y: 200, x0: 600, x1: 1100 },
      { occluderId: 'w2', y: 30, x0: 0, x1: 900 },
    ]);
    // Move the terminal up over the editor's top edge: the editor's edge is split around it.
    const q = hypr();
    q.clients[1]!.at = [300, 10];
    const split = perches(fromHyprland(q, { monitor: 'eDP-1' })).filter((x) => x.occluderId === 'w2');
    expect(split).toEqual([
      { occluderId: 'w2', y: 30, x0: 0, x1: 300 },
      { occluderId: 'w2', y: 30, x0: 800, x1: 900 },
    ]);
  });

  it('turns successive snapshots into the same events on either platform', () => {
    const ids = new OpaqueIds('w');
    const a = fromHyprland(hypr(), { monitor: 'eDP-1' }, ids);
    const moved = hypr();
    moved.clients[1]!.at = [640, 220];
    const b = fromHyprland(moved, { monitor: 'eDP-1' }, ids);
    expect(diffEnvironment(a, b)).toEqual([{ type: 'occluder.moved', id: 'w1', from: { x: 600, y: 200, w: 500, h: 400 }, to: { x: 640, y: 220, w: 500, h: 400 } }]);

    const full = hypr();
    full.clients[1]!.fullscreen = 2;
    full.clients[1]!.at = [0, 0];
    full.clients[1]!.size = [1440, 900];
    const c = fromHyprland(full, { monitor: 'eDP-1' }, ids);
    expect(diffEnvironment(a, c).map((e) => e.type)).toEqual(['occluder.moved', 'context.changed']);
    expect(c.context.fullscreen).toBe(true);

    const closed = hypr();
    closed.clients.splice(1, 1);
    closed.clients[0]!.focusHistoryID = 0;
    closed.activeWindow = { address: '0x5f2a1c90' };
    expect(diffEnvironment(a, fromHyprland(closed, { monitor: 'eDP-1' }, ids))).toEqual([
      { type: 'occluder.removed', id: 'w1' },
      { type: 'occluder.focused', id: 'w2' },
    ]);

    // macOS: the same move, seen by polling.
    const macIds = new OpaqueIds('w');
    const m0 = fromMac(mac(), macIds);
    const mm = mac();
    mm.windows[1]!.rect = { x: 640, y: 220, w: 500, h: 400 };
    expect(diffEnvironment(m0, fromMac(mm, macIds))).toEqual([{ type: 'occluder.moved', id: 'w1', from: { x: 600, y: 200, w: 500, h: 400 }, to: { x: 640, y: 220, w: 500, h: 400 } }]);

    // A first snapshot announces everything.
    expect(diffEnvironment(null, a).map((e) => e.type)).toEqual(['surface.changed', 'occluder.added', 'occluder.added', 'occluder.focused', 'context.changed']);
  });

  it('guesses fullscreen on macOS from a window covering a display', () => {
    const raw = mac();
    raw.windows[1]!.rect = { x: 0, y: 0, w: 1440, h: 900 };
    const m = fromMac(raw);
    expect(m.context.fullscreen).toBe(true);
    expect(m.occluders[0]!.fullscreen).toBe(true);
  });

  it('re-reads only what a burst of Hyprland events touched, ignoring titles and unknown events', () => {
    const events = fixture('hyprland-events.txt')
      .split('\n')
      .map(parseHyprEvent)
      .filter((e) => e !== null);
    expect(events.map((e) => e.name)).toEqual([
      'activewindow',
      'activewindowv2',
      'movewindowv2',
      'movewindowv2',
      'windowtitlev2',
      'fullscreen',
      'fullscreen',
      'workspacev2',
      'openlayer',
      'configreloaded',
    ]);
    expect(refreshFor(events)).toEqual(['monitors', 'clients', 'activewindow']);
    expect(refreshFor(events.filter((e) => e.name.startsWith('window') || e.name === 'activewindow'))).toEqual([]);
    expect(refreshFor(events.filter((e) => e.name === 'fullscreen'))).toEqual(['clients']);
    expect(parseHyprEvent('>>x')).toBeNull();
    expect(parseHyprEvent('Bad Name>>x')).toBeNull();
  });
});
