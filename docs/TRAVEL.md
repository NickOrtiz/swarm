# Mote across devices (approved 2026-12-22)

**Status: the director approved this plan and its recommendations (2026-12-22).** Sound (T4) is deferred. T1 is built (see `IMPLEMENTATION.md`); how the rituals look still needs the director's review. It details M10.2 and builds on "Continuity" in `COMPANIONSHIP.md` (approved 2026-12-16).

> One Mote. It knows the places it can be, and it's in one of them at a time.

Director's direction (2026-12-22): one Mote per device is a rule; the entity knows it runs on several machines and shows itself on one at a time, so it appears to move between them wirelessly.

## Rules

1. **Never two Motes on one device.** Always true.
2. **Connected devices show one Mote between them.** The others are empty, but still working.
3. **A device that's cut off still works.** Summon Mote there and it comes out, even if it's also out elsewhere. When the devices reconnect, it stays where you used it last and leaves the other.
4. **Only the body travels.** Reminders, notes and the Claude Code hook keep running on their own device. What the hook hears, and a reminder that's due, can be told on another one (below).

**What changes from the approved plan:** the Mac was the only home, holding all the state. Now every device can stand alone, and "never two Motes" holds among connected devices.

## When it moves

| Moment | What happens |
|---|---|
| You summon it on another device | It leaves where it was and arrives here |
| "Go to the laptop" | It goes, if the laptop can take it; otherwise it shakes its head and stays |
| "Tell the laptop: back up the photos" | It carries the message there and shows it. It stays there until called back |
| It feels like it (separate setting, off by default) | Now and then it moves to another device you've used recently (below) |

It never arrives on a device that is locked, asleep, in quiet mode, in focus or privacy-stopped, or where you dismissed it. A message for such a device waits on the sender, visibly, until it can be delivered or you cancel it. It never leaves by its own choice while you're using it.

**On its own.** Turned on per device, and both ends need it on: with it off, Mote neither leaves nor turns up there by itself. The timings are first guesses, to tune by living with it:

- You've stepped away from the device it's on (no keyboard or pointer for 2 minutes; a locked screen is fine), and used the other one in the last 10.
- It has been where it is, undisturbed, for 10 minutes. Then it goes within a few minutes, at no set moment.
- It stays put with a message you haven't read, a timer running, or in quiet mode or focus.
- If the trip comes to nothing, nothing is said.

## Claude Code updates (director, 2026-12-22)

**One place to hear from Claude Code, whichever computer it runs on.** A separate setting in the Settings window, off by default, needed on both devices. Each device still needs its own "Tell me when Claude Code is done".

- **Told once, where Mote is.** The news goes to the device that has Mote, without Mote making a trip. That device confirms it; until then the sender keeps it and tries again.
- **It says which machine.** The text always does: "Claude Code is done in SWARM on the Linux laptop." When it happened on another device, Mote holds up a second sign after the first: `DONE!`, then `LINUX LAPTOP`. Two signs rather than a scrolling marquee: a glance is enough, it reads at Mote's size, and reduced motion needs no other version.
- **What needs you can bring Mote to you.** With "Let it travel on its own" on, and you away from the device Mote is on, a request for you sends Mote to the one you're using, without the usual wait. It still never leaves in quiet mode or focus, or visits a device that can't take it. "Done" and "stopped with a problem" wait to go along on its next trip, or for you to come back.
- **Nowhere to tell it** (Mote put away, or the device that has it out of touch or not sharing): it's kept where it happened, as before, for up to an hour (15 minutes for a request).
- **What crosses:** started, finished, failed or needs you; a session number; the project folder's name; which device; how long ago. Never prompts, answers or commands. It can only be shown: you can't answer Claude Code from the other device.

## Reminders (director, 2026-12-22)

**A reminder finds you, whichever computer you set it on.** Another setting in the Settings window ("Share reminders"), off by default, needed on both devices.

- **Kept where you set it** until it's due. Then it's shown where Mote is, and leaves the list only once that device confirms it.
- **You're using the computer you set it on:** Mote comes back there to show it, as before. (Known only with "Let it travel on its own" on.)
- **You've left the computer Mote is on:** with "Let it travel on its own" on, Mote goes to the one you're using and shows it there. This works from behind a locked screen too.
- **A dark screen counts as a locked one:** nobody would see it there.
- **When in doubt, at home.** No confirmation within 10 seconds, and it's shown on its own computer. It may be told twice, but it isn't lost.
- **Mote put away everywhere:** it comes out on the computer the reminder was set on. If that one is locked, the reminder waits, as before.
- **What crosses:** the text, when it was due, and a number. Only once it's due, never the list. It says "(set on the Mac)". Snoozing sets it again on the computer you're at.
- The system notification still appears on its own computer.
- A computer that's asleep or switched off can't tell anyone: its reminder comes late, when it wakes.

## What it remembers (director, 2026-12-22)

