// L1: what this Hyprland actually reports, so the adapter's assumptions ("L1: check" in
// src/hosts/desktop/environment/hyprland.ts) can be checked. Privacy: only the fields the adapter uses
// are kept; every window title and class is replaced, and only event *names* are recorded.
//
//   node spikes/linux/hyprland-shape.mjs <out.json> [event seconds]
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import net from 'node:net';
import { join } from 'node:path';

const out = process.argv[2];
const SECONDS = Number(process.argv[3] ?? 10);
const hyprctl = (what) => JSON.parse(execFileSync('hyprctl', ['-j', what]).toString());

const keep = (o, keys) => Object.fromEntries(keys.filter((k) => k in o).map((k) => [k, o[k]]));
const monitors = hyprctl('monitors');
const clients = hyprctl('clients');
const active = hyprctl('activewindow');

const shape = {
  version: (() => {
    try {
      return hyprctl('version').tag ?? hyprctl('version').version ?? 'unknown';
    } catch {
      return 'unknown';
    }
  })(),
  // Every key Hyprland sends (to spot renames), then the used fields only.
  monitorKeys: Object.keys(monitors[0] ?? {}),
  clientKeys: Object.keys(clients[0] ?? {}),
  monitors: monitors.map((m) => keep(m, ['id', 'name', 'x', 'y', 'width', 'height', 'scale', 'focused', 'activeWorkspace', 'reserved', 'transform'])),
  clients: clients.map((c, i) => ({
    ...keep(c, ['address', 'mapped', 'hidden', 'at', 'size', 'workspace', 'floating', 'monitor', 'fullscreen', 'fullscreenClient', 'focusHistoryID']),
    class: `class-${i}`,
    title: `title-${i}`,
  })),
  activeWindow: active && active.address ? { address: active.address } : {},
  fullscreenType: typeof clients[0]?.fullscreen,
  events: [],
};

// Event names only, for a few seconds: move a window, switch workspace, fullscreen something meanwhile.
const sock = join(process.env.XDG_RUNTIME_DIR ?? `/run/user/${process.getuid()}`, 'hypr', process.env.HYPRLAND_INSTANCE_SIGNATURE ?? '', '.socket2.sock');
await new Promise((resolve) => {
  const s = net.createConnection(sock);
  let buf = '';
  s.on('data', (d) => {
    buf += d.toString();
    const lines = buf.split('\n');
    buf = lines.pop() ?? '';
    for (const l of lines) {
      const i = l.indexOf('>>');
      if (i > 0) shape.events.push(l.slice(0, i));
    }
  });
  s.on('error', (e) => {
    shape.events.push(`(could not read ${sock}: ${e.message})`);
    resolve();
  });
  setTimeout(() => {
    s.destroy();
    resolve();
  }, SECONDS * 1000);
});

writeFileSync(out, JSON.stringify(shape, null, 2));
console.log(`Hyprland ${shape.version}: ${shape.monitors.length} monitor(s), ${shape.clients.length} window(s), ${shape.events.length} events (${[...new Set(shape.events)].join(', ') || 'none'}). Written to ${out}.`);
