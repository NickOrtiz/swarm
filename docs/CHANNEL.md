# The local channel (format proposed 2026-12-21)

How other programs on the same computer reach the Mote app: the `mote` command, Claude Code's hooks, and on Linux the key bindings and Waybar (L2). `desktop/src-tauri/src/channel.rs` is the one implementation; the app and the `mote` command both use it.

- **A Unix socket, never a network port.** `mote.sock`, mode 0600, in a folder only the owner can enter:
  - macOS: `~/Library/Application Support/dev.swarm.mote/`
  - Linux: `$XDG_RUNTIME_DIR/swarm/`
- **A token** beside it (`channel-token`, mode 0600). Messages without it are refused.
- **One JSON line in, one JSON line back,** then the connection closes. At most 4 KB.

```
→ {"v":1,"token":"…","event":{"source":"claude-code","type":"completed","session":"…","project":"SWARM"}}
← {"ok":true}
← {"ok":false,"error":"…"}
```

## `event`: something happened elsewhere

`type` is one of `started`, `completed`, `failed`, `attention`, `approval` (`COMPANIONSHIP.md` item 41). `source` must be one the app knows. The app sets the time itself and rebuilds the message from these fields only.

**An event can only make Mote show a sign.** It never runs, opens, saves or approves anything (item 43).

## `command`: reserved for L2

`{"v":1,"token":"…","command":"toggle"}`, from the fixed list in `spikes/LINUX.md` §5. Not implemented yet: the app refuses it.
