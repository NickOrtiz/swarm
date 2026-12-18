import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BOX_MIN, BOX_SHRINK_MS, DesktopBridge, REGION_MIN_MS, boxWidthFor, snapRects, tauriInvoke, type ClickThrough, type CompanionControls, type DesktopStatus, type InputRect } from '../src/hosts/desktop/bridge';

/** A fake companion page: Mote occupies the square 100..200 on both axes. */
function setup(clicks: ClickThrough = 'cursor') {
  let rects: InputRect[] = [{ x: 101, y: 99, w: 100, h: 102 }];
  const calls: Array<[string, Record<string, unknown> | undefined]> = [];
  const status: DesktopStatus = { summoned: true, stopped: false, wander: true, voice: false, captions: false, ears: false, listening: false };
  const log: string[] = [];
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
  return { bridge, calls, status, log, over, statuses, regions, setRects };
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
    bridge.command('voice-on');
    bridge.command('captions-on');
    bridge.command('ears-on');
    bridge.command('rm -rf /');
    expect(log).toEqual(['dismiss', 'summon', 'stop']);
    const last = statuses().at(-1)!;
    expect(last).toEqual({ summoned: false, stopped: true, wander: false, voice: true, captions: true, ears: true, listening: false });
    expect(statuses()).toHaveLength(8);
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

describe('box mode (Linux: the overlay only as wide as Mote needs)', () => {
  /** A right-anchored box: viewport coordinates start at the box's left edge. */
  function boxed(viewW: number, rects: InputRect[]) {
    const calls: Array<[string, Record<string, unknown> | undefined]> = [];
    let view = viewW;
    let current = rects;
    const status: DesktopStatus = { summoned: true, stopped: false, wander: true, voice: false, captions: false, ears: false, listening: false };
    const controls = {
      hitTest: () => false,
      status: () => ({ ...status }),
      summon: () => void (status.summoned = true),
      dismiss: () => void (status.summoned = false),
      privacyStop: () => void (status.summoned = false),
      setWander: () => {},
      setVoice: () => {},
      setCaptions: () => {},
      setEars: () => {},
      inputRects: () => current,
    } as CompanionControls;
    const bridge = new DesktopBridge(async (c, a) => void calls.push([c, a]), controls, 'region', { viewW: () => view, screenW: () => 1280 });
    const widths = () => calls.filter(([c]) => c === 'set_surface_width').map(([, a]) => a!.width as number);
    return { bridge, widths, status, set: (r: InputRect[]) => (current = r), resize: (w: number) => (view = w) };
  }

  it('needs room from the leftmost thing that takes clicks, plus lead room, on the grid, within limits', () => {
    // Mote's padded bounds start 300 px into a 1280-wide view: 980 + 160 = 1140 → 1152.
    expect(boxWidthFor([{ x: 300, y: 0, w: 200, h: 200 }, { x: 900, y: 0, w: 360, h: 40 }], 1280, 1280)).toBe(1152);
    // Something left of the box's edge (negative x) needs more than the box has.
    expect(boxWidthFor([{ x: -100, y: 0, w: 50, h: 50 }], 400, 1280)).toBe(704);
    expect(boxWidthFor([{ x: 1200, y: 0, w: 40, h: 40 }], 1280, 1280)).toBe(BOX_MIN);
    expect(boxWidthFor([{ x: -5000, y: 0, w: 40, h: 40 }], 1280, 1280)).toBe(1280);
    expect(boxWidthFor([], 1280, 1280)).toBe(BOX_MIN);
  });

  it('grows at once when Mote heads left, and shrinks only once it has settled for a while', () => {
    const { bridge, widths, set, resize } = boxed(1280, [{ x: 860, y: 0, w: 200, h: 200 }]);
    bridge.frame(0); // home: 420 + 160 = 580 → 640
    expect(widths()).toEqual([640]);
    resize(640);
    set([{ x: -200, y: 0, w: 200, h: 200 }]); // walking left, past the box's edge: 840 + 160 = 1000 → 1024
    bridge.frame(100);
    expect(widths()).toEqual([640, 1024]);
    resize(1024);
    set([{ x: 604, y: 0, w: 200, h: 200 }]); // back home (the same spot on screen, in the wider box)
    bridge.frame(200);
    bridge.frame(200 + BOX_SHRINK_MS - 1);
    expect(widths()).toEqual([640, 1024]);
    bridge.frame(200 + BOX_SHRINK_MS);
    expect(widths()).toEqual([640, 1024, 640]);
  });

  it("a brief need for less room doesn't shrink it, and dismissed it stays as it is", () => {
    const { bridge, widths, set, status } = boxed(1024, [{ x: 0, y: 0, w: 100, h: 100 }]);
    bridge.frame(0);
    set([{ x: 800, y: 0, w: 100, h: 100 }]);
    bridge.frame(100);
    set([{ x: 0, y: 0, w: 100, h: 100 }]);
    bridge.frame(500);
    bridge.frame(2000);
    status.summoned = false;
    bridge.frame(5000);
    expect(widths()).toEqual([1216]); // 1024 + 160 = 1184 → 1216, and it stays
  });

  it('is off unless the shell asks for it', () => {
    const { bridge, regions } = setup('region');
    bridge.frame(0);
    expect(regions()).toHaveLength(1);
  });
});
