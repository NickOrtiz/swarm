import '@fontsource/space-grotesk/400.css';
import '@fontsource/space-grotesk/500.css';
import '@fontsource/ibm-plex-mono/400.css';
import './travel.css';
import { World } from '../app/world';
import { DEFAULT_PALETTE, DEFAULT_TUNING, drawPlan, LEAVE_S, planMote } from '../characters/mote';
import { CanvasSurface } from '../hosts/browser/canvas';
import { h } from '../hosts/browser/dom';
import { bindPointer } from '../hosts/browser/input';
import { startLoop } from '../hosts/browser/loop';
import { parseTravelRequest, SimNetwork, Traveler, type Block, type Note, type Place, type TravelEvent, type Why } from '../travel';

/**
 * T1 of docs/TRAVEL.md: three pretend devices in one page, each with its own World and its own half of
 * the handover, on a pretend network. Nothing is sent anywhere or stored. Composition root.
 */
const PLACES: ReadonlyArray<Place & { title: string }> = [
  { id: 'mac', title: 'Mac', names: ['mac', 'macbook', 'desktop'] },
  { id: 'laptop', title: 'Linux laptop', names: ['laptop', 'linux', 'linux laptop'] },
  { id: 'phone', title: 'Phone', names: ['phone', 'android'] },
];
/** As said in a sentence. */
const title = (id: string) => (id === 'mac' ? 'Mac' : id);
const SWITCHES = [
  ['locked', 'Locked'],
  ['quiet', 'Quiet'],
  ['focus', 'Focus'],
  ['cut', 'Cut off'],
] as const;
type Switch = (typeof SWITCHES)[number][0];

const WHY: Record<Why | 'text' | 'full', (to: string) => string> = {
  locked: (d) => `The ${d} is locked.`,
  asleep: (d) => `The ${d} is asleep.`,
  quiet: (d) => `The ${d} is in quiet mode.`,
  focus: (d) => `You're focusing on the ${d}.`,
  stopped: (d) => `The ${d} is in privacy stop.`,
  dismissed: (d) => `You put Mote away on the ${d}. Summon it there first.`,
  'out-of-touch': (d) => `The ${d} can't be reached.`,
  'no-answer': (d) => `The ${d} didn't answer.`,
  'not-here': () => "Mote isn't on this device. Summon it first.",
  busy: () => "Mote's already on its way somewhere.",
  unknown: () => "Mote doesn't know that device.",
  text: () => "That's too long to carry (500 characters at most).",
  full: () => 'Too many messages are waiting already.',
};

let reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const net = new SimNetwork((to, from, m) => devices.get(to)?.traveler.receive(from, m));