**One Mote, so it knows you equally well on each computer.** Another setting ("Share what Mote remembers"), off by default, needed on both devices. It covers the counts and dates in `COMPANIONSHIP.md` §E, nothing else.

- **Joined, not copied:** a day counts once even if you were with it on both; what you did on each is added up. Two devices that were apart end up the same whichever speaks first.
- **Forgetting reaches both.** A device that was off forgets when they next meet, unless sharing was turned off in between.
- Sent when something changed, at most every 5 seconds, and only while the devices are in touch.

## How it looks (approved to build; the look needs review)

- **Leaving:** it gathers, then streams up and off the top of the screen in a ribbon of dots. Always the top, never a side: Mote doesn't know where the other device sits, and leaving left for a laptop on the right breaks the illusion. (Director, 2026-12-22.)
- **Arriving:** the ribbon comes down from the top of the other screen, gathers, and shakes itself out.
- **Carrying:** a message is a small folded note held in its own dots, unfolded on arrival. The text is also shown as ordinary readable text.
- **Reduced motion:** fade out, fade in.

It leaves only once the other device has agreed, and reappears if the arrival isn't confirmed.

## Wording in `MOTE.md`

> Mote is one creature that can be on any of the owner's devices. Connected devices show one Mote between them, and no device ever shows two. It may carry a message the owner gives it. It doesn't read, change or act on what it carries.

## What travels

- **Travels:** Claude Code updates and due reminders, if shared (above); which device has Mote, whether each device can receive it, and messages you send. With travelling on its own on, also whether you used that device in the last 10 minutes: yes or no, never when or what for. With "Share what Mote remembers" on, the counts and dates above.
- **Never travels:** notes, the clipboard, audio, camera frames, window information.
- **A message can only be shown.** It never opens, runs or saves anything (`COMPANIONSHIP.md` item 43). Plain text, 500 characters at most.

## Connection

**Tailscale**, a private encrypted network between your own devices. No Swarm server and no account beyond Tailscale's.

- Checked 2026-12-22: the Personal plan is free for non-commercial use, with unlimited user devices ([pricing](https://tailscale.com/pricing)).
- **The app listens on this computer's Tailscale address itself** (port 46683), never on Wi-Fi or the internet. (Director, 2026-12-22; it replaces going through Tailscale Serve, which needs a setting on each machine that can outlive the app.) It takes one line per connection, with size and time limits, and nothing reads a message before its signature is checked.
- **Pairing as well:** devices are paired once with a code, and every message is signed and used only once. Being on the network isn't enough, and the same signature works over sound. One device shows a 25-letter code (good for 10 minutes, once): 20 random letters, and 5 that say where it is, so there's no address to type. The owner types it on the other. Each pair of devices has its own key, so one can be forgotten without touching the rest. Keys stay in the app's own file, readable by the owner only, and never reach the page.
- **Separate from `CHANNEL.md`:** the local socket stays local and its commands can't be reached from another device.
- Off by default. While on, it's listed in "What Mote can access…", and privacy stop closes it on that device.
- The connection sits behind a small interface, so sound can be a second way to carry the same message.

## Steps

| | Delivers | Done when |
|---|---|---|
| **T1 Travel, simulated** | The rules above, with two fake devices in tests, plus leaving and arriving in the Laboratory | Tests cover lost connections, both devices summoned at once, reconnecting and a failed arrival; the director approves the look |
| **T2 Mac ↔ Linux** | Pairing, summon to move, "go to", "tell", travel on its own (off by default) | Both real machines: one Mote while connected, each works alone when not, messages wait for a sleeping laptop, unpaired senders refused |
| **T3 Android** | A web page for the phone, opened over Tailscale | Mote visits the phone and carries messages both ways while the page is open. Alerts with it closed would need a real Android app, decided then |
| **T4 By sound** (deferred by the director, 2026-12-22) | Messages chirped in Mote's voice | A short message crosses a desk with every network off |

**T4 limits:** same room only and slow. [ggwave](https://github.com/ggerganov/ggwave), a library for this, manages 8–16 bytes a second. Anyone in earshot could record a message. The listening device needs its microphone turned on for it. Normal babble carries no message; this is a separate chirped code. It's also the one time two Motes may be out together, since rule 3 applies with the networks off.

## Decisions (director, 2026-12-22: all as recommended)

1. **When devices lose touch, each may show a Mote.** Otherwise a lost connection could leave you with none.
2. **Travel on its own is a setting, off by default.**
3. **After delivering a message, Mote stays until called.** One trip per message, and it's likely where you're heading.
4. **The rituals and the `MOTE.md` wording are approved.**

## Not verified

How Tailscale behaves on the phone, and on the two computers with the internet down but Wi-Fi up (with it up, the Mac and the Arch laptop work together: director's check, 2026-12-22); delivery after sleep; the sound code through real speakers and microphones.
