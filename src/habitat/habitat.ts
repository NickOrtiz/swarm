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
  audio: {
    status(): { source: 'microphone' | 'synthetic' | null; label: string; mock: boolean; level: number; active: boolean; error: string | null; available: boolean };
    startMicrophone(deviceId?: string): Promise<void>;
    stop(): void;
    listInputs(): Promise<Array<{ deviceId: string; label: string }>>;
  };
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
  const micBtn = h('button', { type: 'button', class: 'mic', 'aria-pressed': 'false' });
  const micChip = h('span', { class: 'chip mic-chip', role: 'status' });
  const meter = h('span', { class: 'meter', 'aria-hidden': 'true' }, h('span', { class: 'meter-fill' }));
  const inputSel = h('select', { 'aria-label': 'Audio input', hidden: true });
  const audioMsg = h('span', { class: 'audio-msg', role: 'status' });
  const refreshInputs = async () => {
    const inputs = await b.audio.listInputs();
    const labeled = inputs.some((i) => !/^Input \d+$/.test(i.label));
    inputSel.hidden = !labeled || inputs.length < 2;
    const current = inputSel.value;
    inputSel.replaceChildren(...inputs.map((i) => h('option', { value: i.deviceId }, i.label)));
    if (inputs.some((i) => i.deviceId === current)) inputSel.value = current;
  };
  micBtn.addEventListener('click', async () => {
    if (b.audio.status().source) return b.audio.stop();
    micBtn.disabled = true;
    await b.audio.startMicrophone(inputSel.hidden ? undefined : inputSel.value || undefined);
    micBtn.disabled = false;
    void refreshInputs();
    refresh();
  });
  inputSel.addEventListener('change', async () => {
    if (b.audio.status().source === 'microphone') {
      b.audio.stop();
      await b.audio.startMicrophone(inputSel.value);
    }
  });
  void refreshInputs();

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
        micBtn,
        inputSel,
        micChip,
        meter,
        h('span', { class: 'chip', title: 'No network or AI is used.' }, 'offline'),
        privacyBtn,
        reducedBtn,
        labBtn,
      ),
      h(
        'p',
        { class: 'hints' },
        'Click to poke · W wake · S sleep · D delight · hold Space to get attention · G gag · X dismiss · Esc privacy stop · P resume',
      ),
      audioMsg,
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

    const a = b.audio.status();
    micBtn.hidden = !a.available;
    micBtn.textContent = a.source === 'microphone' ? 'Stop mic' : '🎸 Music mode (mic)';
    micBtn.setAttribute('aria-pressed', String(a.source === 'microphone'));
    micChip.className = `chip mic-chip ${a.source === 'microphone' ? 'live' : a.source ? 'mock' : ''}`;
    micChip.textContent =
      a.source === 'microphone' ? `● MIC LIVE${a.active ? ' · hearing music' : ''}` : a.source ? `♪ ${a.label}` : '🎙 off';
    micChip.title = a.source === 'microphone' ? `${a.label} — analyzed locally, not recorded or sent anywhere` : '';
    meter.hidden = !a.source;
    (meter.firstElementChild as HTMLElement).style.width = `${Math.round(a.level * 100)}%`;
    audioMsg.textContent = a.error ?? (a.source === 'microphone' ? 'Listening locally for music only. Nothing is recorded or sent. Esc stops instantly.' : '');
  };
  const offText = b.onText((text, kind) => {
    if (kind === 'cancel') return;
    readable.textContent = text;
  });
  const offChange = b.onChange(refresh);
  const timer = window.setInterval(refresh, 100);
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
