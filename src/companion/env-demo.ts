import type { DesktopEnvironment, Occluder } from '../spatial/environment';
import { h } from '../hosts/browser/dom';

/**
 * `?env=demo`: two stand-in windows in a browser tab, so perching (M9.2) can be tried without the
 * desktop app. Drag one by its body, close it with ×, and it comes back after a few seconds. The page
 * gets the same normalised environment a desktop adapter gives (plain rectangles, frontmost first).
 * Clearly labelled; nothing here is a real window.
 */
export function mountEnvDemo(root: HTMLElement, onChange: (env: DesktopEnvironment) => void): () => void {
  const W = () => window.innerWidth;
  const H = () => window.innerHeight;
  const specs = [
    { id: 'demo-a', label: 'Demo window A', x: 0.46, y: 380, w: 520, h: 300 },
    { id: 'demo-b', label: 'Demo window B', x: 0.14, y: 560, w: 620, h: 260 },
  ];
  // Front to back.
  let order = specs.map((s) => s.id);
  const closed = new Map<string, number>();
  const els = new Map<string, HTMLElement>();
  for (const s of specs) {
    const close = h('button', { type: 'button', class: 'env-demo-close', 'aria-label': `Close ${s.label}` }, '×');
    const el = h('div', { class: 'env-demo', role: 'group', 'aria-label': `${s.label} (stand-in, not a real window)` }, h('span', {}, `${s.label} · drag me · stand-in`), close);
    el.style.left = `${Math.round(W() * s.x)}px`;
    el.style.top = `${s.y}px`;
    el.style.width = `${s.w}px`;
    el.style.height = `${s.h}px`;
    close.addEventListener('click', (ev) => {
      ev.stopPropagation();
      el.hidden = true;
      closed.set(s.id, performance.now() + 6000);
      emit();
    });
    let drag: { dx: number; dy: number } | null = null;
    el.addEventListener('pointerdown', (ev) => {
      if ((ev.target as HTMLElement).closest('button')) return;
      order = [s.id, ...order.filter((id) => id !== s.id)];
      restack();
      drag = { dx: ev.clientX - el.offsetLeft, dy: ev.clientY - el.offsetTop };
      el.setPointerCapture(ev.pointerId);
      emit();
    });
    el.addEventListener('pointermove', (ev) => {
      if (!drag) return;
      el.style.left = `${ev.clientX - drag.dx}px`;
      el.style.top = `${Math.max(0, ev.clientY - drag.dy)}px`;
      emit();
    });
    el.addEventListener('pointerup', () => (drag = null));
    els.set(s.id, el);
    root.append(el);
  }
  function restack(): void {
    order.forEach((id, i) => (els.get(id)!.style.zIndex = String(20 - i)));
  }
  function env(): DesktopEnvironment {
    const occluders: Occluder[] = order
      .filter((id) => !els.get(id)!.hidden)
      .map((id, z) => {
        const r = els.get(id)!.getBoundingClientRect();
        return { id, rect: { x: r.left, y: r.top, w: r.width, h: r.height }, z, floating: true, fullscreen: false, focused: z === 0 };
      });
    const screen = { x: 0, y: 0, w: W(), h: H() };
    return {
      surface: { w: W(), h: H() },
      monitors: [{ id: 'm0', rect: screen, workArea: screen, focused: true }],
      occluders,
      workspace: null,
      context: { fullscreen: false, locked: false, away: false },
      capabilities: { updates: 'pushed', focus: true, fullscreen: 'exact', workspaces: false, appCategory: false },
    };
  }
  function emit(): void {
    onChange(env());
  }
  const timer = window.setInterval(() => {
    const now = performance.now();
    for (const [id, at] of closed) {
      if (now < at) continue;
      closed.delete(id);
      els.get(id)!.hidden = false;
      emit();
    }
  }, 500);
  window.addEventListener('resize', emit);
  restack();
  emit();
  return () => {
    clearInterval(timer);
    window.removeEventListener('resize', emit);
    els.forEach((el) => el.remove());
  };
}
