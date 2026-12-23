import '@fontsource/space-grotesk/400.css';
import '@fontsource/space-grotesk/500.css';
import '@fontsource/ibm-plex-mono/400.css';
import './devices.css';
import { h } from '../hosts/browser/dom';
import { tauriInvoke } from '../hosts/desktop/bridge';

/** The Devices window (docs/TRAVEL.md): turn travelling on, pair with a code, rename, forget. */
interface State {
  on: boolean;
  /** Travelling on its own. */
  own: boolean;
  /** Claude Code updates are shared. */
  news: boolean;
  /** Reminders are told wherever Mote is. */
  reminders: boolean;
  stopped: boolean;
  connected: boolean;
  offering: boolean;
  me: { id: string; name: string };
  devices: Array<{ id: string; name: string; inTouch: boolean }>;
}

const invoke = tauriInvoke();
const root = document.getElementById('devices')!;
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

const onBox = h('input', { type: 'checkbox', onchange: () => { say(''); void run('devices_on', { on: onBox.checked }); } });
const ownBox = h('input', { type: 'checkbox', onchange: () => { say(''); void run('devices_own', { on: ownBox.checked }); } });
const newsBox = h('input', { type: 'checkbox', onchange: () => { say(''); void run('devices_news', { on: newsBox.checked }); } });
const remindersBox = h('input', { type: 'checkbox', onchange: () => { say(''); void run('devices_reminders', { on: remindersBox.checked }); } });
const status = h('p');
const myName = h('input', { type: 'text', maxlength: 40, 'aria-label': "This device's name", onchange: () => void run('devices_rename', { id: state!.me.id, name: myName.value }) });
const list = h('ul');
const none = h('p', {}, 'None yet.');
const showCode = h('button', { type: 'button', onclick: () => void offer() }, 'Show a code');
const code = h('output', { class: 'code' });
const codeHelp = h('p', {}, 'On the other device: Mote’s menu → Devices…, and type this there. It works once, for 10 minutes.');
const typed = h('input', { type: 'text', class: 'code', autocomplete: 'off', spellcheck: 'false', 'aria-label': "The other device's code", placeholder: 'XXXXX-XXXXX-XXXXX-XXXXX-XXXXX' });
const pairButton = h('button', { type: 'submit' }, 'Pair');
const form = h('form', {}, typed, pairButton);
form.addEventListener('submit', (ev) => {
  ev.preventDefault();
  void pair();
});
const pairing = h('section', {}, h('h2', {}, 'Pair another device'), h('p', {}, 'Show a code on one device and type it on the other.'), code, codeHelp, h('div', { style: 'margin: 8px 0' }, showCode), form);

let state: State | null = null;
let shown = '';
async function refresh(): Promise<void> {
  state = (await invoke!('devices_state')) as State;
  const s = state;
  onBox.checked = s.on;
  ownBox.checked = s.own;
  newsBox.checked = s.news;
  remindersBox.checked = s.reminders;
  ownBox.disabled = newsBox.disabled = remindersBox.disabled = !s.on;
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
  root.append(
    h('header', {}, h('h1', {}, 'Devices'), h('p', {}, 'Mote can move between your devices and carry messages you give it: “go to the laptop”, “tell the laptop: back up the photos”.')),
    h('div', {}, h('label', { class: 'on' }, onBox, 'Let Mote travel between my devices'), status),
    h('div', {}, h('label', { class: 'on' }, ownBox, 'Let it travel on its own'), h('p', {}, 'Now and then, once you’ve stepped away from here, to a device you’ve used in the last 10 minutes. Turn it on there too. Quiet and focus keep it where it is.')),
    h('div', {}, h('label', { class: 'on' }, newsBox, 'Share Claude Code updates'), h('p', {}, 'Mote tells you wherever it is, and says which device. Shares the project folder’s name, never prompts, answers or commands. Turn it on there too; each device also needs “Tell me when Claude Code is done” in its menu.')),
    h('div', {}, h('label', { class: 'on' }, remindersBox, 'Share reminders'), h('p', {}, 'One that’s due is shown wherever Mote is, instead of calling it back here. Shares its text, once it’s due. Turn it on there too.')),
    message,
    h('section', {}, h('h2', {}, 'This device'), myName),
    h('section', {}, h('h2', {}, 'Paired with'), none, list),
    pairing,
  );
  void refresh();
  setInterval(() => void refresh(), 1000);
}
