import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DesktopEnvironment } from '../src/spatial/environment';
import { DesktopBridge, REGION_MIN_MS, snapRects, tauriInvoke, type ClickThrough, type CompanionControls, type DesktopStatus, type InputRect } from '../src/hosts/desktop/bridge';

/** A fake companion page: Mote occupies the square 100..200 on both axes. */
function setup(clicks: ClickThrough = 'cursor') {
  let rects: InputRect[] = [{ x: 101, y: 99, w: 100, h: 102 }];
  const calls: Array<[string, Record<string, unknown> | undefined]> = [];
  const status: DesktopStatus = { summoned: true, stopped: false, wander: true, quiet: false, perch: false, voice: false, natural: false, captions: false, buttons: false, ears: false, listening: false };
  const log: string[] = [];
  const envs: Array<DesktopEnvironment | null> = [];
  const controls: CompanionControls = {
    hitTest: (x, y) => x >= 100 && x <= 200 && y >= 100 && y <= 200,
    travelState: () => undefined,
    travelMessage: () => undefined,
    status: () => ({ ...status }),
    summon: () => {
      log.push('summon');
      status.summoned = true;
      status.stopped = false;
    },
    dismiss: () => {
      log.push('dismiss');
      status.summoned = false;
    },
    privacyStop: () => {
      log.push('stop');
      status.summoned = false;
      status.stopped = true;
    },
    setWander: (on) => (status.wander = on),
    setQuiet: (on) => (status.quiet = on),
    setPerch: (on) => (status.perch = on),
    ask: () => log.push('ask'),
    notesChanged: () => log.push('notes'),
    remindersDue: () => log.push('reminders'),
    contextEvent: () => log.push('event'),
    setEnvironment: (e) => envs.push(e),
    setVoice: (on) => (status.voice = on),
    setNatural: (on) => (status.natural = on),
    setCaptions: (on) => (status.captions = on),
    setButtons: (on) => (status.buttons = on),
    setEars: (on) => (status.ears = on),
    forgetMemory: () => log.push('forget'),
    inputRects: () => rects,
  };
  const bridge = new DesktopBridge(async (cmd, args) => void calls.push([cmd, args]), controls, clicks);
  const over = () => calls.filter(([c]) => c === 'set_over_mote').map(([, a]) => a!.over);
  const statuses = () => calls.filter(([c]) => c === 'companion_status').map(([, a]) => a!.status as DesktopStatus);
  const regions = () => calls.filter(([c]) => c === 'set_input_region').map(([, a]) => a!.rects as InputRect[]);
  const setRects = (r: InputRect[]) => (rects = r);
  return { bridge, calls, status, log, over, statuses, regions, setRects, envs };
}

