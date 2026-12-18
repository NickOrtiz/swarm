import { describe, expect, it } from 'vitest';
import { DesktopBridge, tauriInvoke, type CompanionControls, type DesktopStatus } from '../src/hosts/desktop/bridge';

/** A fake companion page: Mote occupies the square 100..200 on both axes. */
function setup() {
  const calls: Array<[string, Record<string, unknown> | undefined]> = [];
  const status: DesktopStatus = { summoned: true, stopped: false, wander: true, voice: false, captions: false };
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
  };
  const bridge = new DesktopBridge(async (cmd, args) => void calls.push([cmd, args]), controls);
  const over = () => calls.filter(([c]) => c === 'set_over_mote').map(([, a]) => a!.over);
  const statuses = () => calls.filter(([c]) => c === 'companion_status').map(([, a]) => a!.status as DesktopStatus);
  return { bridge, calls, status, log, over, statuses };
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
    bridge.command('rm -rf /');
    expect(log).toEqual(['dismiss', 'summon', 'stop']);
    const last = statuses().at(-1)!;
    expect(last).toEqual({ summoned: false, stopped: true, wander: false, voice: true, captions: true });
    expect(statuses()).toHaveLength(7);
  });

  it('finds Tauri only when the shell is there', () => {
    expect(tauriInvoke({})).toBeNull();
    let seen = '';
    const invoke = tauriInvoke({ __TAURI_INTERNALS__: { invoke: async (c: string) => (seen = c) } });
    expect(invoke).not.toBeNull();
    void invoke!('set_over_mote');
    expect(seen).toBe('set_over_mote');
  });
});
