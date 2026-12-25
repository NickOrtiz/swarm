import '@fontsource/space-grotesk/400.css';
import '@fontsource/space-grotesk/500.css';
import '@fontsource/ibm-plex-mono/400.css';
import './settings.css';
import { h } from '../hosts/browser/dom';
import { describeFamiliarity, parseFamiliarity } from '../familiarity';
import { tauriInvoke } from '../hosts/desktop/bridge';

/**
 * The Settings window (docs/DESKTOP.md): what Mote does, sounds and shows, what it may use, and the
 * owner's other devices (docs/TRAVEL.md). It shows what's true now, whoever changed it: the shell is asked
 * once a second.
 */
interface Settings {
  status: Record<Name, boolean> & { stopped: boolean; listening: boolean };
  canPerch: boolean;
  canHear: boolean;
  /** The natural voices are set up on this computer. */
  canSpeak: boolean;
  claudeCode: boolean;
  notes: string | null;
  canOpen: number;
  /** What Mote remembers, as saved. */
  memory: string | null;
}
type Name = 'wander' | 'quiet' | 'perch' | 'voice' | 'natural' | 'captions' | 'buttons' | 'ears';
interface State {
  on: boolean;
  /** Travelling on its own. */
  own: boolean;
  /** Claude Code updates are shared. */
  news: boolean;
  /** Reminders are told wherever Mote is. */
  reminders: boolean;
  /** What Mote remembers is shared. */
  memory: boolean;
  stopped: boolean;
  connected: boolean;
  offering: boolean;
  me: { id: string; name: string };
  devices: Array<{ id: string; name: string; inTouch: boolean }>;
}

const invoke = tauriInvoke();
const root = document.getElementById('settings')!;
const message = h('p', { role: 'status' });
const say = (text: string, bad = false) => {
  message.textContent = text;
  message.className = bad ? 'error' : '';
};
async function run<T>(command: string, args?: Record<string, unknown>): Promise<T | null> {
  try {
    const out = (await invoke!(command, args)) as T;
    await refresh();
    return out ?? (true as T);
  } catch (e) {
    say(`${String(e).replace(/^./, (c) => c.toUpperCase())}.`, true);
    await refresh();
    return null;
  }
}

/** A setting the page or the shell keeps: shown as it is, a moment after it was asked for. */
const boxes = new Map<Name | 'claude-code', HTMLInputElement>();
function setting(name: Name | 'claude-code', label: string, about: string): HTMLElement {
  const box = h('input', { type: 'checkbox', 'aria-describedby': `about-${name}`, onchange: () => void change(name, box.checked) });
  boxes.set(name, box);
  return h('div', {}, h('label', { class: 'on' }, box, label), h('p', { id: `about-${name}` }, about));
}
/** Not redrawn while a change is on its way, so the check mark doesn't jump back and forth. */
let changing = 0;
async function change(name: string, on: boolean): Promise<void> {
  say('');
  changing++;
  try {
    await invoke!('settings_set', { name, on });
    await new Promise((r) => setTimeout(r, 400));
  } catch (e) {
    say(`${String(e)}.`, true);
  } finally {
    changing--;
  }
  await refresh();
}
const act = (what: string, label: string) => h('button', { type: 'button', onclick: () => { say(''); void run('settings_do', { what }); } }, label);
const notesPath = h('p');
const forgetNotes = act('forget-notes', 'Forget it');
const openCount = h('p');
const memory = h('div');
const forgetMemory = act('forget-memory', 'Forget all of this');
let memoryShown = '';
async function refreshSettings(): Promise<void> {
  const s = (await invoke!('settings_state')) as Settings;
  if (changing) return;
  for (const [name, box] of boxes) box.checked = name === 'claude-code' ? s.claudeCode : s.status[name];
  boxes.get('perch')!.disabled = !s.canPerch;
  boxes.get('ears')!.disabled = !s.canHear;
  boxes.get('natural')!.disabled = !s.canSpeak;
  notesPath.textContent = s.notes ?? 'None chosen: Mote answers from its sample notes.';
  forgetNotes.disabled = !s.notes;
  const lines = describeFamiliarity(parseFamiliarity(s.memory), (at) => at.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }));
  if (lines.join() !== memoryShown) memory.replaceChildren(...lines.map((l) => h('p', {}, l)));
  memoryShown = lines.join();
  forgetMemory.disabled = lines.length === 1;
  openCount.textContent = `${s.canOpen} ${s.canOpen === 1 ? 'thing' : 'things'} on your list. Mote opens nothing else.`;
}

