import { parseScenario, parseTimedEvents, type HumorFrequency, type InputEvent, type Scenario, type TraceEntry } from '../core';
import { downloadText, h } from '../hosts/browser/dom';
import type { LabStageTuning, LabVoice, LabWorld, TuningValues } from './types';
import { mountVoiceLab } from './voice-lab';

/**
 * Developer-facing Laboratory: triggers, tuning, presets, seeded scenario
 * replay, recording and a timeline. Character-independent: everything
 * character-specific arrives through LabWorld.
 */
export function mountLaboratory(root: HTMLElement, world: LabWorld, extras: { voice?: LabVoice; stage?: LabStageTuning } = {}): () => void {
  const cleanups: Array<() => void> = [];
  const voiceLab = extras.voice ? mountVoiceLab(extras.voice) : null;
  if (voiceLab) cleanups.push(voiceLab.cleanup);
  const name = world.characterName;

  // ── status ───────────────────────────────────────────────────────────────
  const stState = h('output', { class: 'mono' });
  const stIntent = h('output', { class: 'mono' });
  const stTime = h('output', { class: 'mono' });
  const stScenario = h('output', { class: 'mono' });
  const stContext = h('output', { class: 'mono' });
  const status = section(
    'Status',
    h(
      'dl',
      { class: 'kv' },
      h('dt', {}, 'State'),
      h('dd', {}, stState),
      h('dt', {}, 'Intent'),
      h('dd', {}, stIntent),
      h('dt', {}, 'Time · fps'),
      h('dd', {}, stTime),
      h('dt', {}, 'Playback'),
      h('dd', {}, stScenario),
      h('dt', {}, 'Context'),
      h('dd', {}, stContext),
    ),
  );

  // ── triggers ─────────────────────────────────────────────────────────────
  const send = (e: InputEvent) => () => world.dispatch(e);
  const humorSel = h(
    'select',
    { 'aria-label': 'Humor frequency', onchange: () => world.setHumor(humorSel.value as HumorFrequency) },
    ...(['off', 'low', 'normal'] as const).map((f) => h('option', { value: f }, f)),
  );
  const quietBox = h('input', { type: 'checkbox', onchange: () => world.setQuiet(quietBox.checked) });
  const triggers = section(
    'Triggers',
    h(
      'div',
      { class: 'grid-buttons' },
      btn('Wake (W)', send({ type: 'command.wake' })),
      btn('Sleep (S)', send({ type: 'command.sleep' })),
      btn('Delight (D)', send({ type: 'command.delight' })),
      btn('Poke', send({ type: 'interaction.poke' })),
      btn('Attend', send({ type: 'attention.request' })),
      btn('Release', send({ type: 'attention.release' })),
      btn('Warning', send({ type: 'warning.raise', message: 'Example warning (mock): something needs your attention.' })),
      btn('Dismiss warning', send({ type: 'warning.dismiss' })),
    ),
    h('p', { class: 'sub' }, 'Scripted gags ', h('span', { class: 'badge mock' }, 'MOCK')),
    h(
      'div',
      { class: 'grid-buttons' },
      ...world.gags.map((g, i) =>
        btn(`${g.caption}${i === 0 ? ' (G)' : ''}`, send({ type: 'reference.recognized', referenceId: g.id, mock: true })),
      ),
      btn('Dismiss gag (X)', send({ type: 'gag.dismiss' })),
    ),
    h('p', { class: 'sub' }, 'Faces (or type an emoji: 😢 😡 😳 🤪 😬 🙂)'),
    h(
      'div',
      { class: 'grid-buttons' },
      ...(['smile', 'sad', 'angry', 'embarrassed', 'goofy', 'cringe'] as const).map((f) => btn(f, () => void world.submitPrompt(`make a ${f === 'smile' ? 'happy' : f} face`))),
    ),
    h('p', { class: 'sub' }, 'Everyday habits (spontaneous while idle)'),
    h(
      'div',
      { class: 'grid-buttons' },
      ...world.habits.filter((hb) => !hb.rare && !hb.when).map((hb) => btn(hb.id, send({ type: 'habit.trigger', habitId: hb.id }))),
    ),
    h('p', { class: 'sub' }, 'Rare behaviours (about one every five idle minutes)'),
    h(
      'div',
      { class: 'grid-buttons' },
      ...world.habits.filter((hb) => hb.rare && !hb.when).map((hb) => btn(hb.id, send({ type: 'habit.trigger', habitId: hb.id }))),
    ),
    h('label', { class: 'row' }, 'Humor ', humorSel),
    h('label', { class: 'row', title: 'Company without initiative: no habits, gags, cursor curiosity, wandering or sounds. Anything you do still gets a response.' }, quietBox, ' Quiet mode'),
  );

  // ── tuning ───────────────────────────────────────────────────────────────
  const sliders = new Map<string, { input: HTMLInputElement; out: HTMLOutputElement }>();
  const tuningRows = world.controls.map((c) => {
    const id = `tune-${c.key}`;
    const input = h('input', {
      id,
      type: 'range',
      min: c.min,
      max: c.max,
      step: c.step,
      'aria-describedby': `${id}-hint`,
      oninput: () => {
        world.setTuning({ ...world.getTuning(), [c.key]: Number(input.value) });
        out.value = fmt(Number(input.value));
      },
    });
    const out = h('output', { for: id, class: 'mono' });
    sliders.set(c.key, { input, out });
    return h(
      'div',
      { class: 'slider' },
      h('label', { for: id }, c.label),
      input,
      out,
      h('small', { id: `${id}-hint` }, c.hint),
    );
  });
  const reduced = h('input', {
    type: 'checkbox',
    onchange: () => world.setTuning({ ...world.getTuning(), reducedMotion: reduced.checked }),
  });
  const pause = h('input', { type: 'checkbox', onchange: () => world.setPaused(pause.checked) });
  const speed = h('input', {
    type: 'range',
    min: 0.25,
    max: 2,
    step: 0.25,
    value: 1,
    'aria-label': 'Simulation speed',
    oninput: () => world.setSpeed(Number(speed.value)),
  });
  const tuning = section(
    'Tuning',
    ...tuningRows,
    h('label', { class: 'row' }, reduced, ' Reduced motion (M)'),
    h('label', { class: 'row' }, pause, ' Pause simulation (.)'),
    h('div', { class: 'row' }, h('span', {}, 'Speed'), speed, btn('Step frame', () => world.stepFrame())),
  );

  // ── artificial life (M9.3) ───────────────────────────────────────────────
  const driveRows = (['energy', 'boredom', 'social'] as const).map((d) => {
    const meter = h('meter', { min: 0, max: 1, low: 0.35, high: 0.6, optimum: 0.5, 'aria-label': `${d} drive` });
    const out = h('output', { class: 'mono' });
    return { d, meter, out, row: h('div', { class: 'row' }, h('span', { class: 'drive-name' }, d), meter, out) };
  });
  const lifeRate = h('p', { class: 'sub mono' });
  const lifeWhy = h('p', { class: 'msg', role: 'status' });
  const lifeBody = h('tbody', {});
  const lifeHidden = h('p', { class: 'sub' });
  const simOut = h('pre', { class: 'trace', 'aria-live': 'polite' });
  const simulate = (hours: number) => () => {
    const r = world.simulateAutonomy(hours);
    const end = r.hourly.at(-1);
    simOut.textContent = [
      `${hours} h awake and alone (seed ${world.seed}, current tuning and context; the live world is untouched)`,
      `${r.total} habits · ${r.perHour.toFixed(1)} an hour · back-to-back repeats: ${r.backToBack}`,
      ...r.counts.map((c) => `  ${c.id.padEnd(16)} ${String(c.plays).padStart(4)}  ${((100 * c.plays) / Math.max(1, r.total)).toFixed(0).padStart(3)}%`),
      end ? `drives at the end: energy ${end.energy.toFixed(2)} · boredom ${end.boredom.toFixed(2)} · social ${end.social.toFixed(2)}` : '',
    ].join('\n');
  };
  const life = section(
    'Artificial life (M9.3)',
    h('p', { class: 'sub' }, 'Drives are short-lived moods that nudge which habit comes next; they never change the traits. Tune the pulls with the “Life ·” sliders under Tuning; presets save them.'),
    ...driveRows.map((x) => x.row),
    lifeRate,
    lifeWhy,
    h(
      'div',
      { class: 'life-scroll' },
      h(
      'table',
      { class: 'life-table' },
      h('caption', { class: 'sub' }, 'Habits in context now: status, share of the next pick, score parts'),
      h(
        'thead',
        {},
        h(
          'tr',
          {},
          ...[
            ['habit', 'habit (* rare)'],
            ['now', 'status'],
            ['pick', 'share of the next pick'],
            ['fit', 'context fit'],
            ['mood', 'drive influence'],
            ['new', 'novelty'],
            ['cost', 'interruption cost'],
            ['/h', 'plays this hour / cap'],
          ].map(([c, title]) => h('th', { scope: 'col', title }, c)),
        ),
      ),
      lifeBody,
      ),
    ),
    lifeHidden,
    h('div', { class: 'grid-buttons' }, btn('Fast-forward 1 h', simulate(1)), btn('Fast-forward 8 h', simulate(8))),
    simOut,
  );
  const moodWord = (d: string, v: number) =>
    d === 'energy' ? (v >= 0.6 ? 'lively' : v <= 0.35 ? 'sleepy' : 'steady') : d === 'boredom' ? (v >= 0.6 ? 'restless' : v <= 0.2 ? 'content' : 'mild') : v >= 0.8 ? 'alone a while' : v <= 0.2 ? 'just saw you' : 'some time';
  const refreshLife = () => {
    const rep = world.autonomy();
    for (const { d, meter, out } of driveRows) {
      meter.value = rep.drives[d];
      out.value = `${rep.drives[d].toFixed(2)} ${moodWord(d, rep.drives[d])}`;
    }
    lifeRate.textContent = `habit rate ×${rep.rate.toFixed(2)} (from energy)`;
    const c = rep.lastChoice;
    lifeWhy.textContent = c ? `Last: ${c.habitId} at ${(c.at / 1000).toFixed(0)} s — ${c.why}.` : 'No habit chosen on its own yet.';
    const order = { ready: 0, cooldown: 1, repeat: 2, 'hourly cap': 3, context: 4 } as const;
    const shown = rep.habits.filter((x) => x.status !== 'context').sort((a, b) => order[a.status] - order[b.status] || (b.share ?? 0) - (a.share ?? 0) || (b.score?.score ?? 0) - (a.score?.score ?? 0));
    const n2 = (v: number | undefined) => (v === undefined ? '—' : v.toFixed(1));
    lifeBody.replaceChildren(
      ...shown.map((x) =>
        h(
          'tr',
          { class: `life-${x.status.replace(' ', '-')}` },
          h('th', { scope: 'row' }, `${x.id}${x.rare ? '*' : ''}`),
          h('td', {}, x.status === 'cooldown' ? `wait ${Math.ceil((x.readyInMs ?? 0) / 1000)}s` : x.status === 'hourly cap' ? 'capped' : x.status),
          h('td', { class: 'mono' }, x.share === undefined ? '—' : `${(x.share * 100).toFixed(0)}%`),
          h('td', { class: 'mono' }, n2(x.score?.fit)),
          h('td', { class: 'mono' }, n2(x.score?.drive)),
          h('td', { class: 'mono' }, n2(x.score?.novelty)),
          h('td', { class: 'mono' }, n2(x.score?.cost)),
          h('td', { class: 'mono' }, `${x.playsThisHour}/${x.cap}`),
        ),
      ),
    );
    const hidden = rep.habits.length - shown.length;
    lifeHidden.textContent = hidden ? `${hidden} more wait for another season, weather or time of day.` : '';
  };

  // ── presets ──────────────────────────────────────────────────────────────
  const presetSel = h('select', { 'aria-label': 'Preset' });
  const presetName = h('input', { type: 'text', placeholder: 'New preset name', maxlength: 48, 'aria-label': 'New preset name' });
  const presetMsg = h('p', { class: 'msg', role: 'status' });
  const importInput = h('input', { type: 'file', accept: 'application/json', hidden: true });
  const fillPresets = () => {
    presetSel.replaceChildren(
      ...world.presets.list().map((p) => h('option', { value: p.name }, `${p.approved ? '★ ' : ''}${p.name}`)),
    );
  };
  const selected = () => world.presets.list().find((p) => p.name === presetSel.value);
  importInput.addEventListener('change', async () => {
    const file = importInput.files?.[0];
    if (!file) return;
    try {
      const r = world.presets.importJson(await file.text());
      presetMsg.textContent = `Imported ${r.imported}, rejected ${r.rejected}.`;
      fillPresets();
    } catch (e) {
      presetMsg.textContent = `Import failed: ${(e as Error).message}`;
    }
    importInput.value = '';
  });
  const presets = section(
    'Presets',
    h('div', { class: 'row' }, presetSel),
    h(
      'div',
      { class: 'grid-buttons' },
      btn('Load', () => {
        const p = selected();
        if (!p) return;
        world.setTuning(p.tuning);
        presetMsg.textContent = `Loaded “${p.name}”.`;
      }),
      btn('Delete', () => {
        const p = selected();
        if (!p) return;
        if (p.approved) {
          presetMsg.textContent = 'Approved presets are read-only.';
          return;
        }
        world.presets.remove(p.name);
        fillPresets();
        presetMsg.textContent = `Deleted “${p.name}”.`;
      }),
    ),
    h(
      'div',
      { class: 'row' },
      presetName,
      btn('Save', () => {
        try {
          world.presets.save(presetName.value.trim(), world.getTuning());
          fillPresets();
          presetSel.value = presetName.value.trim();
          presetMsg.textContent = `Saved “${presetName.value.trim()}”.`;
          presetName.value = '';
        } catch (e) {
          presetMsg.textContent = (e as Error).message;
        }
      }),
    ),
    h(
      'div',
      { class: 'grid-buttons' },
      btn('Export JSON', () => downloadText('swarm-presets.json', world.presets.exportJson())),
      btn('Import JSON', () => importInput.click()),
    ),
    importInput,
    presetMsg,
  );

  // ── scenarios, seed & recording ─────────────────────────────────────────
  const scenSel = h(
    'select',
    { 'aria-label': 'Scenario' },
    ...world.scenarios.map((s) => h('option', { value: s.id }, s.title)),
  );
  const scenDesc = h('p', { class: 'sub' });
  const showDesc = () => {
    const s = world.scenarios.find((x) => x.id === scenSel.value);
    scenDesc.textContent = s ? `${s.description} (seed ${s.seed})` : '';
  };
  scenSel.addEventListener('change', showDesc);
  showDesc();
  const seedInput = h('input', { type: 'number', min: 0, step: 1, 'aria-label': 'Seed', class: 'seed' });
  let lastRecording: Scenario | null = null;
  const recBtn = btn('● Record', () => {
    if (world.recording) {
      const events = world.stopRecording();
      const durationMs = (events.at(-1)?.at ?? 0) + 3000;
      try {
        lastRecording = parseScenario({
          id: 'recording',
          title: 'Live recording',
          description: 'Recorded in the Laboratory.',
          mock: true,
          seed: world.seed,
          durationMs,
          events: parseTimedEvents(events),
        });
        recMsg.textContent = `Recorded ${events.length} events (${(durationMs / 1000).toFixed(1)} s).`;
      } catch (e) {
        recMsg.textContent = `Recording invalid: ${(e as Error).message}`;
      }
    } else {
      // Recording starts from a fresh, seeded world so it replays exactly.
      world.reset(world.seed);
      world.startRecording();
      recMsg.textContent = 'Recording… interact, then press Stop.';
    }
  });
  const recMsg = h('p', { class: 'msg', role: 'status' });
  const scenarios = section(
    'Scenarios & replay',
    h('div', { class: 'row' }, scenSel),
    scenDesc,
    h(
      'div',
      { class: 'grid-buttons' },
      btn('▶ Play', () => {
        const s = world.scenarios.find((x) => x.id === scenSel.value);
        if (s) world.playScenario(s);
      }),
      btn('■ Stop', () => world.stopScenario()),
    ),
    h('div', { class: 'row' }, h('span', {}, 'Seed'), seedInput, btn('Reset world', () => world.reset(Number(seedInput.value) || 0))),
    h(
      'div',
      { class: 'grid-buttons' },
      recBtn,
      btn('▶ Replay recording', () => {
        if (lastRecording) world.playScenario(lastRecording);
        else recMsg.textContent = 'Nothing recorded yet.';
      }),
      btn('Export recording', () => {
        if (lastRecording) downloadText('swarm-recording.json', JSON.stringify(lastRecording, null, 2));
      }),
    ),
    recMsg,
  );

  // ── proposals: mock performance previews ───────────────────────────────
  const nextResultBtn = btn('Next result →', () => world.previewNextResult());
  // ── seasons & weather ───────────────────────────────────────────────────
  const occasionSel = h(
    'select',
    { 'aria-label': 'Occasion preview' },
    h('option', { value: '' }, `Today (calendar): ${world.occasionsToday.join(', ')}`),
    ...world.allOccasions.map((o) => h('option', { value: o }, `Preview: ${o}`)),
  );
  occasionSel.addEventListener('change', () => world.setOccasionOverride(occasionSel.value ? [occasionSel.value] : null));
  const weatherSel = h(
    'select',
    { 'aria-label': 'Mock weather' },
    h('option', { value: '' }, 'No weather source'),
    ...world.allWeather.map((w) => h('option', { value: w }, `${w} (mock)`)),
  );
  weatherSel.addEventListener('change', () => world.setMockWeather(weatherSel.value || null));
  const dailyWordBox = h('input', { type: 'checkbox' });
  dailyWordBox.checked = world.dailyWord;
  dailyWordBox.addEventListener('change', () => world.setDailyWord(dailyWordBox.checked));
  // ── Knowledge (M5): real local retrieval over the loaded vault ────────────
  const kInfo = h('p', { class: 'sub' });
  const kLast = h('pre', { class: 'trace' });
  const SAMPLES = [
    'Why is my canvas blurry on retina screens?',
    'Does sort mutate the array?',
    'What is the Node LTS version?',
    "What's the coffee to water ratio for pour over?",
    'How do I fix a blurry canvas',
    'What is the capital of Peru?',
    'What is prompt injection?',
  ];
  const knowledge = section(
    'Knowledge (M5)',
    kInfo,
    h('p', { class: 'sub' }, 'Ask in the Habitat prompt, or try a sample: known answer, stale note, conflicting notes, superseded note, missing topic, injected text.'),
    h(
      'div',
      { class: 'grid-buttons' },
      ...SAMPLES.map((q) => h('button', { type: 'button', onclick: () => (kInfo.dataset.err = world.submitPrompt(q) ?? '') }, q)),
      h('button', { type: 'button', onclick: () => world.submitPrompt('next result') }, 'Next result'),
    ),
    kLast,
  );
  // ── display library (gallery): preview each display; approval is recorded in code ──
  const kinds = ['all', ...new Set(world.displays.map((d) => d.kind))];
  const kindSel = h('select', { 'aria-label': 'Show displays of kind' }, ...kinds.map((k) => h('option', { value: k }, k)));
  const galleryList = h('div', { class: 'gallery' });
  const galleryInfo = h('p', { class: 'sub mono', role: 'status' });
  const stopGallery = h('button', { type: 'button', onclick: () => world.stopDisplayPreview() }, '■ Stop preview');
  const renderGallery = () => {
    const pick = kindSel.value;
    galleryList.replaceChildren(
      ...world.displays
        .filter((d) => pick === 'all' || d.kind === pick)
        .map((d) =>
          h(
            'div',
            { class: `gallery-item${world.displayPreviewing === d.id ? ' on' : ''}` },
            h(
              'button',
              {
                type: 'button',
                title: `${d.text}\nProvenance: ${d.provenance}\nReduced motion: ${d.reducedMotion}\nTags: ${d.tags.join(', ')}`,
                onclick: () => (galleryInfo.textContent = world.previewDisplay(d.id) ?? `${d.label}: ${d.text}`),
              },
              d.label,
            ),
            h('span', { class: `badge status-${d.status}` }, d.status === 'approved' && d.decided ? `approved ${d.decided}` : d.status),
            h('span', { class: 'sub' }, d.kind),
          ),
        ),
    );
    stopGallery.disabled = world.displayPreviewing === null;
  };
  kindSel.addEventListener('change', renderGallery);
  const gallery = section(
    'Display library',
    h('p', { class: 'sub' }, 'Everything the dots can become. Click to preview (mock: nothing is searched or saved). Hover for the readable text, provenance and reduced-motion behaviour. Approval is a dated change in the library, made by the director.'),
    h('div', { class: 'row' }, kindSel, stopGallery),
    galleryList,
    galleryInfo,
  );
  let galleryShown: string | null | undefined;
  const refreshGallery = () => {
    if (world.displayPreviewing === galleryShown) return;
    galleryShown = world.displayPreviewing;
    renderGallery();
  };

  // ── Iris (guest character) ───────────────────────────────────────────────
  const irisSel = h('select', { 'aria-label': 'When Iris speaks up' }, h('option', { value: 'gaps' }, 'when notes come up short'), h('option', { value: 'all' }, 'after every search'), h('option', { value: 'off' }, 'only when asked'));
  irisSel.value = world.irisMode;
  irisSel.addEventListener('change', () => world.setIrisMode(irisSel.value as 'off' | 'gaps' | 'all'));
  const readSel = h('select', { 'aria-label': 'When Iris reads Mote’s answers aloud' }, h('option', { value: 'off' }, 'never'), h('option', { value: 'long' }, 'long answers'), h('option', { value: 'all' }, 'every answer'));
  readSel.value = world.readAloud;
  readSel.addEventListener('change', () => world.setReadAloud(readSel.value as 'off' | 'long' | 'all'));
  const irisInfo = h('p', { class: 'sub mono' });
  const iris = section(
    'Iris (guest)',
    h('p', { class: 'sub' }, 'The swarm’s verbal status voice: the dots circle up into a red eye and it reports. Speaks aloud only with Voice on, using an on-device voice; the text is always in the conversation.'),
    h('label', { class: 'row' }, 'Speaks up ', irisSel),
    h('label', { class: 'row', title: 'Mote finds the answer and shows it; Iris reads it aloud. Only with Voice on and an on-device voice. The text is always in the conversation.' }, 'Reads answers aloud ', readSel),
    h(
      'div',
      { class: 'grid-buttons' },
      h('button', { type: 'button', onclick: () => world.irisReport('status') }, 'Status check'),
      h('button', { type: 'button', onclick: () => world.irisReport('search') }, 'Report last search'),
      h('button', { type: 'button', onclick: () => world.irisReport('intro') }, 'Introduce'),
    ),
    irisInfo,
  );
  const refreshIris = () => {
    irisInfo.textContent = `voice: ${world.irisVoice ?? 'no on-device voice found (text only)'}`;
  };
  refreshIris();
  setTimeout(refreshIris, 1500); // voices load asynchronously in some browsers
  // ── Stage (spatial embodiment, S0) ───────────────────────────────────────
  const stageSliders = new Map<string, { input: HTMLInputElement; out: HTMLOutputElement }>();
  const st = extras.stage;
  const stageWho = h('select', { 'aria-label': 'Whose movement' }, ...(st?.characters ?? []).map((c) => h('option', { value: c.id }, c.name)));
  const who = () => stageWho.value || st?.characters[0]?.id || '';
  const stageRows = (st?.controls ?? []).map((c) => {
    const id = `stage-${c.key}`;
    const input = h('input', {
      id,
      type: 'range',
      min: c.min,
      max: c.max,
      step: c.step,
      'aria-describedby': `${id}-hint`,
      oninput: () => {
        st!.set(who(), { ...st!.get(who()), [c.key]: Number(input.value) });
        out.value = fmt(Number(input.value));
      },
    });
    const out = h('output', { for: id, class: 'mono' });
    stageSliders.set(c.key, { input, out });
    return h('div', { class: 'slider' }, h('label', { for: id }, c.label), input, out, h('small', { id: `${id}-hint` }, c.hint));
  });
  const travel = section(
    'Travel between devices',
    h('p', { class: 'sub' }, 'Opens a page with three pretend devices side by side, sharing one ', name, '. Nothing is sent anywhere. ', h('span', { class: 'badge mock' }, 'MOCK')),
    h('div', { class: 'grid-buttons' }, h('button', { type: 'button', onclick: () => void window.open('/travel.html', 'swarm-travel') }, 'Open Travel')),
  );
  const stage = section(
    'Stage (camera)',
    h('p', { class: 'sub' }, 'Opens a separate window with your camera picture and Mote in it, for OBS to capture (Window Capture, then Virtual Camera for Zoom or Meet). The camera starts only when you press Start camera there; vision runs on this machine; nothing is recorded or uploaded. Esc in that window stops the camera. First run: pnpm vision:setup.'),
    h('div', { class: 'grid-buttons' }, h('button', { type: 'button', onclick: () => void window.open('/stage.html', 'swarm-stage', 'width=1280,height=760') }, 'Open Stage')),
    ...(st
      ? [
          h('p', { class: 'sub' }, 'How each character moves around you there (a guest uses its own while it fronts). Changes apply live in an open Stage window.'),
          h('label', { class: 'row' }, 'Movement of ', stageWho),
          ...stageRows,
          h('div', { class: 'grid-buttons' }, btn('Reset movement to approved', () => st.reset(who()))),
        ]
      : []),
  );
  // ── Void (guest character) ───────────────────────────────────────────────
  const voidInfo = h('p', { class: 'sub mono' });
  const voidSection = section(
    'Void (guest)',
    h('p', { class: 'sub' }, 'The swarm’s interpretive voice (proposed): the dots gather into a black hole, with an unlit centre, a bright ring and a tilted disk of light. Without an AI model it can only introduce itself. Speaks aloud only with Voice on, using an on-device voice.'),
    h('div', { class: 'grid-buttons' }, h('button', { type: 'button', onclick: () => world.voidIntro() }, 'Introduce')),
    voidInfo,
  );
  const refreshVoid = () => {
    voidInfo.textContent = `voice: ${world.voidVoice ?? 'no on-device voice found (text only)'}`;
  };
  refreshVoid();
  setTimeout(refreshVoid, 1500);

  const refreshKnowledge = () => {
    const k = world.knowledgeStatus();
    if (!k) {
      kInfo.textContent = 'No knowledge source loaded.';
      kLast.textContent = '';
      return;
    }
    kInfo.textContent = `${k.label}: ${k.notes} notes${k.skipped.length ? `, ${k.skipped.length} skipped (${k.skipped.map((s) => `${s.path}: ${s.reason}`).join('; ')})` : ''}. Read-only. Search is local full-text; answers quote notes (no model).${kInfo.dataset.err ? ` — ${kInfo.dataset.err}` : ''}`;
    const l = k.last;
    kLast.textContent = l
      ? [
          `query: ${l.query}`,
          `sufficiency: ${l.sufficiency} · freshness: ${l.freshness}${l.staleReasons.length ? ` (${l.staleReasons.join('; ')})` : ''}`,
          `results: ${l.results.length ? l.results.map((r, i) => (i === l.focus ? `[${r}]` : r)).join(', ') : '(none)'}`,
          l.conflicts.length ? `conflicts: ${l.conflicts.join(', ')}` : '',
        ]
          .filter(Boolean)
          .join('\n')
      : 'No search yet.';
  };
  const seasons = section(
    'Seasons, weather & rituals',
    h(
      'p',
      { class: 'sub' },
      'Holidays come from the local calendar only. Live weather is opt-in from the Habitat (Weather). A mock weather chosen here overrides it and stays labeled mock.',
    ),
    h('label', { class: 'row' }, dailyWordBox, ' Daily word ritual (once a day, after 30 s of calm idle)'),
    h('label', { class: 'row' }, 'Occasion ', occasionSel),
    h('label', { class: 'row' }, 'Weather ', weatherSel, h('span', { class: 'badge mock' }, 'MOCK')),
    h('p', { class: 'sub' }, 'Seasonal and weather habits (eligible only in matching context; buttons play them anyway)'),
    h(
      'div',
      { class: 'grid-buttons' },
      ...world.habits.filter((hb) => hb.when).map((hb) => btn(hb.id, () => world.dispatch({ type: 'habit.trigger', habitId: hb.id }))),
    ),
  );

  const proposals = section(
    'Proposals (mock previews)',
    h('p', { class: 'sub' }, 'Auditions of proposed performances. Not real retrieval — nothing is searched.'),
    h(
      'div',
      { class: 'grid-buttons' },
      btn('Retrieval: found (3 results)', () => world.previewRetrieval(true)),
      btn('Retrieval: slow search (5 s)', () => world.previewRetrieval(true, { searchMs: 5000, readMs: 4000 })),
      btn('Retrieval: one result', () => world.previewRetrieval(true, { results: 1 })),
      btn('Retrieval: nothing found', () => world.previewRetrieval(false)),
      nextResultBtn,
    ),
  );

  // ── audio ────────────────────────────────────────────────────────────────
  const meters = (['level', 'bass', 'mid', 'high', 'onset'] as const).map((k) => {
    const bar = h('meter', { min: 0, max: 1, value: 0, 'aria-label': k });
    return { k, bar, row: h('div', { class: 'meter-row' }, h('span', {}, k), bar) };
  });
  const audioInfo = h('p', { class: 'sub mono' });
  const styleSel = h(
    'select',
    { 'aria-label': 'Synthetic band style' },
    ...(['groove', 'heavy', 'chill', 'upbeat', 'bright'] as const).map((s) => h('option', { value: s }, s)),
  );
  const style = () => styleSel.value as 'groove' | 'heavy' | 'chill' | 'upbeat' | 'bright';
  styleSel.addEventListener('change', () => {
    if (world.audioStatus.source === 'synthetic') world.startSynthetic(style());
  });
  const synthBtn = btn('♪ Synthetic band (mock)', () => (world.audioStatus.source ? world.stopAudio() : world.startSynthetic(style())));
  const moodInfo = h('p', { class: 'sub mono' });
  const audio = section(
    'Audio',
    h('p', { class: 'sub' }, 'Manual music mode. Analysis is local; nothing is recorded. The mic is opened from the Habitat bar.'),
    h('div', { class: 'grid-buttons' }, synthBtn, btn('Stop audio', () => world.stopAudio()), btn('🎸 Synthetic string (mock tuner)', () => world.startSyntheticTuner())),
    h('label', { class: 'row' }, 'Band style ', styleSel),
    audioInfo,
    moodInfo,
    ...meters.map((m) => m.row),
  );
  const refreshAudio = () => {
    const a = world.audioStatus;
    const f = a.features;
    for (const m of meters) m.bar.value = f ? f[m.k] : 0;
    const s = world.snapshot();
    audioInfo.textContent = a.source
      ? `${a.label}${a.mock ? ' [mock]' : ''} · presence ${f?.active ? 'ON' : 'off'} · music mode ${s.musicMode ? 'on' : 'off'}`
      : 'No audio source.';
    synthBtn.textContent = a.source === 'synthetic' ? '■ Stop synthetic band' : '♪ Synthetic band (mock)';
    const md = world.moodStatus;
    moodInfo.textContent = a.source
      ? `mood: ${md.mood ?? 'listening…'} · ${md.beatsPerSecond.toFixed(1)} onsets/s · tilt ${md.tiltDb.toFixed(0)} dB`
      : '';
  };
  const audioTimer = window.setInterval(refreshAudio, 100);
  cleanups.push(() => clearInterval(audioTimer));

  // ── timeline & text double ───────────────────────────────────────────────
  const timeline = h('ol', { class: 'log mono', 'aria-label': 'Runtime timeline' });
  const textLog = h('ol', { class: 'log', 'aria-label': 'Test double (text embodiment) output' });
  const logs = section(
    'Timeline',
    h('p', { class: 'sub' }, 'Runtime trace (pointer moves omitted).'),
    timeline,
    h('p', { class: 'sub' }, 'Text test double — the same intents, no particles.'),
    textLog,
  );
  cleanups.push(
    world.onTrace((e) => append(timeline, describeTrace(e), e.type)),
    world.onText((t, kind) => append(textLog, t, kind)),
  );

  root.replaceChildren(
    h(
      'header',
      { class: 'lab-head' },
      h('h2', {}, 'Laboratory'),
      h('span', { class: 'badge mock', title: 'Scenarios and proposals are scripted. Questions use real local search over a labeled fixture vault.' }, 'LOCAL · NO AI'),
    ),
    h('p', { class: 'sub' }, `${name} · no AI; network only for opt-in weather; the microphone opens only when you turn on music mode.`),
    status,
    triggers,
    tuning,
    life,
    knowledge,
    stage,
    travel,
    iris,
    voidSection,
    seasons,
    proposals,
    gallery,
    audio,
    voiceLab?.el ?? '',
    presets,
    scenarios,
    logs,
  );

  const refresh = () => {
    refreshKnowledge();
    refreshLife();
    refreshGallery();
    const s = world.snapshot();
    stState.value = s.state;
    stIntent.value = s.current ? `${s.current.kind}${s.current.variant ? ` · ${s.current.variant}` : ''}` : '—';
    stTime.value = `${(s.now / 1000).toFixed(1)} s · ${world.fps().toFixed(0)}`;
    const sc = world.scenario;
    stScenario.value = sc
      ? `${sc.scenario.title} ${(sc.progress * 100).toFixed(0)}%`
      : world.previewing
        ? world.previewResults
          ? `mock preview · result ${world.previewResults.shown + 1}/${world.previewResults.total}`
          : 'mock preview'
        : world.recording
        ? 'recording'
        : world.paused
          ? 'paused'
          : 'live';
    humorSel.value = s.humor;
    quietBox.checked = s.quiet;
    const a = world.ambient;
    stContext.value = [a.occasions.join(' · ') || '—', a.daypart ?? '', a.weather ? `${a.weather.condition}${a.weather.mock ? ' (mock)' : ''}` : '']
      .filter(Boolean)
      .join(' · ');
    nextResultBtn.disabled = !(world.previewResults && world.previewResults.total > 1);
    const t = world.getTuning();
    for (const [key, { input, out }] of sliders) {
      if (document.activeElement !== input) input.value = String(t[key]);
      out.value = fmt(Number(t[key]));
    }
    reduced.checked = Boolean(t.reducedMotion);
    if (st) {
      const sv = st.get(who());
      for (const [key, { input, out }] of stageSliders) {
        if (document.activeElement !== input) input.value = String(sv[key]);
        out.value = fmt(Number(sv[key]));
      }
    }
    pause.checked = world.paused;
    if (document.activeElement !== seedInput) seedInput.value = String(world.seed);
    recBtn.textContent = world.recording ? '■ Stop recording' : '● Record';
    recBtn.setAttribute('aria-pressed', String(world.recording));
  };
  fillPresets();
  refresh();
  const timer = window.setInterval(refresh, 250);
  cleanups.push(world.onChange(refresh), () => clearInterval(timer));
  return () => cleanups.forEach((c) => c());
}