function makeDevice(place: (typeof PLACES)[number], index: number) {
  const memory = new Map<string, string>();
  const world = new World({
    seed: index + 1,
    tuning: { ...DEFAULT_TUNING, reducedMotion },
    storage: { getItem: (k) => memory.get(k) ?? null, setItem: (k, v) => void memory.set(k, v) },
    toys: false,
  });
  const on: Record<Switch, boolean> = { locked: false, quiet: false, focus: false, cut: false };
  let usedAt = -Infinity;

  // ── layout ──
  const canvas = h('canvas', { role: 'img', 'aria-label': `The ${place.title}'s screen` });
  const lock = h('div', { class: 'lock', hidden: true }, 'Locked');
  const cardText = h('div', { class: 'text' });
  const card = h('div', { class: 'card', role: 'status', hidden: true }, h('div', {}, h('small', {}, 'Mote brought you a message'), cardText), h('button', { type: 'button', onclick: () => { card.hidden = true; traveler.read(); } }, 'Got it'));
  const state = h('span', { class: 'state' });
  const reply = h('p', { class: 'reply', role: 'status' });
  const waiting = h('ul', { class: 'waiting', 'aria-label': 'Messages waiting to be delivered' });
  const input = h('input', { type: 'text', autocomplete: 'off', 'aria-label': `Say something to Mote on the ${place.title}`, placeholder: index === 0 ? 'tell the laptop: back up the photos' : 'go to the mac' });
  const form = h('form', {}, input, h('button', { type: 'submit' }, 'Say'));
  const summonButton = h('button', { type: 'button', onclick: () => summon() }, 'Summon');
  const awayButton = h('button', { type: 'button', onclick: () => dismiss() }, 'Put away');
  const restartButton = h('button', { type: 'button', title: 'As if the app quit and started again', onclick: () => restart() }, 'Restart');
  const root = h(
    'section',
    { class: 'device', 'aria-label': place.title },
    h('div', { class: 'head' }, h('h2', {}, place.title), state),
    h('div', { class: 'screen' }, canvas, card, lock),
    h('div', { class: 'row' }, summonButton, awayButton, restartButton),
    form,
    reply,
    waiting,
    h('div', { class: 'row' }, ...SWITCHES.map(([key, label]) => {
      const box = h('input', { type: 'checkbox', onchange: () => flip(key, box.checked) });
      return h('label', {}, box, label);
    })),
  );

  const surface = new CanvasSurface(canvas, (w, hgt) => world.setViewport(w, hgt));
  bindPointer(canvas, (p) => {
    if (!traveler.here) return;
    if (p.kind !== 'move') used();
    world.pointer(p);
  }, () => true);

  // ── the handover ──
  const blocked = (): Block | null => (on.locked ? 'locked' : on.quiet ? 'quiet' : on.focus ? 'focus' : null);
  const start = (): Traveler => new Traveler({
    id: place.id,
    peers: PLACES.filter((p) => p.id !== place.id).map((p) => p.id),
    send: (to, m) => net.send(Date.now(), place.id, to, m),
    newId: () => crypto.randomUUID(),
    leaveMs: LEAVE_S * 1000,
    blocked,
    busy: () => performance.now() - usedAt < 4000 || input.value !== '' || !['idle', 'curious', 'dormant'].includes(world.snapshot().state),
    on: happened,
    restore: memory.get('travel') ?? null,
    saved: (s) => void memory.set('travel', s),
  });
  let traveler = start();
  /** Always up and down through the top: a side would look wrong whenever the other device is on the other one. */
  const top = () => ({ x: world.body.surfaceCenter.x, y: -0.02 });

  function happened(e: TravelEvent): void {
    switch (e.type) {
      case 'leave':
        world.body.leaveBy(top(), { note: e.carrying });
        reply.textContent = e.carrying ? `Mote takes the message to the ${title(e.to)}.` : `Mote leaves for the ${title(e.to)}.`;
        return;
      case 'arrive':
        canvas.style.opacity = '1';
        if (e.from) world.body.arriveFrom(top(), { note: e.notes.length > 0 });
        else world.body.placeAt({ x: 1.04, y: -0.3 });
        reply.textContent = e.from ? `Mote arrives from the ${title(e.from)}.` : 'Mote comes out.';
        // Awake as it comes in: the waking stretch runs under the ribbon, and the shake lands as it gathers.
        world.dispatch({ type: 'command.wake' });
        return showNotes(e.notes);
      case 'back':
        world.body.arriveFrom(top());
        world.dispatch({ type: 'command.wake' });
        reply.textContent = `Mote came back. ${WHY[e.why](title(e.from))}`;
        return;
      case 'refused':
        return no(WHY[e.why](title(e.to)));
      case 'notes':
        return showNotes(e.notes);
    }
  }

  function showNotes(notes: Note[]): void {
    if (!notes.length) return;
    cardText.textContent = [card.hidden ? '' : cardText.textContent, ...notes.map((n) => n.text)].filter(Boolean).join('\n');
    card.hidden = false;
  }
  function no(message: string): void {
    reply.textContent = message;
    if (traveler.here) world.decline(message);
  }
  function used(): void {
    usedAt = performance.now();
    traveler.used();
  }
  function summon(): void {
    if (traveler.here) world.dispatch({ type: 'command.wake' });
    traveler.summon();
  }
  function dismiss(): void {
    traveler.dismiss();
    world.dispatch({ type: 'command.sleep' });
    canvas.style.opacity = '0';
    reply.textContent = '';
  }
  /** As if the app quit and started again: only what it saved is left. */
  function restart(): void {
    traveler = start();
    world.dispatch({ type: 'command.sleep' });
    canvas.style.opacity = '0';
    card.hidden = true;
    reply.textContent = 'Restarted.';
    showNotes([...traveler.unread]);
  }
  function flip(key: Switch, value: boolean): void {
    on[key] = value;
    if (key === 'cut') net.setCut(place.id, value);
    if (key === 'locked') lock.hidden = !value;
    if (key === 'quiet') world.setQuiet(value);
    if (key === 'focus') {
      if (value) world.play.startTimer('focus', 25 * 60_000);
      else world.play.stopTimer();
    }
    traveler.changed();
  }
  function say(text: string): void {
    used();
    const ask = parseTravelRequest(text, PLACES.filter((p) => p.id !== place.id));
    if (ask?.kind === 'go') {
      const why = traveler.go(ask.to);
      if (why) no(WHY[why](title(ask.to)));
    } else if (ask?.kind === 'tell') {
      const r = traveler.tell(ask.to, ask.text);
      if (!r.ok) no(WHY[r.error](title(ask.to)));
      else if (!r.going) reply.textContent = `${WHY[r.why!](title(ask.to))} Mote will take it over when it can.`;
    } else if (!traveler.here) no(WHY['not-here'](''));
    else reply.textContent = world.submitPrompt(text, 'typed') ?? '';
  }
  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const text = input.value.trim();
    input.value = '';
    if (text) say(text);
  });
  world.onConversation(() => {
    const last = world.conversation.at(-1);
    if (last?.role === 'character') reply.textContent = last.text;
  });

  let wasHere = false;
  let waitingShown = '';
  function frame(dt: number): void {
    traveler.update(Date.now());
    const here = traveler.here;
    // Gone from here: its own sleep, so nothing keeps running for an empty screen.
    if (wasHere && !here && world.body.transitMode === 'gone') world.dispatch({ type: 'command.sleep' });
    if (here || world.body.transitMode !== 'gone') wasHere = here || world.body.transitMode === 'out';
    if (here || world.body.transitMode === 'out' || world.snapshot().state !== 'dormant') {
      world.tick(dt);
      surface.ctx.clearRect(0, 0, surface.width, surface.height);
      if (traveler.phase !== 'away' || world.body.transitMode !== null) drawPlan(surface.ctx, planMote(world.body, surface.width, surface.height, DEFAULT_PALETTE, { shadow: false }));
    }
    root.classList.toggle('here', here);
    const line = here ? 'Mote is here' : traveler.phase === 'calling' ? 'calling Mote…' : 'empty';
    if (state.textContent !== line) state.textContent = line;
    awayButton.disabled = !here;
    const queue = traveler.waiting.map((n) => n.id).join();
    if (queue !== waitingShown) {
      waitingShown = queue;
      waiting.replaceChildren(...traveler.waiting.map((n) => h('li', {}, `For the ${title(n.to)}: ${n.text}`, h('button', { type: 'button', onclick: () => traveler.cancelNote(n.id) }, 'Cancel'))));
    }
  }
  return { root, get traveler() { return traveler; }, restart, world, frame, say, summon, dismiss, flip };
}

