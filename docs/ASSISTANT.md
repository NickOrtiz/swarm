# Mote as a daily assistant (approved 2026-12-21)

**Status: director-approved order and direction (2026-12-21).** From the owner's "Desktop Intelligence" proposal, checked against the repository and narrowed. It adds to the M9 and M10 rows of `ROADMAP.md`; it doesn't replace them.

> Use AI to develop capabilities, not to run them. Everything here works offline, with no language model.

## Milestones

| | Delivers | Done when |
|---|---|---|
| **U0 Stabilise** | 8-hour soak, perching CPU, ears with a real microphone | 8 hours with no memory growth; results recorded in `IMPLEMENTATION.md` |
| **U1 Your notes on the desktop** (macOS first) | The real vault in the desktop app, capture, open in Obsidian, a shortcut straight to Ask | The folder is picked once and survives a restart; edits made in Obsidian are searchable within seconds; "Note: …" confirms only after the write and can be undone; a cited note opens in Obsidian; paths outside the vault (symlinks included) are refused in tests; privacy stop ends file watching |
| **U2 Everyday actions** | Open apps, sites and projects from a list the owner writes; reminders with notifications; save the clipboard on command; Linux control socket and `mote` command (L2) | Each works offline; anything not on the list is refused |
| **U3 A week of real use** | Combined with the 7-day log (`COMPANIONSHIP.md` item 15) | The owner used it daily because it helped |
| **U4 Events and reactions** | M10.1's Claude Code hook; the nest (M9.4) | Unknown senders rejected; quiet and focus respected |
| **U5 Caretaker** | Stale and duplicate review; context packs for coding agents | Every change to an existing note is shown as a diff first |

**Deferred until daily use shows the need:** QMD (first test about 30 real questions against the current search), Spaces, Overscan, Hermes, n8n, reasoning providers, macOS media control, registered scripts. Window control stays L4 (`spikes/LINUX.md`).

## Capabilities

`src/capabilities/` is a small registry, not a plugin system. Each entry has an id, example phrases, validated input, what it touches, and a result reported only after the work is done. It knows nothing about Mote, who only reacts to the outcome. There is no general "run a command" capability. Ambiguous requests ask rather than guess.

**Action log.** Each run leaves a line: when, which capability, whether it worked. The last 200 are kept locally; the owner can see and clear them. No note text. It doesn't say which note, app or reminder either. It is separate from familiarity memory (`COMPANIONSHIP.md` item 27).

## What Mote can access

**Rule (director, 2026-12-21):** special system permissions are allowed when a feature needs them, as long as the owner can always see what Mote has access to. This replaces "no special macOS permissions" (`COMPANIONSHIP.md` item 34). Each new kind of access is added to this table and to the app's menu → **What Mote can access…**, stays opt-in, and stops with privacy stop.

| Access | When | Limits |
|---|---|---|
| Notes folder | Once you choose one (Settings → Notes folder) | Reads `.md` files in that folder only. Never reads a folder named `Private`, hidden folders, or symlinks. Creates new files in `Inbox/` only; never edits. Deletes only a note it wrote, on undo, if unchanged. Watched only while Mote is out |
| Obsidian | When you ask it to open a note | Opens a note inside the notes folder |
| Apps, websites and folders | When you say "open …" | Only what's on the list you write (Settings → What Mote can open). Never files, scripts or commands |
| Reminders | When you set one | Kept on this computer until shown or cancelled. The text also appears in a system notification |
| Reminders on your other devices (`TRAVEL.md`) | Only with "Share reminders" on, on both (Settings → Your devices) | The text of one that's due and when, only once it's due. Never the list |
| Clipboard | Once, when you say "save my clipboard" | Never watched. Anything a password manager marked as secret is refused |
| Local socket (Linux; `CHANNEL.md`) | While the app runs | Only your user can use it. Mote's own commands only (summon, dismiss, privacy stop…), for key bindings and Waybar |
| Claude Code on this computer | Only with "Tell me when Claude Code is done" on | Hears that a session started, finished, failed or needs you, plus the project folder's name. Never prompts, answers or commands. Can only show a sign. The same local socket, with a token; never the network |
| Your other devices (`TRAVEL.md`) | Only with "Let Mote travel between my devices" on (Settings → Your devices) | Over Tailscale, and only devices you paired with a code. Says where Mote is, and carries messages you give it. What arrives can only move Mote or show text |
| Claude Code updates between your devices | Only with "Share Claude Code updates" on, on both (Settings → Your devices) | What happened, the project folder's name, which device and when. Never prompts, answers or commands |
| How long since you used this computer | Only with "Let it travel on its own" on (Settings → Your devices) | The time since the last key or pointer movement, never which. Your other devices hear only "used recently" or not |
| Time spent with you (`COMPANIONSHIP.md` §E) | While Mote is out | Counts and dates: when you were last together, how many days, on which days you played what, when each habit last ran. Kept on this computer, and on your paired ones only with "Share what Mote remembers" on, on both. Never what you said, typed or had open. Settings shows it and can forget it |
| Microphone and speech | Only with "Answer to its name" on, while Mote is out | On-device; nothing kept |
| Window rectangles | Only with perching on, while Mote is out | Positions only, no titles or app names |
| Cursor position | While Mote is out | For click-through; not kept |
| Network | Only with research or "what's new" turned on | Wikipedia and GitHub releases |

## The vault

The owner's vault for Swarm is a plain folder of Markdown (`~/Vaults/Swarm` on the Mac), laid out as in `KNOWLEDGE.md` plus `Private/`, which Mote never reads. Work and client material doesn't go in it at all.
