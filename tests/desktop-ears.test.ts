import { describe, expect, it } from 'vitest';
import { shellListener } from '../src/hosts/desktop/ears';

/** A fake shell: records commands; ears_start fails when told to. */
function shell(fail?: string) {
  const calls: Array<[string, Record<string, unknown> | undefined]> = [];
  const invoke = async (cmd: string, args?: Record<string, unknown>) => {
    calls.push([cmd, args]);
    if (fail && cmd === 'ears_start') throw fail;
  };
  return { calls, ...shellListener(invoke) };
}

describe('desktop ears (the shell’s on-device recognizer as an OpenListener)', () => {
  it('hands over phrases, words in progress and capturing, for its own session only', async () => {
    const { open, receive, calls } = shell();
    const phrases: string[] = [];
    const interim: string[] = [];
    const capturing: boolean[] = [];
    const l = await open((t) => phrases.push(t), () => undefined, { interim: (t) => interim.push(t), capturing: (on) => capturing.push(on) });
    expect(calls[0]).toEqual(['ears_start', { session: 1, interim: true }]);
    receive({ session: 1, kind: 'capturing', on: true });
    receive({ session: 1, kind: 'interim', text: 'mote' });
    receive({ session: 1, kind: 'phrase', text: 'mote come here' });
    receive({ session: 1, kind: 'phrase', text: '   ' });
    receive({ session: 9, kind: 'phrase', text: 'from another session' });
    receive({ session: 1, kind: 'eval', text: 'alert(1)' });
    receive(null);
    receive('mote');
    expect(phrases).toEqual(['mote come here']);
    expect(interim).toEqual(['mote']);
    l.stop();
    expect(capturing).toEqual([true, false]);
    expect(calls.at(-1)).toEqual(['ears_stop', undefined]);
    receive({ session: 1, kind: 'phrase', text: 'after stop' });
    expect(phrases).toEqual(['mote come here']);
  });

  it('accepts events that arrive before the shell answers', async () => {
    let release = () => undefined as void;
    const phrases: string[] = [];
    const { open, receive } = shellListener(
      (cmd) => (cmd === 'ears_start' ? new Promise<void>((r) => (release = r)) : Promise.resolve()),
    );
    const pending = open((t) => phrases.push(t), () => undefined);
    receive({ session: 1, kind: 'phrase', text: 'mote' });
    release();
    await pending;
    expect(phrases).toEqual(['mote']);
  });

  it('says why when it cannot start, or when the recognizer ends by itself', async () => {
    await expect(shell('This Mac can’t recognize en-US on-device.').open(() => undefined, () => undefined)).rejects.toThrow('on-device');
    const { open, receive } = shell();
    const ends: string[] = [];
    const capturing: boolean[] = [];
    const l = await open(() => undefined, (r) => ends.push(r), { capturing: (on) => capturing.push(on) });
    receive({ session: 1, kind: 'end', reason: 'Microphone permission was declined.' });
    expect(ends).toEqual(['Microphone permission was declined.']);
    expect(capturing).toEqual([false]);
    l.stop(); // already over: nothing more
    expect(capturing).toEqual([false]);
  });

  it('a new start replaces the old session', async () => {
    const { open, receive } = shell();
    const a: string[] = [];
    const b: string[] = [];
    await open((t) => a.push(t), () => undefined);
    await open((t) => b.push(t), () => undefined);
    receive({ session: 1, kind: 'phrase', text: 'old' });
    receive({ session: 2, kind: 'phrase', text: 'new' });
    expect(a).toEqual([]);
    expect(b).toEqual(['new']);
  });
});
