import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DesktopEnvironment } from '../src/spatial/environment';
import { DesktopBridge, REGION_MIN_MS, snapRects, tauriInvoke, type ClickThrough, type CompanionControls, type DesktopStatus, type InputRect } from '../src/hosts/desktop/bridge';

/** A fake companion page: Mote occupies the square 100..200 on both axes. */
function setup(clicks: ClickThrough = 'cursor') {
  let rects: InputRect[] = [{ x: 101, y: 99, w: 100, h: 102 }];
  const calls: Array<[string, Record<string, unknown> | undefined]> = [];
  const status: DesktopStatus = { summoned: true, stopped: false, wander: true, quiet: false, perch: false, voice: false, captions: false, ears: false, listening: false };
  const log: string[] = [];
  const envs: Array<DesktopEnvironment | null> = [];
  const controls: CompanionControls = {
    hitTest: (x, y) => x >= 100 && x <= 200 && y >= 100 && y <= 200,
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
    setCaptions: (on) => (status.captions = on),
    setEars: (on) => (status.ears = on),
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
    bridge.command('captions-on');
    bridge.command('ears-on');
    bridge.command('rm -rf /');
    expect(log).toEqual(['dismiss', 'summon', 'stop']);
    const last = statuses().at(-1)!;
    expect(last).toEqual({ summoned: false, stopped: true, wander: false, quiet: true, perch: false, voice: true, captions: true, ears: true, listening: false });
    expect(statuses()).toHaveLength(9);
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
