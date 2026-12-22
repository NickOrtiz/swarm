import type { RuntimeSnapshot } from '../core';
import type { WeatherState } from '../app/weather';
import type { Place } from '../perception/weather';
import { h } from '../hosts/browser/dom';
import { symbolMark, wordmark } from './brand';

/**
 * The everyday view: the stage, a readable text alternative for whatever the
 * character is expressing, and always-visible privacy/motion controls.
 */
export interface KnowledgePanelStatus {
  /** e.g. "fixture vault (11)" or "MyVault (842)". */
  label: string;
  fixture: boolean;
  folderSupported: boolean;
  /** Remembered folder that can be reconnected (needs a click). */
  remembered: string | null;
  connected: string | null;
  inbox: string | null;
  research: boolean;
  researchAvailable: boolean;
  autoSave: boolean;
  message: string;
  topical: boolean;
  topicalAvailable: boolean;
  proactive: boolean;
  publicMode: boolean;
  watched: string[];
}

export interface HabitatBindings {
  characterName: string;
  /** Where the newest source card is on the stage (0..1, y down), or null: Mote points at it. */
  sourceAt?(at: { x: number; y: number } | null): void;
  snapshot(): RuntimeSnapshot;
  onText(l: (text: string, kind: string) => void): () => void;
  onChange(l: () => void): () => void;
  privacyStop(): void;
  privacyResume(): void;
  isReducedMotion(): boolean;
  setReducedMotion(v: boolean): void;
  isLabOpen(): boolean;
  toggleLab(): void;
  knowledge: {
    status(): KnowledgePanelStatus;
    onChange(l: () => void): () => void;
    pickFolder(): Promise<void>;
    reconnect(): Promise<void>;
    useFixture(): Promise<void>;
    setResearch(on: boolean): void;
    setAutoSave(on: boolean): void;
    setTopical(on: boolean): void;
    setProactive(on: boolean): void;
    setPublicMode(on: boolean): void;
  };
  weather: {
    state(): WeatherState;
    onChange(l: (s: WeatherState) => void): () => void;
    useLocation(): Promise<void>;
    searchCity(name: string): Promise<Place[]>;
    useCity(place: Place): Promise<void>;
    turnOff(): void;
  };
  audio: {
    status(): { source: 'microphone' | 'synthetic' | null; purpose: 'music' | 'tuner' | null; label: string; mock: boolean; level: number; active: boolean; error: string | null; available: boolean };
    startMicrophone(deviceId?: string): Promise<void>;
    startTuner(deviceId?: string): Promise<void>;
    /** What the tuner hears: a short readable line ("E2 · 12 cents flat"), and the note for announcements. */
    tuner(): { line: string; note: string | null; inTune: boolean } | null;
    stop(): void;
    listInputs(): Promise<Array<{ deviceId: string; label: string }>>;
  };
  conversation: {
    entries(): ReadonlyArray<{
      id: number;
      role: 'owner' | 'character';
      text: string;
      /** A guest character speaking instead of the host character. */
      speaker?: string;
      via?: string;
      source?: string;
      caption?: string;
      symbol?: string;
      citations?: ReadonlyArray<{ id: string; title: string; path: string; status: string; fixture: boolean }>;
      more?: number;
      links?: ReadonlyArray<{ text: string; href: string; license?: string }>;
      proposal?: { noteId: string; path: string; title: string; status: string; store: string };
      ideas?: ReadonlyArray<{ id: string; title: string; pitch: string; effort: string; firstStep: string; status: string }>;
      topical?: { itemId: string; status: string; unsolicited: boolean };
    }>;
    dismissTopic(itemId: string): void;
    ideaAction(id: string, status: 'accepted' | 'deferred' | 'dismissed'): void;
    briefFor(id: string): { fileName: string; markdown: string } | null;
    saveBrief(id: string): void;
    saveProposal(noteId: string): void;
    discardProposal(noteId: string): void;
    undoSave(noteId: string): void;
    /** Plain text of a retrieved note, or null if it was not retrieved. */
    openNote(id: string): { title: string; path: string; status: string; fixture: boolean; text: string } | null;
    /** Label of the loaded knowledge source, if any (e.g. the fixture vault). */
    knowledgeLabel(): string | null;
    onChange(l: () => void): () => void;
    submit(text: string): string | null;
    clear(): void;
  };
  /** Nonverbal voice: off by default; captions every sound it makes. */
  voice: {
    supported: boolean;
    isEnabled(): boolean;
    setEnabled(v: boolean): Promise<void>;
    /** Caption of each sound actually made (readable equivalent). */
    onCaption(l: (caption: string) => void): () => void;
  };
  /** Focus sessions, timers and catch. */
  play: {
    status(): {
      timer: { kind: 'focus' | 'timer'; label: string | null; remainingMs: number; totalMs: number } | null;
      game: { streak: number; best: number; catches: number } | null;
    };
    startFocus(minutes: number): string | null;
    stopTimer(): void;
    startGame(): string | null;
    stopGame(): void;
  };
  speech: {
    /** 'available' | 'downloadable' | 'downloading' | 'unavailable' | 'unsupported' */
    status(): Promise<string>;
    install(): Promise<boolean>;
    isEnabled(): boolean;
    setEnabled(v: boolean): void;
    interim(): string;
  };
  /** Answering to the name: continuous on-device listening, opt-in, always indicated. */
  ears: {
    state(): { available: boolean; enabled: boolean; active: boolean; error: string | null; heard: string | null; followUp: boolean };
    setEnabled(v: boolean): void;
    /** Follow-ups without the name, for a few seconds after a spoken answer (opt-in). */
    followUps(): boolean;
    setFollowUps(v: boolean): void;
  };
  /** Live captions (testing): can it hear me, and what is it hearing? Off by default; nothing kept. */
  captions: {
    get(): { canHear: boolean; text: string; final: boolean; source: 'push-to-talk' | 'name' | null } | null;
    enabled(): boolean;
    setEnabled(v: boolean): void;
  };
}

