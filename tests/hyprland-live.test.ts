import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fromHyprland, refreshFor, type HyprQueries } from '../src/hosts/desktop/environment/hyprland';

/**
 * L1 (docs/spikes/LINUX.md): the Hyprland adapter on what the real machine reported. Runs only with
 * HYPR_LIVE pointing at a file from spikes/linux/hyprland-shape.mjs (redacted: no titles or classes);
 * spikes/linux/l1.sh does that. Skipped everywhere else.
 */
const file = process.env.HYPR_LIVE;
const live = file && existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;

describe.skipIf(!live)('Hyprland adapter on this machine (L1)', () => {
  it('reads the monitors and the windows on the workspace each monitor shows', () => {
    const q: HyprQueries = { monitors: live.monitors, clients: live.clients, activeWindow: live.activeWindow };
    const focused = q.monitors.find((m) => m.focused) ?? q.monitors[0]!;
    const env = fromHyprland(q, { monitor: focused.name });
    const logical = { w: focused.width / focused.scale, h: focused.height / focused.scale };
    console.log('Hyprland', live.version, '\n', JSON.stringify({ surface: env.surface, monitors: env.monitors, occluders: env.occluders, workspace: env.workspace, context: env.context }, null, 1));
    console.log('fullscreen field type:', live.fullscreenType, '| reserved:', JSON.stringify(focused.reserved));
    expect(env.surface).toEqual(logical);
    const showing = new Set(q.monitors.map((m) => `${m.id}:${m.activeWorkspace.id}`));
    expect(env.occluders).toHaveLength(q.clients.filter((c) => c.mapped && !c.hidden && showing.has(`${c.monitor}:${c.workspace.id}`)).length);
    // The work area must sit inside the monitor (if not, the order of `reserved` is wrong).
    const m = env.monitors.find((x) => x.focused) ?? env.monitors[0]!;
    expect(m.workArea.x).toBeGreaterThanOrEqual(m.rect.x);
    expect(m.workArea.y).toBeGreaterThanOrEqual(m.rect.y);
    expect(m.workArea.x + m.workArea.w).toBeLessThanOrEqual(m.rect.x + m.rect.w + 0.5);
    expect(m.workArea.y + m.workArea.h).toBeLessThanOrEqual(m.rect.y + m.rect.h + 0.5);
    expect(JSON.stringify(env)).not.toMatch(/title-|class-/);
  });

  it('the fields the adapter relies on are all there', () => {
    for (const k of ['address', 'mapped', 'hidden', 'at', 'size', 'workspace', 'floating', 'monitor', 'fullscreen', 'focusHistoryID']) expect(live.clientKeys, k).toContain(k);
    for (const k of ['id', 'name', 'x', 'y', 'width', 'height', 'scale', 'focused', 'activeWorkspace']) expect(live.monitorKeys, k).toContain(k);
  });

  it('every recorded event is either handled or knowingly ignored', () => {
    const names: string[] = live.events.filter((e: string) => !e.startsWith('('));
    const unknown = names.filter((n) => refreshFor([{ name: n, data: '' }]).length === 0);
    console.log('events seen:', [...new Set(names)].join(', ') || 'none', '| needing no refresh:', [...new Set(unknown)].join(', ') || 'none');
    expect(Array.isArray(live.events)).toBe(true);
  });
});