const onBox = h('input', { type: 'checkbox', onchange: () => { say(''); void run('devices_on', { on: onBox.checked }); } });
const ownBox = h('input', { type: 'checkbox', onchange: () => { say(''); void run('devices_own', { on: ownBox.checked }); } });
const newsBox = h('input', { type: 'checkbox', onchange: () => { say(''); void run('devices_news', { on: newsBox.checked }); } });
const remindersBox = h('input', { type: 'checkbox', onchange: () => { say(''); void run('devices_reminders', { on: remindersBox.checked }); } });
const memoryBox = h('input', { type: 'checkbox', onchange: () => { say(''); void run('devices_memory', { on: memoryBox.checked }); } });
const status = h('p', { id: 'travel-status' });
const myName = h('input', { type: 'text', maxlength: 40, 'aria-label': "This device's name", onchange: () => void run('devices_rename', { id: state!.me.id, name: myName.value }) });
const list = h('ul');
const none = h('p', {}, 'None yet.');
const showCode = h('button', { type: 'button', onclick: () => void offer() }, 'Show a code');
const code = h('output', { class: 'code' });
const codeHelp = h('p', {}, 'On the other device: Mote’s menu → Settings…, and type this there. It works once, for 10 minutes.');
const typed = h('input', { type: 'text', class: 'code', autocomplete: 'off', spellcheck: 'false', 'aria-label': "The other device's code", placeholder: 'XXXXX-XXXXX-XXXXX-XXXXX-XXXXX' });
const pairButton = h('button', { type: 'submit' }, 'Pair');
const form = h('form', {}, typed, pairButton);
form.addEventListener('submit', (ev) => {
  ev.preventDefault();
  void pair();
});
const pairing = h('div', {}, h('h3', {}, 'Pair another device'), h('p', {}, 'Show a code on one device and type it on the other.'), code, codeHelp, h('div', { style: 'margin: 8px 0' }, showCode), form);

let state: State | null = null;
let shown = '';
async function refresh(): Promise<void> {
  await refreshSettings();
  state = (await invoke!('devices_state')) as State;
  const s = state;
  onBox.checked = s.on;
  ownBox.checked = s.own;
  newsBox.checked = s.news;
  remindersBox.checked = s.reminders;
  memoryBox.checked = s.memory;
  ownBox.disabled = newsBox.disabled = remindersBox.disabled = memoryBox.disabled = !s.on;
  status.textContent = !s.on
    ? 'Off: Mote stays on this device, and listens to nothing.'
    : s.stopped
      ? 'Privacy stop is on: not connected.'
      : s.connected
        ? 'Connected over Tailscale. Only devices you paired are heard.'
        : 'Not connected. Is Tailscale on?';
  if (document.activeElement !== myName) myName.value = s.me.name;
  showCode.disabled = pairButton.disabled = !s.connected;
  if (!s.offering) code.value = '';
  code.hidden = codeHelp.hidden = !code.value;
  const key = JSON.stringify(s.devices);
  if (key === shown || list.contains(document.activeElement)) return;
  shown = key;
  none.hidden = s.devices.length > 0;
  list.replaceChildren(
    ...s.devices.map((d) => {
      const name = h('input', { type: 'text', maxlength: 40, value: d.name, 'aria-label': `What you call ${d.name}`, onchange: () => void run('devices_rename', { id: d.id, name: name.value }) });
      const forget = h('button', { type: 'button', onclick: () => { forget.blur(); void run('devices_forget', { id: d.id }); } }, 'Forget');
      return h('li', {}, name, h('span', { class: `touch ${d.inTouch ? 'yes' : ''}` }, d.inTouch ? 'in touch' : 'not in touch'), forget);
    }),
  );
}
async function offer(): Promise<void> {
  say('');
  const c = await run<string>('devices_code');
  if (c) {
    code.value = c;
    code.hidden = codeHelp.hidden = false;
  }
}
async function pair(): Promise<void> {
  if (!typed.value.trim()) return;
  say('Asking the other device…');
  const name = await run<string>('devices_ask', { code: typed.value });
  if (!name) return;
  typed.value = '';
  say(`Paired with ${name}.`);
}