describe('desktop bridge (page side of the menu bar app)', () => {
  it('takes clicks only while the pointer is over Mote, and says so only when that changes', () => {
    const { bridge, over } = setup();
    bridge.cursor(10, 10);
    bridge.cursor(20, 20);
    bridge.cursor(150, 150);
    bridge.cursor(160, 150);
    bridge.cursor(500, 10);
    bridge.cursor(Number.NaN, 5);
    expect(over()).toEqual([false, true, false]);
  });

  it('lets every click through once Mote is dismissed or stopped, even with the pointer on it', () => {
    const { bridge, over } = setup();
    bridge.cursor(150, 150);
    bridge.command('dismiss');
    expect(over()).toEqual([true, false]);
    bridge.cursor(150, 150);
    expect(over()).toEqual([true, false]);
    bridge.command('summon');
    bridge.cursor(151, 150);
    bridge.command('privacy-stop');
    expect(over()).toEqual([true, false, true, false]);
  });

  it('runs the menu and shortcut commands, and reports the menu status only when it changes', () => {
    const { bridge, log, statuses } = setup();
    bridge.sync();
    bridge.sync();
    expect(statuses()).toHaveLength(1);
    bridge.command('toggle');
    bridge.command('toggle');
    bridge.command('privacy-stop');
    bridge.command('wander-off');
    bridge.command('quiet-on');
    bridge.command('voice-on');
    bridge.command('natural-on');
    bridge.command('captions-on');
    bridge.command('buttons-on');
    bridge.command('ears-on');
    bridge.command('rm -rf /');
    expect(log).toEqual(['dismiss', 'summon', 'stop']);
    const last = statuses().at(-1)!;
    expect(last).toEqual({ summoned: false, stopped: true, wander: false, quiet: true, perch: false, voice: true, natural: true, captions: true, buttons: true, ears: true, listening: false });
    expect(statuses()).toHaveLength(11);
  });

  it('finds Tauri only when the shell is there', () => {
    expect(tauriInvoke({})).toBeNull();
    let seen = '';
    const invoke = tauriInvoke({ __TAURI_INTERNALS__: { invoke: async (c: string) => (seen = c) } });
    expect(invoke).not.toBeNull();
    void invoke!('set_over_mote');
    expect(seen).toBe('set_over_mote');
  });

  describe('input-region mode (Wayland)', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it('snaps rectangles outward to the grid and drops empty ones', () => {
      expect(snapRects([{ x: 101, y: 99, w: 100, h: 102 }, { x: 0, y: 0, w: 0, h: 5 }, { x: Number.NaN, y: 0, w: 5, h: 5 }])).toEqual([{ x: 96, y: 96, w: 112, h: 112 }]);
    });

    it('sends the region only when it changes on the grid, never polls the cursor', () => {
      const { bridge, regions, over, setRects } = setup('region');
      bridge.frame(0);
      bridge.frame(100);
      setRects([{ x: 103, y: 99, w: 100, h: 102 }]); // same cells
      bridge.frame(200);
      setRects([{ x: 140, y: 99, w: 100, h: 102 }]);
      bridge.frame(300);
      bridge.cursor(150, 150);
      expect(regions()).toEqual([[{ x: 96, y: 96, w: 112, h: 112 }], [{ x: 136, y: 96, w: 104, h: 112 }]]);
      expect(over()).toEqual([]);
    });

    it('sends at most every REGION_MIN_MS, and the last position always arrives', () => {
      const { bridge, regions, setRects } = setup('region');
      bridge.frame(0);
      for (let i = 1; i <= 5; i++) {
        setRects([{ x: 100 + i * 20, y: 100, w: 50, h: 50 }]);
        bridge.frame(i * 5);
      }
      expect(regions()).toHaveLength(1);
      vi.advanceTimersByTime(REGION_MIN_MS);
      expect(regions()).toHaveLength(2);
      expect(regions()[1]).toEqual([{ x: 200, y: 96, w: 56, h: 56 }]);
    });

    it('takes no clicks at all once dismissed or stopped', () => {
      const { bridge, regions } = setup('region');
      bridge.frame(0);
      bridge.command('dismiss');
      bridge.frame(1000);
      expect(regions().at(-1)).toEqual([]);
      bridge.command('summon');
      bridge.frame(2000);
      bridge.command('privacy-stop');
      bridge.frame(3000);
      expect(regions().at(-1)).toEqual([]);
    });

    it('does nothing in cursor mode (macOS)', () => {
      const { bridge, regions } = setup('cursor');
      bridge.frame(0);
      expect(regions()).toEqual([]);
    });
  });
});

describe('perching: window rectangles from the shell (M9.2)', () => {
  const payload = {
    overlay: { origin: { x: 0, y: 25 }, size: { w: 1440, h: 875 } },
    displays: [{ x: 0, y: 0, w: 1440, h: 900 }],
    windows: [
      { id: 77, layer: 0, rect: { x: 600, y: 300, w: 500, h: 400 } },
      { id: 12, layer: 25, rect: { x: 0, y: 0, w: 1440, h: 25 } }, // the menu bar: not a normal window
      { id: 5249, layer: 2147483630, rect: { x: 1499, y: 1, w: 29, h: 28 } }, // a system overlay: a huge layer number, seen on a real Mac
    ],
  };
  const watches = (calls: Array<[string, Record<string, unknown> | undefined]>) => calls.filter(([c]) => c === 'environment_watch').map(([, a]) => a!.on);

  it('asks for rectangles only while perching is on and Mote is out, and drops them when it stops', () => {
    const { bridge, calls, status, envs } = setup();
    bridge.sync();
    expect(watches(calls)).toEqual([]);
    bridge.command('perch-on');
    expect(watches(calls)).toEqual([true]);
    bridge.command('dismiss');
    expect(watches(calls)).toEqual([true, false]);
    expect(envs.at(-1)).toBeNull();
    bridge.command('summon');
    bridge.command('privacy-stop');
    expect(watches(calls)).toEqual([true, false, true, false]);
    expect(status.perch).toBe(true);
  });

  it('turns a well-formed message into plain rectangles in page coordinates, with opaque ids', () => {
    const { bridge, envs } = setup();
    bridge.environment(payload);
    expect(envs).toEqual([]); // not watching yet
    bridge.command('perch-on');
    bridge.environment(payload);
    const env = envs.at(-1)!;
    expect(env.occluders).toHaveLength(1);
    expect(env.occluders[0]!.rect).toEqual({ x: 600, y: 275, w: 500, h: 400 });
    expect(env.occluders[0]!.id).toBe('w1');
    expect(JSON.stringify(env)).not.toContain('77');
  });

  it('drops anything malformed', () => {
    const { bridge, envs } = setup();
    bridge.command('perch-on');
    for (const bad of [null, 'x', { ...payload, overlay: null }, { ...payload, windows: [{ layer: 0, rect: { x: 'a', y: 0, w: 1, h: 1 } }] }, { ...payload, displays: [{ x: Infinity, y: 0, w: 1, h: 1 }] }]) {
      bridge.environment(bad);
    }
    expect(envs).toEqual([]);
  });
});

