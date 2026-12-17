/**
 * Raw pointer samples on the stage, normalized to the surface (0..1). The app
 * recognizes gestures from them (tap = poke, stroke = pet, wiggle = tickle,
 * press-and-drag = pick up, press-and-hold = squish) and runs catch.
 * The pointer is captured on press so a drag can leave the stage.
 */
export function bindPointer(
  el: HTMLElement,
  emit: (p: { kind: 'move' | 'down' | 'up' | 'leave'; t: number; x: number; y: number }) => void,
  /** Optional: refuse a press (it then goes nowhere), e.g. a click that should pass through to the app below. */
  acceptPress?: (clientX: number, clientY: number) => boolean,
): () => void {
  const norm = (ev: PointerEvent) => {
    const r = el.getBoundingClientRect();
    const clamp = (v: number) => Math.min(1, Math.max(0, v));
    return { x: clamp((ev.clientX - r.left) / r.width), y: clamp((ev.clientY - r.top) / r.height) };
  };
  let down = false;
  const move = (ev: PointerEvent) => emit({ kind: 'move', t: ev.timeStamp, ...norm(ev) });
  const press = (ev: PointerEvent) => {
    if (ev.button !== 0) return;
    if (acceptPress && !acceptPress(ev.clientX, ev.clientY)) return;
    down = true;
    try {
      el.setPointerCapture(ev.pointerId);
    } catch {
      /* synthetic events may not be capturable */
    }
    emit({ kind: 'down', t: ev.timeStamp, ...norm(ev) });
  };
  const release = (ev: PointerEvent) => {
    if (!down) return;
    down = false;
    emit({ kind: 'up', t: ev.timeStamp, ...norm(ev) });
  };
  const leave = (ev: PointerEvent) => {
    if (down) return; // captured drag: keep going
    emit({ kind: 'leave', t: ev.timeStamp, ...norm(ev) });
  };
  const cancel = (ev: PointerEvent) => {
    down = false;
    emit({ kind: 'leave', t: ev.timeStamp, ...norm(ev) });
  };
  el.addEventListener('pointermove', move);
  el.addEventListener('pointerdown', press);
  el.addEventListener('pointerup', release);
  el.addEventListener('pointerleave', leave);
  el.addEventListener('pointercancel', cancel);
  return () => {
    el.removeEventListener('pointermove', move);
    el.removeEventListener('pointerdown', press);
    el.removeEventListener('pointerup', release);
    el.removeEventListener('pointerleave', leave);
    el.removeEventListener('pointercancel', cancel);
  };
}

export interface ShortcutMap {
  [key: string]: { down?: () => void; up?: () => void; label: string };
}

/** Global keyboard shortcuts, ignored while typing in form fields. */
export function bindShortcuts(map: ShortcutMap): () => void {
  const typing = (t: EventTarget | null) =>
    t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
  const keyOf = (ev: KeyboardEvent) => (ev.key === ' ' ? 'Space' : ev.key.length === 1 ? ev.key.toLowerCase() : ev.key);
  const down = (ev: KeyboardEvent) => {
    const k = keyOf(ev);
    // Escape (privacy stop) works everywhere, even in a text field.
    if (k !== 'Escape' && typing(ev.target)) return;
    if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
    const entry = map[k];
    if (!entry?.down) return;
    if (k === 'Space' && ev.target instanceof HTMLButtonElement) return; // let Space press buttons
    ev.preventDefault();
    if (!ev.repeat) entry.down();
  };
  const up = (ev: KeyboardEvent) => {
    const entry = map[keyOf(ev)];
    if (!entry?.up || typing(ev.target)) return;
    ev.preventDefault();
    entry.up();
  };
  window.addEventListener('keydown', down);
  window.addEventListener('keyup', up);
  return () => {
    window.removeEventListener('keydown', down);
    window.removeEventListener('keyup', up);
  };
}