if (!invoke) root.append(h('p', {}, 'This page belongs to the Mote desktop app.'));
else {
  const apple = navigator.userAgent.includes('Mac');
  root.append(
    h('h1', {}, 'Mote’s settings'),
    message,
    h('section', {}, h('h2', {}, 'Behaviour'),
      setting('wander', 'Wander along the top', 'Off, it stays by its corner.'),
      setting('perch', 'Perch on window edges', `Now and then it hops onto a window and rides along. Uses window positions, never titles or app names.${apple ? '' : ' Needs Hyprland.'}`),
      setting('quiet', 'Quiet', 'Company without starting anything, and without sound. Also in the menu.')),
    h('section', {}, h('h2', {}, 'Sound and display'),
      setting('voice', 'Voice', 'Its chirps and hums.'),
      setting('natural', 'Natural voices for Iris and Void', `Made on this computer, and nothing is sent anywhere. Off, they use the system’s voices. Needs a one-time setup: pnpm voice:setup.${apple ? '' : ' On an older computer they may be slow to start.'}`),
      setting('buttons', 'Buttons above Mote', 'Until Mote quits. Right-clicking Mote does the same.'),
      setting('captions', 'Captions', 'Says in words what Mote is doing. Until Mote quits.')),
    h('section', {}, h('h2', {}, 'Listening'),
      setting('ears', 'Answer to its name', `Uses the microphone, only while Mote is out. Everything stays on this computer, and nothing is kept.${apple ? '' : ' Needs macOS for now.'}`)),
    h('section', {}, h('h2', {}, 'Your notes and apps'),
      h('div', {}, h('h3', {}, 'Notes folder'), notesPath, h('div', { class: 'row' }, act('choose-notes', 'Choose…'), forgetNotes)),
      h('div', {}, h('h3', {}, 'What Mote can open'), openCount, h('div', { class: 'row' }, act('can-open', 'Edit the list')))),
    h('section', {}, h('h2', {}, 'Claude Code'),
      setting('claude-code', 'Tell me when Claude Code is done', 'Or when it needs you. Hears only that, and the project folder’s name. Needs Mote’s hooks in Claude Code’s settings.')),
    h('section', {}, h('h2', {}, 'Your devices'),
      h('p', {}, 'Mote can move between your computers and carry messages: “go to the laptop”, “tell the laptop: back up the photos”. Turn each of these on there too.'),
      h('div', {}, h('label', { class: 'on' }, onBox, 'Let Mote travel between my devices'), status),
      h('div', {}, h('label', { class: 'on' }, ownBox, 'Let it travel on its own'), h('p', {}, 'Once you’ve stepped away from here, to a device you’ve used in the last 10 minutes. Quiet and focus keep it where it is.')),
      h('div', {}, h('label', { class: 'on' }, newsBox, 'Share Claude Code updates'), h('p', {}, 'Mote tells you wherever it is, and says which device. Shares the project folder’s name, never prompts, answers or commands.')),
      h('div', {}, h('label', { class: 'on' }, remindersBox, 'Share reminders'), h('p', {}, 'One that’s due is shown wherever Mote is, instead of calling it back here. Shares its text, once it’s due.')),
      h('div', {}, h('label', { class: 'on' }, memoryBox, 'Share what Mote remembers'), h('p', {}, 'The counts and dates under “What Mote remembers”, so it knows you equally well on each. Forgetting then forgets on both.')),
      h('div', {}, h('h3', {}, 'This device'), myName),
      h('div', {}, h('h3', {}, 'Paired with'), none, list),
      pairing),
    h('section', {}, h('h2', {}, 'What Mote remembers'),
      h('p', {}, 'Counts and dates of your time together, and nothing else. They make small differences: a greeting after a while, a favourite game. Brought up to date about once a minute.'),
      memory,
      h('div', { class: 'row' }, forgetMemory)),
    h('section', {}, h('h2', {}, 'Privacy'),
      h('p', {}, 'Privacy stop, in the menu, ends everything at once.'),
      h('div', { class: 'row' }, act('access', 'What Mote can access…'))),
  );
  void refresh();
  setInterval(() => void refresh(), 1000);
}
