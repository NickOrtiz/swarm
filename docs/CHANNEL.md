# The local channel

How other programs on the same computer reach the Mote app: the `mote` command, Claude Code's hooks, and on Linux the key bindings and Waybar. `desktop/src-tauri/src/channel.rs` is the one implementation; the app and the `mote` command both use it.

- **One Unix socket, never a network port.** `mote.sock`, mode 0600:
  - Linux: in `$XDG_RUNTIME_DIR/swarm/`, open while the app runs. The folder must be the owner's alone (0700), or it is refused.
  - macOS: in `~/Library/Application Support/dev.swarm.mote/`, open only while "Tell me when Claude Code is done" is on.
- **One line in, one line back,** then the connection closes (except `status --follow`). At most 4 KB. The first character says which kind it is: `{` is an event, anything else is a command.

## Events: something happened elsewhere

```
→ {"v":1,"token":"…","event":{"source":"claude-code","type":"completed","session":"…","project":"SWARM"}}
← {"ok":true}
← {"ok":false,"error":"…"}
```

- **A token** (`channel-token` beside the socket, mode 0600) is required.
- Refused while "Tell me when Claude Code is done" is off, and during privacy stop.
- `type` is one of `started`, `completed`, `failed`, `attention`, `approval` (`COMPANIONSHIP.md` item 41). `source` must be one the app knows. The app sets the time itself and rebuilds the message from these fields only.
- With "Share Claude Code updates" on, the app may pass an event to a paired device, over the signed connection and never through this socket (`TRAVEL.md`).
- **An event can only make Mote show a sign.** It never runs, opens, saves or approves anything (item 43).

## Commands: Mote's own controls (Linux)

```
→ toggle
← ok
← error: that's not a command Mote knows (try `mote help`)
```

- A fixed list, at most 64 characters; see `DESKTOP.md`, "Key bindings and Waybar". They do what the tray menu does. None opens, reads or runs anything, and no text is passed on to Mote.
- No token: the folder and socket modes are the guard, as for Hyprland's own sockets.
- They work during privacy stop, because that's how you resume.
- On macOS they are refused: the menu and the shortcuts do this there.
