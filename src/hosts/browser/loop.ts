/**
 * requestAnimationFrame loop that pauses while the tab is hidden and clamps
 * long frame gaps, so the simulation never "catches up" in a burst.
 */
export function startLoop(tick: (dtMs: number) => void, maxDtMs = 100): () => void {
  let raf = 0;
  let last = 0;
  let running = true;

  const frame = (t: number) => {
    if (!running) return;
    const dt = last ? Math.min(t - last, maxDtMs) : 16;
    last = t;
    tick(dt);
    raf = requestAnimationFrame(frame);
  };

  const onVisibility = () => {
    if (document.hidden) {
      cancelAnimationFrame(raf);
      raf = 0;
    } else if (running && !raf) {
      last = 0;
      raf = requestAnimationFrame(frame);
    }
  };

  document.addEventListener('visibilitychange', onVisibility);
  raf = requestAnimationFrame(frame);

  return () => {
    running = false;
    cancelAnimationFrame(raf);
    document.removeEventListener('visibilitychange', onVisibility);
  };
}
