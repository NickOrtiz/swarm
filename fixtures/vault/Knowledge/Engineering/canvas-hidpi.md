---
id: kb-canvas-hidpi
title: Sharp canvas drawing on high-density (retina) screens
type: learning
status: reviewed
scope: reusable-technical
fixture: true
created: 2026-03-02
updated: 2026-11-20
review_after: 2027-11-20
tags: [engineering, canvas, javascript]
aliases: [blurry canvas, retina canvas, hidpi canvas, devicePixelRatio]
sources:
  - type: local-experiment
    title: Swarm render-canvas (this repository)
---

# Sharp canvas drawing on high-density screens

## Summary
A canvas looks blurry on retina screens when its backing store matches its CSS size. Set canvas.width and canvas.height to the CSS size times window.devicePixelRatio, keep the CSS size unchanged, and scale the 2D context by the same ratio so drawing code can keep using CSS pixels.

## Evidence and example
`canvas.width = cssW * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);`

## Limitations
Larger backing stores cost memory and fill rate; consider capping the ratio at 2.

## Related notes
[[kb-canvas-hidpi-old]]