export function mountHabitat(root: HTMLElement, b: HabitatBindings): { stage: HTMLElement; canvas: HTMLCanvasElement; dispose: () => void } {
  const canvas = h('canvas', {
    role: 'img',
    'aria-label': `${b.characterName}, a small particle creature. Its current expression is described below.`,
  });
  // Quiet secondary panel for readable conversation (longer text never goes into dots).
  const convoList = h('ol', { class: 'convo-list', 'aria-label': 'Conversation', 'aria-live': 'polite' });
  const convoToggle = h('button', { type: 'button', class: 'link', 'aria-expanded': 'true' }, 'Hide');
  const convo = h(
    'section',
    { class: 'convo', 'aria-label': 'Conversation panel', hidden: true },
    h(
      'header',
      {},
      h('span', {}, 'Conversation'),
      b.conversation.knowledgeLabel()
        ? h('span', { class: 'badge mock', title: 'Small talk is scripted. Questions search a local, read-only fixture vault and quote it. No AI.' }, 'SCRIPTED + NOTES')
        : h('span', { class: 'badge mock', title: 'Replies are scripted: no AI or knowledge is connected yet.' }, 'SCRIPTED'),
      convoToggle,
      h('button', { type: 'button', class: 'link', onclick: () => b.conversation.clear() }, 'Clear'),
    ),
    convoList,
  );
  convoToggle.addEventListener('click', () => {
    const open = convoList.hidden;
    convoList.hidden = !open;
    convoToggle.textContent = open ? 'Hide' : 'Show';
    convoToggle.setAttribute('aria-expanded', String(open));
  });
  const brand = h('div', { class: 'brand-corner' }, symbolMark(20), wordmark('sm'), h('span', { class: 'tag' }, 'SWARM / CHARACTER 001'));
  // Live captions float over the stage, so they never change the layout (a resize clears the canvas).
  const liveCaption = h('div', { class: 'live-caption', hidden: true, 'aria-live': 'off' });
  const stage = h('div', { class: 'stage', tabindex: 0, 'aria-describedby': 'readable' }, canvas, brand, liveCaption, convo);

  const promptInput = h('input', {
    type: 'text',
    id: 'prompt',
    maxlength: 500,
    autocomplete: 'off',
    placeholder: `Say something to ${b.characterName}…  (press / to focus)`,
    'aria-label': `Message to ${b.characterName}`,
  });
  const promptMsg = h('span', { class: 'audio-msg', role: 'status' });
  const showMsg = (err: string | null) => {
    promptMsg.textContent = err ?? '';
  };
  const kLabel = b.conversation.knowledgeLabel();
  promptInput.placeholder = kLabel ? 'Say hi, ask a question about your notes, or try “help”' : promptInput.placeholder;
  const knowledgeChip = h('button', { type: 'button', class: 'chip-btn', 'aria-expanded': 'false', 'aria-controls': 'notes-panel' });
  const researchBox = h('input', { type: 'checkbox' });
  const topicalBox = h('input', { type: 'checkbox' });
  const proactiveBox = h('input', { type: 'checkbox' });
  const publicBox = h('input', { type: 'checkbox' });
  topicalBox.addEventListener('change', () => b.knowledge.setTopical(topicalBox.checked));
  proactiveBox.addEventListener('change', () => b.knowledge.setProactive(proactiveBox.checked));
  publicBox.addEventListener('change', () => {
    b.knowledge.setPublicMode(publicBox.checked);
    renderConvo();
  });
  const watchedLine = h('p', { class: 'sub' });
  let publicOn = false;
  const publicMode = () => publicOn;
  const autoSaveBox = h('input', { type: 'checkbox' });
  const notesMsg = h('p', { class: 'sub', role: 'status' });
  const pickBtn = h('button', { type: 'button', onclick: () => void b.knowledge.pickFolder() }, 'Choose vault folder…');
  const reconnectBtn = h('button', { type: 'button', onclick: () => void b.knowledge.reconnect() });
  const fixtureBtn = h('button', { type: 'button', onclick: () => void b.knowledge.useFixture() }, 'Use fixture vault (forget folder)');
  researchBox.addEventListener('change', () => b.knowledge.setResearch(researchBox.checked));
  autoSaveBox.addEventListener('change', () => b.knowledge.setAutoSave(autoSaveBox.checked));
  const notesPanel = h(
    'div',
    { class: 'weather-panel', id: 'notes-panel', hidden: true },
    h('p', { class: 'sub' }, 'Mote searches these notes first. Reading is local and read-only. Mote only ever creates new provisional notes under Inbox/, and only when you save one (or turn on auto-save).'),
    h('div', { class: 'controls' }, pickBtn, reconnectBtn, fixtureBtn),
    h('label', { class: 'row' }, researchBox, ' Allow research when my notes don’t cover a question (Wikipedia; sends only the question’s keywords)'),
    h('label', { class: 'row' }, autoSaveBox, ' Save research drafts to the Inbox automatically (provisional, sourced)'),
    h('label', { class: 'row' }, topicalBox, ' Check what’s new when I ask (GitHub releases for repos my notes watch)'),
    h('label', { class: 'row' }, proactiveBox, ' Occasional suggestions when idle (at most 2 a day; never during music, listening or warnings)'),
    watchedLine,
    h('label', { class: 'row' }, publicBox, ' Public mode (recording): hide note titles, note text and vault names; original expressions only'),
    notesMsg,
  );
  knowledgeChip.addEventListener('click', () => {
    notesPanel.hidden = !notesPanel.hidden;
    knowledgeChip.setAttribute('aria-expanded', String(!notesPanel.hidden));
  });
  const renderKnowledge = () => {
    const k = b.knowledge.status();
    publicOn = k.publicMode;
    knowledgeChip.textContent = k.publicMode ? 'notes: hidden (public mode)' : `notes: ${k.label}${k.research ? ' · research on' : ''}`;
    topicalBox.checked = k.topical;
    topicalBox.disabled = !k.topicalAvailable;
    proactiveBox.checked = k.proactive;
    proactiveBox.disabled = !k.topical;
    publicBox.checked = k.publicMode;
    watchedLine.textContent = k.publicMode ? '' : k.watched.length ? `Watching (from your notes): ${k.watched.join(', ')}` : 'No note has a `watch: [owner/repo]` list yet.';
    net.topical = k.topical;
    knowledgeChip.className = `chip-btn ${k.fixture ? 'mock' : 'live'}`;
    pickBtn.hidden = !k.folderSupported;
    reconnectBtn.hidden = !k.remembered || k.connected === k.remembered;
    reconnectBtn.textContent = `Reconnect “${k.remembered ?? ''}”`;
    fixtureBtn.hidden = k.fixture && !k.remembered;
    researchBox.checked = k.research;
    net.research = k.research;
    updateNet();
    researchBox.disabled = !k.researchAvailable;
    autoSaveBox.checked = k.autoSave;
    autoSaveBox.disabled = !k.inbox;
    notesMsg.textContent = [k.inbox ? `Inbox: ${k.inbox}.` : 'No Inbox available.', k.folderSupported ? '' : 'This browser cannot open folders (Chrome or Edge can).', k.message].filter(Boolean).join(' ');
  };
  const promptForm = h(
    'form',
    { class: 'prompt' },
    promptInput,
    h('button', { type: 'submit' }, 'Send'),
  );
  promptForm.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const err = b.conversation.submit(promptInput.value);
    promptMsg.textContent = err ?? '';
    if (!err) promptInput.value = '';
  });

  const speechBox = h('input', { type: 'checkbox', disabled: true });
  const speechLabel = h('label', { class: 'row speech' }, speechBox, ' Push-to-talk (hold Space)');
  const speechNote = h('span', { class: 'audio-msg' });
  // Ears: answer to "Mote, …". A chip in the main controls shows whenever it is listening and
  // turns it off with one click; Esc (privacy stop) stops it too.
  const earsBox = h('input', { type: 'checkbox', disabled: true });
  const earsLabel = h('label', { class: 'row speech' }, earsBox, ` Answer to “${b.characterName}, …” (listens while awake)`);
  const followBox = h('input', { type: 'checkbox' });
  const followLabel = h('label', { class: 'row speech', title: 'After it answers something you asked out loud, you can keep talking for 6 seconds without saying its name. Shown while open.' }, followBox, ' Follow-ups without the name');
  followBox.addEventListener('change', () => b.ears.setFollowUps(followBox.checked));
  const captionsBox = h('input', { type: 'checkbox' });
  const captionsLabel = h('label', { class: 'row speech', title: 'Shows on screen whether the microphone can hear you, and the words it is recognizing. For testing; nothing is kept.' }, captionsBox, ' Live captions (testing)');
  captionsBox.addEventListener('change', () => b.captions.setEnabled(captionsBox.checked));
  const earsChip = h('button', { type: 'button', class: 'chip listening', hidden: true, title: 'Listening for its name, on this device only. Click to stop listening.' });
  earsBox.addEventListener('change', () => b.ears.setEnabled(earsBox.checked));
  earsChip.addEventListener('click', () => b.ears.setEnabled(false));
  const speechInstall = h('button', { type: 'button', hidden: true }, 'Install on-device speech');
  speechBox.addEventListener('change', () => b.speech.setEnabled(speechBox.checked));
  speechInstall.addEventListener('click', async () => {
    speechNote.textContent = 'Installing the on-device language pack…';
    await b.speech.install();
    void checkSpeech();
  });
  const checkSpeech = async () => {
    const s = await b.speech.status();
    const ok = s === 'available';
    speechBox.disabled = !ok;
    earsBox.disabled = !ok || !b.ears.state().available;
    if (!ok && b.speech.isEnabled()) b.speech.setEnabled(false);
    speechInstall.hidden = s !== 'downloadable';
    speechNote.textContent = ok
      ? 'On-device only; nothing leaves this computer.'
      : s === 'downloadable'
        ? 'On-device speech needs a one-time language download.'
        : s === 'downloading'
          ? 'Downloading the on-device language pack…'
          : 'On-device speech recognition isn’t available in this browser, so speech is off (no cloud transcription). Typed prompts work.';
  };
  void checkSpeech();

  const downloadBrief = (id: string) => {
    const art = b.conversation.briefFor(id);
    if (!art) return;
    const url = URL.createObjectURL(new Blob([art.markdown], { type: 'text/markdown' }));
    const a = h('a', { href: url, download: art.fileName });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const renderConvo = () => {
    const entries = b.conversation.entries();
    convo.hidden = entries.length === 0;
    const last = entries[entries.length - 1];
    convoList.replaceChildren(
      ...entries.slice(-12).map((e) =>
        h(
          'li',
          { class: `${e.role}${e.speaker ? ` guest guest-${e.speaker.toLowerCase().replace(/[^a-z]/g, '')}` : ''}` },
          h('span', { class: 'who' }, e.role === 'owner' ? (e.via === 'speech' ? 'You 🗣' : 'You') : (e.speaker ?? b.characterName)),
          e.caption ? h('span', { class: 'sign-chip' }, e.caption) : e.symbol ? h('span', { class: 'sign-chip' }, e.symbol) : null,
          h('span', { class: 'text' }, e.text),
          e.citations?.length && publicMode()
            ? h('div', { class: 'citations' }, h('span', { class: 'who' }, 'Sources: hidden (public mode)'))
            : e.citations?.length
            ? h(
                'div',
                { class: 'citations' },
                h('span', { class: 'who' }, 'Sources:'),
                ...e.citations.map((c) => {
                  const box = h('details', { class: 'cite' });
                  const body = h('div', { class: 'note-text' });
                  box.append(
                    h('summary', { title: `${c.path} · ${c.status}` }, `${c.title} [${c.id}] · ${c.status}${c.fixture ? ' · fixture' : ''}`),
                    body,
                  );
                  box.addEventListener('toggle', () => {
                    if (!box.open || body.childElementCount) return;
                    const n = b.conversation.openNote(c.id);
                    body.append(
                      h('p', { class: 'sub' }, n ? `${n.path} — ${n.status}${n.fixture ? ' (synthetic fixture, not your note)' : ''}` : 'Not available.'),
                      h('p', {}, n?.text ?? ''),
                    );
                  });
                  return box;
                }),
              )
            : null,
          e.links?.length
            ? h(
                'div',
                { class: 'citations' },
                h('span', { class: 'who' }, 'External:'),
                ...e.links
                  .filter((l) => /^https:\/\/([a-z]+\.wikipedia\.org|github\.com)\//.test(l.href))
                  .map((l) => h('a', { href: l.href, target: '_blank', rel: 'noopener noreferrer' }, `${l.text}${l.license ? ` (${l.license})` : ''}`)),
              )
            : null,
          e.topical
            ? h(
                'div',
                { class: 'proposal' },
                h('span', { class: 'sub' }, e.topical.status === 'dismissed' ? 'Okay — I won’t bring this up again (and I’ll leave that project alone for two weeks).' : e.topical.unsolicited ? 'Unprompted suggestion (max 2 a day; turn off in the notes panel).' : 'Dated, from the official release page; cached for 3 days.'),
                e.topical.status === 'shown' ? h('button', { type: 'button', onclick: () => b.conversation.dismissTopic(e.topical!.itemId) }, 'Not interested') : null,
              )
            : null,
          e.ideas?.length
            ? h(
                'div',
                { class: 'ideas' },
                ...e.ideas.map((i) =>
                  h(
                    'div',
                    { class: `idea ${i.status}` },
                    h('strong', {}, i.title),
                    h('span', { class: 'sub' }, ` · ${i.effort} · ${i.status === 'new' ? 'undecided' : i.status}`),
                    h('p', {}, i.pitch),
                    i.status === 'accepted' ? h('p', { class: 'sub' }, `First step: ${i.firstStep}`) : null,
                    h(
                      'div',
                      { class: 'controls' },
                      ...(i.status === 'accepted'
                        ? [
                            h('button', { type: 'button', onclick: () => downloadBrief(i.id) }, 'Download brief (.md)'),
                            h('button', { type: 'button', onclick: () => b.conversation.saveBrief(i.id) }, 'Save brief to Inbox'),
                          ]
                        : [
                            h('button', { type: 'button', onclick: () => b.conversation.ideaAction(i.id, 'accepted') }, 'Accept'),
                            i.status !== 'deferred' ? h('button', { type: 'button', onclick: () => b.conversation.ideaAction(i.id, 'deferred') }, 'Later') : null,
                            i.status !== 'dismissed' ? h('button', { type: 'button', onclick: () => b.conversation.ideaAction(i.id, 'dismissed') }, 'Dismiss') : null,
                          ]),
                    ),
                  ),
                ),
              )
            : null,
          e.proposal
            ? h(
                'div',
                { class: 'proposal' },
                h(
                  'span',
                  { class: 'sub' },
                  e.proposal.status === 'proposed'
                    ? `Draft provisional note: ${e.proposal.path} → ${e.proposal.store}`
                    : e.proposal.status === 'saved'
                      ? `Saved ${e.proposal.path} (provisional) to ${e.proposal.store}.`
                      : e.proposal.status === 'rejected'
                        ? 'Draft discarded. Nothing was written.'
                        : e.proposal.status === 'removed'
                          ? `Removed ${e.proposal.path}.`
                          : e.proposal.status === 'duplicate'
                            ? 'Not saved: that file already exists (never overwritten).'
                            : 'Saving failed. Nothing was written.',
                ),
                e.proposal.status === 'proposed' ? h('button', { type: 'button', onclick: () => b.conversation.saveProposal(e.proposal!.noteId) }, 'Save to Inbox') : null,
                e.proposal.status === 'proposed' ? h('button', { type: 'button', onclick: () => b.conversation.discardProposal(e.proposal!.noteId) }, 'Discard') : null,
                e.proposal.status === 'saved' ? h('button', { type: 'button', onclick: () => b.conversation.undoSave(e.proposal!.noteId) }, 'Undo save') : null,
              )
            : null,
          e === last && e.more
            ? h('button', { type: 'button', class: 'next-result', onclick: () => showMsg(b.conversation.submit('next result')) }, `Next result (${e.more} more)`)
            : null,
        ),
      ),
    );
    convoList.scrollTop = convoList.scrollHeight;
  };
  const sign = h('div', { class: 'sign', 'aria-hidden': 'true' });
  const readable = h('p', { id: 'readable', class: 'readable', 'aria-live': 'polite' });
  const stateChip = h('span', { class: 'chip' });
  const privacyBtn = h('button', { type: 'button', class: 'privacy' });
  const reducedBtn = h('button', { type: 'button', 'aria-pressed': 'false' }, 'Reduced motion');
  const labBtn = h('button', { type: 'button', 'aria-pressed': 'false' }, 'Laboratory (L)');
  const voiceBtn = h('button', { type: 'button', 'aria-pressed': 'false', hidden: !b.voice.supported, title: 'Mote’s nonverbal sounds. Synthesized locally; silent while the mic is on. V toggles.' }, 'Voice (V)');
  const voiceCaption = h('p', { class: 'voice-line', 'aria-live': 'polite' });
  let voiceFade = 0;
  // ── weather (opt-in, Open-Meteo) ────────────────────────────────────────
  const ICON: Record<string, string> = { clear: '☀', clouds: '☁', rain: '🌧', snow: '❄', storm: '⛈', fog: '🌫', wind: '🌬' };
  const weatherBtn = h('button', { type: 'button', 'aria-expanded': 'false', 'aria-controls': 'weather-panel' }, 'Weather');
  const weatherChip = h('span', { class: 'chip', role: 'status', hidden: true });
  const credits = h('span', { class: 'credits' });
  const cityInput = h('input', { type: 'text', maxlength: 80, placeholder: 'City (e.g. Portland, Oregon)', 'aria-label': 'City for weather' });
  const cityResults = h('div', { class: 'grid-buttons' });
  const weatherMsg = h('span', { class: 'audio-msg', role: 'status' });
  const cityForm = h('form', { class: 'prompt' }, cityInput, h('button', { type: 'submit' }, 'Find'));
  cityForm.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    weatherMsg.textContent = 'Searching…';
    try {
      const places = await b.weather.searchCity(cityInput.value);
      weatherMsg.textContent = places.length ? 'Pick one:' : 'No matches. Try adding a region or country, e.g. “Springfield, Illinois”.';
      cityResults.replaceChildren(
        ...places.map((p) =>
          h('button', { type: 'button', onclick: () => void b.weather.useCity(p).then(() => cityResults.replaceChildren()) }, p.label),
        ),
      );
    } catch (e) {
      weatherMsg.textContent = `City search failed: ${(e as Error).message}`;
    }
  });
  const weatherPanel = h(
    'div',
    { class: 'weather-panel', id: 'weather-panel', hidden: true },
    h(
      'p',
      { class: 'sub' },
      'Local weather lets Mote react to rain, snow, sun and wind. It also answers questions about the forecast, sunrise and sunset, UV and air quality. It sends a rounded location (about 11 km) or the city you type to Open-Meteo (weather and air quality) every 30 minutes. Nothing else is sent. Off by default.',
    ),
    h(
      'div',
      { class: 'controls' },
      h('button', { type: 'button', onclick: () => void b.weather.useLocation() }, 'Use my location'),
      h('button', { type: 'button', onclick: () => b.weather.turnOff() }, 'Turn off'),
    ),
    cityForm,
    cityResults,
    weatherMsg,
  );
  weatherBtn.addEventListener('click', () => {
    weatherPanel.hidden = !weatherPanel.hidden;
    weatherBtn.setAttribute('aria-expanded', String(!weatherPanel.hidden));
  });
  const renderWeather = (w: WeatherState) => {
    const on = w.mode !== 'off';
    weatherChip.hidden = !on || !w.reading;
    if (w.reading) {
      const r = w.reading;
      weatherChip.textContent = `${ICON[r.condition] ?? ''} ${r.condition} · ${Math.round(r.temperatureC)}°C${r.air ? ` · AQI ${r.air.usAqi}` : ''} · ${w.place ?? ''}`;
      const details = [
        r.feelsLikeC !== undefined ? `Feels like ${Math.round(r.feelsLikeC)}°C` : '',
        r.today ? `Today ${Math.round(r.today.lowC)}–${Math.round(r.today.highC)}°C${r.today.precipChancePct !== undefined ? `, ${r.today.precipChancePct}% rain` : ''}` : '',
        r.today?.sunrise || r.today?.sunset ? `Sunrise ${r.today?.sunrise ?? '—'}, sunset ${r.today?.sunset ?? '—'}` : '',
        r.uvIndex !== undefined ? `UV ${r.uvIndex}` : '',
        r.air ? `Air quality ${r.air.usAqi} (US AQI, ${r.air.category})` : '',
      ].filter(Boolean);
      weatherChip.title = `${details.join(' · ')}\nObserved ${r.observedAt} (provider time). Refreshes every 30 minutes. Ask Mote about sunset, UV, rain or air quality.`;
    }
    credits.replaceChildren(
      ...w.credits.map((c) => h('a', { href: c.href, target: '_blank', rel: 'noopener noreferrer' }, c.text)),
    );
    weatherBtn.textContent = on ? 'Weather ●' : 'Weather';
    net.weather = on;
    updateNet();
    if (w.status === 'locating') weatherMsg.textContent = 'Asking the browser for your location…';
    else if (w.status === 'loading') weatherMsg.textContent = 'Fetching weather…';
    else if (w.error) weatherMsg.textContent = w.error;
    else if (w.status === 'ok') weatherMsg.textContent = '';
    if (w.status === 'need-city') {
      weatherPanel.hidden = false;
      cityInput.focus();
    }
  };
  const netChip = h('span', { class: 'chip', title: 'No network or AI is used.' }, 'offline');
  const net = { weather: false, research: false, topical: false };
  const updateNet = () => {
    const parts = [net.weather ? 'weather' : '', net.research ? 'research' : '', net.topical ? "what's new" : ''].filter(Boolean);
    netChip.textContent = parts.length ? `online: ${parts.join(' + ')}` : 'offline';
    netChip.title = parts.length
      ? `Only these go online: ${[net.weather ? 'weather and air quality (Open-Meteo)' : '', net.research ? 'research when your notes lack an answer (Wikipedia)' : '', net.topical ? 'release checks for watched repos (GitHub)' : ''].filter(Boolean).join('; ')}. No AI.`
      : 'No network or AI is used.';
  };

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
  const tunerBtn = h('button', { type: 'button', class: 'mic', 'aria-pressed': 'false', title: 'Guitar tuner: opens the microphone; pitch is analysed locally, nothing is recorded.' }, '🎸 Tuner');
  const tunerLine = h('span', { class: 'chip tuner-line', hidden: true });
  // Announce only note changes and "in tune" (not every cent), so screen readers aren't flooded.
  const tunerSay = h('span', { class: 'visually-hidden', 'aria-live': 'polite' });
  let tunerSaid = '';
  tunerBtn.addEventListener('click', async () => {
    if (b.audio.status().purpose === 'tuner') return b.audio.stop();
    tunerBtn.disabled = true;
    await b.audio.startTuner(inputSel.hidden ? undefined : inputSel.value || undefined);
    tunerBtn.disabled = false;
    void refreshInputs();
    refresh();
  });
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
  voiceBtn.addEventListener('click', () => void b.voice.setEnabled(!b.voice.isEnabled()));
  // ── focus timer and catch ──────────────────────────────────────────────
  const playMsg = h('span', { class: 'audio-msg', role: 'status' });
  const focusBtn = h('button', { type: 'button', 'aria-pressed': 'false', title: 'A 25-minute focus session: Mote becomes a quiet hourglass. F toggles.' }, 'Focus 25 (F)');
  const timerChip = h('span', { class: 'chip', role: 'timer', hidden: true });
  const catchBtn = h('button', { type: 'button', 'aria-pressed': 'false', title: 'Play catch: grab the ball when Mote tosses it, then flick it back. C toggles.' }, 'Play catch (C)');
  const gameChip = h('span', { class: 'chip', role: 'status', hidden: true });
  focusBtn.addEventListener('click', () => {
    if (b.play.status().timer) b.play.stopTimer();
    else playMsg.textContent = b.play.startFocus(25) ?? '';
  });
  catchBtn.addEventListener('click', () => {
    if (b.play.status().game) b.play.stopGame();
    else playMsg.textContent = b.play.startGame() ?? '';
  });
  const baseTitle = document.title;
  const clock = (ms: number) => {
    const t = Math.ceil(ms / 1000);
    const hh = Math.floor(t / 3600);
    const mm = Math.floor((t % 3600) / 60);
    const ss = String(t % 60).padStart(2, '0');
    return hh ? `${hh}:${String(mm).padStart(2, '0')}:${ss}` : `${mm}:${ss}`;
  };
  const renderPlay = () => {
    const st = b.play.status();
    const t = st.timer;
    timerChip.hidden = !t;
    focusBtn.setAttribute('aria-pressed', String(t?.kind === 'focus'));
    focusBtn.textContent = t ? (t.kind === 'focus' ? 'Stop focus (F)' : 'Stop timer') : 'Focus 25 (F)';
    if (t) {
      const name = t.kind === 'focus' ? 'Focus' : t.label === 'break' ? 'Break' : 'Timer';
      const text = `${name} ${clock(t.remainingMs)}`;
      if (timerChip.textContent !== `⏳ ${text}`) timerChip.textContent = `⏳ ${text}`;
      // Whole minutes only for screen readers (role=timer is not announced every second).
      timerChip.setAttribute('aria-label', `${name}: ${Math.ceil(t.remainingMs / 60_000)} minutes left`);
      document.title = `${text} · ${baseTitle}`;
    } else if (document.title !== baseTitle) document.title = baseTitle;
    const g = st.game;
    gameChip.hidden = !g;
    catchBtn.setAttribute('aria-pressed', String(Boolean(g)));
    catchBtn.textContent = g ? 'Stop catch (C)' : 'Play catch (C)';
    if (g) gameChip.textContent = `● catch · streak ${g.streak} · best ${g.best}`;
  };

  const offVoice = b.voice.onCaption((c) => {
    voiceCaption.textContent = `♪ ${c}`;
    clearTimeout(voiceFade);
    voiceFade = window.setTimeout(() => (voiceCaption.textContent = ''), 4000);
  });

  root.replaceChildren(
    stage,
    h(
      'div',
      { class: 'habitat-bar' },
      h('div', { class: 'readout' }, sign, readable, voiceCaption),
      h('div', { class: 'controls' }, promptForm, knowledgeChip, promptMsg),
      h(
        'div',
        { class: 'controls' },
        stateChip,
        earsChip,
        micBtn,
        tunerBtn,
        inputSel,
        tunerLine,
        tunerSay,
        micChip,
        meter,
        netChip,
        focusBtn,
        timerChip,
        catchBtn,
        gameChip,
        weatherBtn,
        weatherChip,
        privacyBtn,
        reducedBtn,
        voiceBtn,
        labBtn,
      ),
      h(
        'p',
        { class: 'hints' },
        'Click to poke · stroke slowly to pet · wiggle to tickle · drag to pick up, flick to throw · press and hold to squish · F focus · C catch (or grab the ball) · W wake · S sleep · D delight · hold Space to get attention · G gag · X dismiss · V voice · Esc privacy stop · P resume',
      ),
      audioMsg,
      playMsg,
      weatherPanel,
      notesPanel,
      credits,
      h('div', { class: 'controls' }, speechLabel, earsLabel, followLabel, captionsLabel, speechInstall, speechNote),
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
    voiceBtn.setAttribute('aria-pressed', String(b.voice.isEnabled()));
    voiceBtn.textContent = b.voice.isEnabled() ? '🔊 Voice on (V)' : 'Voice off (V)';
    document.body.classList.toggle('privacy-stopped', stopped);

    const a = b.audio.status();
    micBtn.hidden = !a.available || a.purpose === 'tuner';
    micBtn.textContent = a.source === 'microphone' ? 'Stop mic' : '🎸 Music mode (mic)';
    micBtn.setAttribute('aria-pressed', String(a.source === 'microphone'));
    tunerBtn.hidden = !a.available || (a.source !== null && a.purpose !== 'tuner');
    tunerBtn.textContent = a.purpose === 'tuner' ? 'Stop tuner' : '🎸 Tuner';
    tunerBtn.setAttribute('aria-pressed', String(a.purpose === 'tuner'));
    const tn = b.audio.tuner();
    tunerLine.hidden = !tn;
    if (tn) {
      tunerLine.textContent = `♪ ${tn.line}`;
      tunerLine.classList.toggle('in-tune', tn.inTune);
      const say = tn.note ? `${tn.note}${tn.inTune ? ', in tune' : ''}` : '';
      if (say && say !== tunerSaid) tunerSay.textContent = say;
      tunerSaid = say;
    }
    micChip.className = `chip mic-chip ${a.source === 'microphone' ? 'live' : a.source ? 'mock' : ''}`;
    micChip.textContent =
      a.source === 'microphone' ? `● MIC LIVE${a.active ? ' · hearing music' : ''}` : a.source ? `♪ ${a.label}` : '🎙 off';
    micChip.title = a.source === 'microphone' ? `${a.label} — analyzed locally, not recorded or sent anywhere` : '';
    meter.hidden = !a.source;
    (meter.firstElementChild as HTMLElement).style.width = `${Math.round(a.level * 100)}%`;
    audioMsg.textContent =
      a.error ??
      (a.source === 'microphone'
        ? a.purpose === 'tuner'
          ? 'Tuner: play one string at a time. Pitch is worked out locally; nothing is recorded or sent. Esc stops instantly.'
          : 'Listening locally for music only. Nothing is recorded or sent. Esc stops instantly.'
        : '');
    renderPlay();
    speechBox.checked = b.speech.isEnabled();
    const ears = b.ears.state();
    earsBox.checked = ears.enabled;
    earsChip.hidden = !ears.active && !(ears.enabled && ears.error);
    followBox.checked = b.ears.followUps();
    followBox.disabled = !ears.enabled;
    earsChip.textContent = ears.active && ears.followUp ? '● Go ahead (follow-up, no name needed)' : ears.active ? (ears.heard ? `● Heard: “${ears.heard}”` : ears.heard === '' ? '● Listening… (say the rest)' : `● Listening for “${b.characterName}”`) : `○ Not listening: ${ears.error ?? ''}`;
    captionsBox.checked = b.captions.enabled();
    const cap = b.captions.get();
    liveCaption.hidden = !cap;
    if (cap) {
      const status = cap.source === null ? '○ not listening (turn on push-to-talk or ears)' : cap.canHear ? `● hearing${cap.source === 'push-to-talk' ? ' (push-to-talk)' : ''}` : cap.source === 'push-to-talk' ? '○ finishing…' : '○ not hearing (restarting)';
      const words = cap.text.length > 90 ? `…${cap.text.slice(-90)}` : cap.text; // the latest words
      liveCaption.textContent = words ? `${status} · “${words}”` : status;
      liveCaption.classList.toggle('hearing', cap.canHear);
      liveCaption.classList.toggle('final', cap.final);
    }
    const heard = b.speech.interim();
    if (s.state === 'listening') readable.textContent = heard ? `Listening… “${heard}”` : 'Listening…';
  };
  const offText = b.onText((text, kind) => {
    if (kind === 'cancel') return;
    readable.textContent = text;
  });
  const offChange = b.onChange(refresh);
  const offConvo = b.conversation.onChange(renderConvo);
  const offWeather = b.weather.onChange(renderWeather);
  const offKnowledge = b.knowledge.onChange(renderKnowledge);
  renderKnowledge();
  renderWeather(b.weather.state());
  renderConvo();
  // Where the newest answer's source card sits on the stage (it moves with layout and scrolling).
  let lastSource = '';
  const syncSource = () => {
    if (!b.sourceAt) return;
    const last = convoList.lastElementChild;
    const card = last?.querySelector('.citations .cite') ?? null;
    const sr = stage.getBoundingClientRect();
    let at: { x: number; y: number } | null = null;
    if (card instanceof HTMLElement && card.offsetParent && sr.width > 0 && sr.height > 0) {
      const r = card.getBoundingClientRect();
      at = { x: Math.round(((r.left + r.width / 2 - sr.left) / sr.width) * 1000) / 1000, y: Math.round(((r.top + r.height / 2 - sr.top) / sr.height) * 1000) / 1000 };
    }
    const key = at ? `${at.x},${at.y}` : '';
    if (key !== lastSource) {
      lastSource = key;
      b.sourceAt(at);
    }
  };
  const timer = window.setInterval(() => {
    refresh();
    syncSource();
  }, 100);
  refresh();
  return {
    stage,
    canvas,
    dispose: () => {
      offText();
      offVoice();
      clearTimeout(voiceFade);
      offChange();
      offConvo();
      offWeather();
      offKnowledge();
      clearInterval(timer);
    },
  };
}