describe('perching on Hyprland: the shell reads its IPC (L3)', () => {
  // The native side's message, shaped as on the 2015 MacBook (Hyprland 0.56.2): a 2560×1600 panel at
  // scale 2, Waybar reserving 16 px, the overlay strip at y = 16 (`j/layers`), three tiled windows.
  const tile = (address: string, at: [number, number], size: [number, number], focusHistoryID: number, more = {}) => ({
    address, mapped: true, hidden: false, at, size, workspace: { id: 1 }, floating: false, monitor: 0, fullscreen: 0, focusHistoryID, ...more,
  });
  const message = {
    kind: 'hyprland',
    overlay: { monitor: 'eDP-1', x: 0, y: 16, w: 1280, h: 420 },
    monitors: [{ id: 0, name: 'eDP-1', x: 0, y: 0, width: 2560, height: 1600, scale: 2, focused: true, activeWorkspace: { id: 1 }, reserved: [0, 16, 0, 0] }],
    clients: [
      tile('0x561cb3d7e470', [21, 37], [613, 365], 1),
      tile('0x561cb3aedd40', [21, 414], [303, 365], 2),
      tile('0x561cb2e6a6a0', [646, 37], [613, 742], 0),
      tile('0x561cb0000001', [0, 0], [500, 500], 3, { workspace: { id: 2 } }), // another workspace: not shown
    ],
    activeWindow: { address: '0x561cb2e6a6a0' },
  };

  it('gives rectangles in the strip’s own coordinates, with the focused window in front', () => {
    const { bridge, envs } = setup();
    bridge.command('perch-on');
    bridge.environment(message);
    const env = envs.at(-1)!;
    expect(env.surface).toEqual({ w: 1280, h: 420 });
    expect(env.occluders.map((o) => o.rect)).toEqual([
      { x: 646, y: 21, w: 613, h: 742 },
      { x: 21, y: 21, w: 613, h: 365 },
      { x: 21, y: 398, w: 303, h: 365 },
    ]);
    expect(env.occluders[0]!.focused).toBe(true);
    expect(env.monitors[0]!.workArea).toEqual({ x: 0, y: 0, w: 1280, h: 784 });
    expect(env.workspace).toBe('ws1');
    expect(env.capabilities).toMatchObject({ updates: 'pushed', focus: true, fullscreen: 'exact', workspaces: true, appCategory: false });
    expect(JSON.stringify(env)).not.toContain('0x561');
  });

  it('follows a workspace switch and a fullscreen window', () => {
    const { bridge, envs } = setup();
    bridge.command('perch-on');
    bridge.environment({ ...message, monitors: [{ ...message.monitors[0], activeWorkspace: { id: 2 } }] });
    expect(envs.at(-1)!.occluders).toHaveLength(1);
    expect(envs.at(-1)!.workspace).toBe('ws2');
    bridge.environment({ ...message, clients: [tile('0x1', [0, 0], [1280, 800], 0, { fullscreen: 2 })] });
    expect(envs.at(-1)!.context.fullscreen).toBe(true);
  });

  it('drops a malformed message, or just a malformed window, and never reads a title or class', () => {
    const { bridge, envs } = setup();
    bridge.command('perch-on');
    const bad = [
      { ...message, kind: 'mac' },
      { ...message, monitors: [] },
      { ...message, monitors: [{ ...message.monitors[0], name: 'eDP-1; rm' }] },
      { ...message, monitors: [{ ...message.monitors[0], scale: 0 }] },
    ];
    for (const m of bad) bridge.environment(m);
    expect(envs).toEqual([]);
    bridge.environment({
      ...message,
      clients: [
        tile('0x2', [0, 100], [10, 10], 0, { title: 'my diary', class: 'com.secret' }),
        tile('javascript:x', [0, 0], [1, 1], 1),
        tile('0x3', [0, 0], [1, 1], 2, { at: [0, 'x'] }),
      ],
    });
    const env = envs.at(-1)!;
    expect(env.occluders).toHaveLength(1);
    expect(JSON.stringify(env)).not.toMatch(/diary|secret|javascript/);
  });
});
