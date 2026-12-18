import type { ListenerFeedback, OpenListener } from '../../perception/speech';
import { tauriInvoke, type Invoke } from './bridge';

/**
 * Mote's ears in the desktop app: the same `OpenListener` the browser's on-device listener fills, served
 * by the shell's native on-device recognizer (macOS: desktop/src-tauri/ears). World decides when to
 * listen (owner opt-in, only while Mote is out) and drops phrases without the name unread.
 *
 * The shell calls `window.__swarmEars(event)` with what it heard. Each start is a session; events from
 * any other session (a stopped or replaced one) are ignored. Events are data only.
 */
export type EarsEvent =
  | { session: number; kind: 'capturing'; on: boolean }
  | { session: number; kind: 'interim'; text: string }
  | { session: number; kind: 'phrase'; text: string }
  | { session: number; kind: 'end'; reason: string };

interface Session {
  id: number;
  onPhrase: (text: string) => void;
  onEnd: (reason: string) => void;
  feedback: ListenerFeedback;
}

/** The listener over a shell's invoke, and the handler the shell's events go to. */
export function shellListener(invoke: Invoke): { open: OpenListener; receive: (e: unknown) => void } {
  let next = 1;
  let current: Session | null = null;
  const receive = (raw: unknown) => {
    const e = raw as EarsEvent;
    if (!current || typeof e !== 'object' || e === null || e.session !== current.id) return;
    const s = current;
    switch (e.kind) {
      case 'capturing':
        s.feedback.capturing?.(e.on === true);
        break;
      case 'interim':
        if (typeof e.text === 'string') s.feedback.interim?.(e.text);
        break;
      case 'phrase':
        if (typeof e.text === 'string' && e.text.trim()) s.onPhrase(e.text);
        break;
      case 'end':
        current = null;
        s.feedback.capturing?.(false);
        s.onEnd(typeof e.reason === 'string' ? e.reason : 'Listening stopped.');
        break;
    }
  };
  const open: OpenListener = async (onPhrase, onEnd, feedback = {}) => {
    const session: Session = { id: next++, onPhrase, onEnd, feedback };
    current = session; // before asking: the first events can arrive before the answer
    try {
      await invoke('ears_start', { session: session.id, interim: Boolean(feedback.interim) });
    } catch (err) {
      if (current === session) current = null;
      throw new Error(typeof err === 'string' ? err : err instanceof Error ? err.message : 'Ears could not start.');
    }
    return {
      stop: () => {
        if (current !== session) return;
        current = null;
        feedback.capturing?.(false);
        void invoke('ears_stop').catch(() => undefined);
      },
    };
  };
  return { open, receive };
}

/** In the desktop shell: its native ears, with `window.__swarmEars` connected. Null in a browser. */
export function desktopListener(w: Window & typeof globalThis = window): OpenListener | null {
  const invoke = tauriInvoke(w);
  if (!invoke) return null;
  const { open, receive } = shellListener(invoke);
  Object.assign(w, { __swarmEars: receive });
  return open;
}
