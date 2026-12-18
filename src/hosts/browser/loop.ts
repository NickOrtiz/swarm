/**
 * requestAnimationFrame loop that pauses while the tab is hidden and clamps
 * long frame gaps, so the simulation never "catches up" in a burst.
 *
 * Optional `targetFps`: frames are skipped until enough time has passed, and
 * the skipped time is handed to the next tick, so slower drawing never slows
 * the simulation down (see `app/frame-rate.ts`).
 */
export interface LoopOptions {
  targetFps?: () => number;
}

export function startLoop(tick: (dtMs: number) => void, maxDtMs = 100, options: LoopOptions = {}): () => void {
  let raf = 0;
  let last = 0;
  let running = true;

  const frame = (t: number) => {
    if (!running) return;
    const elapsed = last ? t - last : 16;
    const fps = options.targetFps?.() ?? 0;
    // A little slack (0.75 of the interval) so a 60 Hz display lands on 30 / 15 fps cleanly.
    if (fps > 0 && last && elapsed < (1000 / fps) * 0.75) {
      raf = requestAnimationFrame(frame);
      return;
    }
    last = t;
    tick(Math.min(elapsed, maxDtMs));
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
