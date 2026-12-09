---
id: kb-array-sort-mutates
title: Array sort mutates; toSorted returns a copy
type: learning
status: reviewed
scope: reusable-technical
fixture: true
created: 2026-02-11
updated: 2026-02-11
review_after: 2027-02-11
tags: [engineering, javascript]
aliases: [sort in place, toSorted, immutable sort]
---

# Array sort mutates; toSorted returns a copy

## Summary
In JavaScript, Array.prototype.sort sorts the array in place and returns the same array. When the original must stay untouched, use toSorted (ES2023) or copy first with [...arr].sort(). Without a comparator, sort compares items as strings, so numbers need (a, b) => a - b.
