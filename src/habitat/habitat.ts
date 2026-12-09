import type { RuntimeSnapshot } from '../core';
import { h } from '../hosts/browser/dom';

/**
 * The everyday view: the stage, a readable text alternative for whatever the
 * character is expressing, and always-visible privacy/motion controls.
 */
export interface HabitatBindings {
  characterName: string;
  snapshot(): RuntimeSnapshot;
  onText(l: (text: string, kind: string) => void): () => void;
  onChange(l: () => void): () => void;
  privacyStop(): void;
  privacyResume(): void;
  isReducedMotion(): boolean;
  setReducedMotion(v: boolean): void;
  isLabOpen(): boolean;
  toggleLab(): void;
}

export function mountHabitat(root: HTMLElement, b: HabitatBindings): { stage: HTMLElement; canvas: HTMLCanvasElement; dispose: () => void } {
  const canvas = h('canvas', {
    role: 'img',
    'aria-label': `${b.characterName}, a small particle creature. Its current expression is described below.`,
  });
  const stage = h('div', { class: 'stage', tabindex: 0, 'aria-describedby': 'readable' }, canvas);
  const sign = h('div', { class: 'sign', 'aria-hidden': 'true' });
  const readable = h('p', { id: 'readable', class: 'readable', 'aria-live': 'polite' });
  const stateChip = h('span', { class: 'chip' });
  const privacyBtn = h('button', { type: 'button', class: 'privacy' });
  const reducedBtn = h('button', { type: 'button', 'aria-pressed': 'false' }, 'Reduced motion');
  const labBtn = h('button', { type: 'button', 'aria-pressed': 'false' }, 'Laboratory (L)');

  privacyBtn.addEventListener('click', () => (b.snapshot().state === 'stopped' ? b.privacyResume() : b.privacyStop()));
  reducedBtn.addEventListener('click', () => b.setReducedMotion(!b.isReducedMotion()));
  labBtn.addEventListener('click', () => b.toggleLab());

  root.replaceChildren(
    stage,
    h(
      'div',
      { class: 'habitat-bar' },
      h('div', { class: 'readout' }, sign, readable),
      h(
        'div',
        { class: 'controls' },
        stateChip,
        h('span', { class: 'chip', title: 'No microphone is used in this milestone.' }, '🎙 off'),
        h('span', { class: 'chip', title: 'No network or AI is used in this milestone.' }, 'offline'),
        privacyBtn,
        reducedBtn,
        labBtn,
      ),
      h(
        'p',
        { class: 'hints' },
        'Click to poke · W wake · S sleep · D delight · hold Space to get attention · G gag · X dismiss · Esc privacy stop · P resume',
      ),
    ),
  );

  const refresh = () => {
    const s = b.snapshot();
    stateChip.textContent = s.state;
    const stopped = s.state === 'stopped';
    privacyBtn.textContent = stopped ? 'Resume (P)' : 'Privacy stop (Esc)';
    privacyBtn.classList.toggle('active', stopped);
    sign.textContent = s.current?.caption ?? '';
    reducedBtn.setAttribute('aria-pressed', String(b.isReducedMotion()));
    labBtn.setAttribute('aria-pressed', String(b.isLabOpen()));
    document.body.classList.toggle('privacy-stopped', stopped);
  };
  const offText = b.onText((text, kind) => {
    if (kind === 'cancel') return;
    readable.textContent = text;
  });
  const offChange = b.onChange(refresh);
  const timer = window.setInterval(refresh, 250);
  refresh();
  return {
    stage,
    canvas,
    dispose: () => {
      offText();
      offChange();
      clearInterval(timer);
    },
  };
}