function section(title: string, ...children: Array<Node | string>): HTMLElement {
  return h('section', { class: 'lab-section' }, h('h3', {}, title), ...children);
}

function btn(label: string, onclick: () => void): HTMLButtonElement {
  return h('button', { type: 'button', onclick }, label);
}

function fmt(v: number): string {
  return Number.isInteger(v) ? String(v) : v.toFixed(2);
}

function append(list: HTMLOListElement, text: string, kind: string): void {
  const li = h('li', { 'data-kind': kind }, text);
  list.append(li);
  while (list.children.length > 80) list.firstElementChild?.remove();
  list.scrollTop = list.scrollHeight;
}

export function describeTrace(e: TraceEntry): string {
  const t = `${(e.t / 1000).toFixed(2).padStart(7)}s`;
  switch (e.type) {
    case 'event':
      return `${t}  ⇢ ${e.event.type}`;
    case 'transition':
      return `${t}  ${e.from} → ${e.to}  (${e.reason})`;
    case 'perform':
      return `${t}  ▸ ${e.intent.kind}${e.intent.variant ? `:${e.intent.variant}` : ''}${e.intent.caption ? ` “${e.intent.caption}”` : ''}${e.intent.mock ? ' [mock]' : ''}  #${e.intent.requestId}`;
    case 'cancel':
      return `${t}  ✕ cancel #${e.requestId}  (${e.reason})`;
    case 'drop':
      return `${t}  · dropped ${e.event}: ${e.reason}`;
  }
}

export type { TuningValues };