const devices = new Map(PLACES.map((p, i) => [p.id, makeDevice(p, i)] as const));
const reducedBox = h('input', {
  type: 'checkbox',
  onchange: () => {
    reducedMotion = reducedBox.checked;
    for (const d of devices.values()) d.world.setTuning({ ...d.world.getTuning(), reducedMotion });
  },
});
reducedBox.checked = reducedMotion;
document.getElementById('travel')!.append(
  h(
    'header',
    {},
    h('h1', {}, 'One Mote, three devices ', h('span', { class: 'badge' }, 'PRETEND')),
    h('p', {}, 'Summon Mote on another device, say "go to the laptop", or give it a message to carry. The switches show what stops it, and "Cut off" takes a device off the network. Nothing here is sent anywhere.'),
  ),
  h('div', { class: 'bar' }, h('label', {}, reducedBox, 'Reduced motion'), h('button', { type: 'button', title: 'The next handover message goes missing', onclick: () => net.loseNext(1) }, 'Lose the next handover message')),
  h('main', { class: 'devices' }, ...[...devices.values()].map((d) => d.root)),
);
startLoop((dt) => {
  net.update(Date.now());
  for (const d of devices.values()) d.frame(dt);
});
devices.get('mac')!.summon();
if (import.meta.env.DEV) Object.assign(window, { swarmTravel: { devices, net } });
