# Script mode: reacting to phrases without the name (proposal, 2026-12-16)

**Status: direction set by the director (2026-12-16); slice 1 built, the rest planned.** This comes from the director's direction (2026-12-12): keep "Answer to 'Mote, …'" for now. Later, add a mode where Mote reacts to a few action phrases without being called by name, for scripted demos, streams and recordings. Eventually it should feel casually part of a conversation. Only the cue engine (slice 1) is built. Nothing listens yet.

## Where it's used (director, 2026-12-16)

1. **Primary: an assistant companion,** in the spirit of Siri or Alexa but with a body. You ask out loud; it retrieves from your second brain or looks things up on the web, and shows its work (the brain, the finders, the feelers). This is today's "Answer to 'Mote, …'" and push-to-talk, with the knowledge and research paths. **It doesn't need script mode.** Its next steps are in the voice work (faster, more natural listening), not here.
2. **Secondary: a sidekick in long-form video.** Here script mode matters. A scene is planned beforehand: **places to be and moves to make** (on the Stage: go to a spot, follow, hold, go behind, become an object), plus reactions on cue. Mote then plays its part while the owner hosts. Cues can be spoken lines or simply marks in a timeline.

The director has no fixed plans beyond this, so the questions at the end were answered with the proposed defaults (below), to revisit when the sidekick work starts.

## What it is

- **A cue sheet**, written as data: each cue maps one or more phrases to a local reaction. For example, "let me check my notes" → the brain; "that's so cringe" → the cringe face; "coffee break" → the mug.
- **Who starts it:** the owner, for a bounded session ("Scene: on", like a recording session).
- **How it listens:** the same on-device recognizer as the ears. Every phrase is matched locally against the sheet, then dropped.
- **No name needed,** so Mote can react the way a stage partner would, on cue.

## Rules (from AGENTS.md, CULTURE.md and the bible)

- **Opt-in and bounded:**
  - off by default, started explicitly, and ends at a set time (default 30 min) or with Esc;
  - never restarts by itself after a reload;
  - a clear indicator while on: "● Scene: listening for cues".
- **On-device only:** the same `processLocally` recognizer as the ears; no cloud fallback.
- **Nothing kept:**
  - phrases are matched and dropped, never logged or stored;
  - live captions (if on) show them briefly, as now;
  - only the cue that fired is noted, without the words around it.
- **Local reactions only:** a cue can trigger a display from the library (a face, sign, object or logo) or a small allowlisted set of runtime events (delight, attention). **Never an AI request, a search, a save or a web lookup.** Ordinary conversation must not trigger AI requests.
- **Character-consistent:**
  - cues use approved displays (or, in the Laboratory, proposed ones, labelled);
  - comic reactions stay humor-gated;
  - nothing fires during warnings, errors or privacy stop.
- **Restraint:** each cue has a cooldown (default 8 s) and there is a gap between any two reactions (default 2.5 s), so a word repeated in conversation doesn't spam the stage.

## The cue sheet (format)

```json
{
  "title": "Demo: second brain",
  "minGapMs": 2500,
  "cues": [
    { "id": "notes", "phrases": ["let me check my notes", "what do my notes say"], "action": "display:object-brain" },
    { "id": "cringe", "phrases": ["that's so cringe", "so cringe"], "action": "display:face-cringe", "cooldownMs": 20000 },
    { "id": "coffee", "phrases": ["coffee break"], "action": "display:object-mug", "once": true },
    { "id": "wow", "phrases": ["that's amazing", "nice"], "action": "event:command.delight", "after": "notes" }
  ]
}
```

- **`phrases`:** whole words, anywhere in what was heard; case and punctuation are ignored. Add the ways a recognizer tends to mishear (as the name has `heardAs`).
- **`action`:** `display:<library id>`, `event:<allowlisted event>`, and (slice 2, for the Stage) `move:<place or intent>`, such as `move:hold`, `move:follow`, `move:behind` or `move:left-third`. Anything else is rejected when the sheet is loaded.
- **Firing rules:** `cooldownMs` and `once` limit repeats, and `after` orders a scene (this cue can't fire until another has).
- **Where sheets live:** local files under `scripts/cues/` or picked in the Laboratory, never fetched from the web. They are treated as data, not instructions.

## Slices

1. **Cue engine** ✅ (2026-12-16): `src/perception/cues.ts`. It parses and validates sheets against an allowlist, then matches phrases with cooldowns, a global gap, `once` and `after`. Pure and deterministic, tested on recorded transcripts. No microphone.
2. **Scene mode in the World:**
   - a toggle ("Scene", Stage key, Laboratory) feeding the ears' on-device phrases to the matcher;
   - the indicator, the session limit and Esc;
   - reactions through the gallery's preview path;
   - captions marking which phrase fired a cue.
3. **Rehearsal:** a Laboratory panel to load a sheet, type lines to test it, and replay a recorded timeline of phrases (numbers and text only, no audio).
4. **Casual mode (later):** a small, director-approved set of everyday words Mote may react to on its own ("coffee" → a quick mug), rare and heavily rate-limited, still local only. This is the step toward feeling part of the conversation, and needs its own review.

## Defaults (director: no fixed plans; revisit when the sidekick work starts)

1. **Length:** a scene ends after 30 min, or when stopped (Esc).
2. **Assistant during a scene:** "Mote, …" still works, so the assistant is there too.
3. **Displays:** only approved displays fire in scenes outside the Laboratory.
4. **Where sheets live:** local files (`scripts/cues/`) to start; a Laboratory editor can come with rehearsal (slice 3).
5. **Movement cues** are for the Stage (video). In the Habitat they are ignored.
