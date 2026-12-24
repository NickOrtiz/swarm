<p align="center">
  <img src="docs/assets/readme-banner.jpg" alt="mote — Swarm / Character 001. A small form of intelligence. Beside the wordmark, Mote: an open sphere of glowing dots joined by faint lines, mostly blue-white with a few mint and orchid." width="100%">
</p>

**Mote** is a small, curious creature made of particles that lives on your desktop. It doesn't talk. It wanders along the top of your screen, purrs when you pet it, dances to your guitar, finds things in your notes, and answers with signs, symbols and little sounds. Its central question is *"What's that?"*

**Swarm** is the platform underneath: shared senses, knowledge and behaviour that different characters can use. Mote is the first.

<p align="center">
  <img src="docs/assets/readme-expressions.jpg" alt="Three stills of Mote: idle, a loose glowing cluster; a happy face formed from its dots; and an hourglass shape it takes during a focus session." width="100%">
</p>

## Why it exists

Most assistants are a text box, sometimes with a face on top. Swarm starts from the other end: a character you'd enjoy having around even when it does nothing useful, which can then also help.

- **Character first.** It has moods, habits and rituals, and it's alive with no AI connected. Everything here runs without a language model.
- **What you know comes first.** It looks in your own notes, says where an answer came from, and says so when it doesn't know.
- **Private by default.** Microphone, camera and notes are opt-in, and one shortcut stops everything. Audio and video are processed on your machine and never kept.

## What it can do

| | |
|---|---|
| **Be a creature** | Idle habits, moods, play, a nest to sleep in. Poke, pet, tickle, pick up or throw it. It slowly forms favourites and greets you after time away |
| **Use your notes** | Searches a folder of Markdown (such as an Obsidian vault), cites the note and opens it. "Note: …" saves a new one |
| **Help through the day** | Reminders, focus timer, saving the clipboard, and opening apps, sites and folders from a list you write |
| **Watch Claude Code** | Holds up a sign when a session finishes, fails or needs you |
| **Move between computers** | One Mote shared by a paired Mac and Linux machine over Tailscale. It can carry messages, reminders and Claude Code updates |
| **Play along with music** | Moves to what it hears; includes a guitar tuner |
| **Look things up** | Optional Wikipedia research, weather and release news, with sources and dates |
| **Appear on camera** | The Stage puts it in your webcam picture, beside or behind you, and it reacts to your hands. Made for OBS |

The desktop app is the everyday version. The controls for music, the tuner, weather, web research and live tuning are in the **Habitat**, the browser version. In the desktop app, answering to its name ("Mote, …") is macOS only for now.

When words are the right tool, the same dots become another character: **Iris**, a sceptical red eye that reports what was found, or **Void**, a reflective black hole. Both are still being designed.

<p align="center">
  <img src="docs/assets/readme-ensemble.jpg" alt="Three characters side by side. Mote: an open sphere of blue-white dots joined by faint lines. Iris: a red eye of dots inside a ring of white dots. Void: a black disc with a bright rim, warm streams of light curving off each side." width="100%">
</p>

## Get it running

### In the browser

The quickest way to meet Mote. Needs Node.js and pnpm.

```sh
git clone https://github.com/NickOrtiz/swarm.git && cd swarm
pnpm install
pnpm dev            # then open http://127.0.0.1:5173
```

Click Mote, or type *"Why is my canvas blurry on retina screens?"* to see it search its sample notes. **L** opens the Laboratory (tuning, scenarios, replay). **Esc** stops everything.

For the camera Stage, run `pnpm vision:setup` once to download the vision models, then open `/stage.html`.

### On macOS

Also needs [Rust](https://rustup.rs) and Apple's command line tools (`xcode-select --install`).

```sh
pnpm desktop:build
open desktop/src-tauri/target/release/bundle/macos/Mote.app
```

The app is unsigned: if macOS blocks it, right-click it → Open. Mote lives in the menu bar.

| Shortcut | |
|---|---|
| ⌘⇧M | Summon or dismiss |
| ⌃⌘M | Ask |
| ⌥⌘⇧M | Privacy stop |

Optional: `pnpm voice:setup` gives Iris and Void natural voices, made on your computer ([details](docs/DESKTOP.md#natural-voices)).

Then open **Settings…** from its menu to choose your notes folder and turn on what you want. **What Mote can access…** lists everything it can reach.

### On Linux

Tested on Arch with Hyprland. It needs a Wayland compositor with layer-shell, so not GNOME or X11. Packages, key bindings and Waybar setup are in [docs/DESKTOP.md](docs/DESKTOP.md#on-arch-linux-hyprland).

## Status

A personal, experimental project, working on macOS and on Arch with Hyprland. Names are provisional. [docs/ROADMAP.md](docs/ROADMAP.md) has the plan, and [docs/IMPLEMENTATION.md](docs/IMPLEMENTATION.md) records what's built, what's been verified and the known limits.

## For developers

TypeScript, Vite and WebGL/Canvas 2D, with a Tauri (Rust) desktop shell. `pnpm check` runs the typecheck and tests.

The core sends semantic intents ("delight", "touch: pet") and each character turns them into its own performance, so the core knows nothing about particles or Mote.

| Read | For |
|---|---|
| [VISION](docs/VISION.md) | What this is for, and what it isn't |
| [ARCHITECTURE](docs/ARCHITECTURE.md) | Layers and boundaries |
| [Characters](docs/characters/) and [BEHAVIORS](docs/BEHAVIORS.md) | Who they are and how they act |
| [DESKTOP](docs/DESKTOP.md), [TRAVEL](docs/TRAVEL.md), [SPATIAL](docs/SPATIAL.md) | The app, moving between devices, the camera Stage |
| [ASSISTANT](docs/ASSISTANT.md), [KNOWLEDGE](docs/KNOWLEDGE.md) | Everyday help, what it can access, notes and research |
| [AGENTS](AGENTS.md) | Rules for coding agents working here |
