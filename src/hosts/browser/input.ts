import type { InputEvent } from '../../core';

/**
 * Translates DOM pointer input on the stage into normalized, host-neutral
 * events. Pointer movement is ambient; a click is an intentional poke.
 */
export function bindPointer(el: HTMLElement, emit: (e: InputEvent) => void): () => void {
  let lastSent = 0;
  const norm = (ev: PointerEvent) => {
    const r = el.getBoundingClientRect();
    const clamp = (v: number) => Math.min(1, Math.max(0, v));
    return { x: clamp((ev.clientX - r.left) / r.width), y: clamp((ev.clientY - r.top) / r.height) };
  };
  const move = (ev: PointerEvent) => {
    // ~30 Hz is plenty for curiosity and keeps recordings small.
    if (ev.timeStamp - lastSent < 33) return;
    lastSent = ev.timeStamp;
    emit({ type: 'pointer.move', ...norm(ev) });
  };
  const leave = () => emit({ type: 'pointer.leave' });
  const click = (ev: PointerEvent) => {
    if (ev.button !== 0) return;
    emit({ type: 'interaction.poke', ...norm(ev) });
  };
  el.addEventListener('pointermove', move);
  el.addEventListener('pointerleave', leave);
  el.addEventListener('pointerup', click);
  return () => {
    el.removeEventListener('pointermove', move);
    el.removeEventListener('pointerleave', leave);
    el.removeEventListener('pointerup', click);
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
