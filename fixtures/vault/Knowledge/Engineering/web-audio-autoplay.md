---
id: kb-web-audio-autoplay
title: Web Audio starts suspended until a user gesture
type: learning
status: reviewed
scope: reusable-technical
fixture: true
created: 2026-06-14
updated: 2026-11-02
review_after: 2027-06-14
tags: [engineering, audio, browser]
aliases: [audiocontext suspended, autoplay policy, no sound in browser]
---

# Web Audio starts suspended until a user gesture

## Summary
Browsers' autoplay policies usually create an AudioContext in the "suspended" state when no user gesture has happened yet. Create or resume it inside a click or key handler (await ctx.resume()) and check ctx.state before assuming audio is running.

## Limitations
Exact rules vary by browser and by site engagement settings.
