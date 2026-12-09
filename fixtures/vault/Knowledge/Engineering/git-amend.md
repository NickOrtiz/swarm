---
id: kb-git-amend-shared
title: Amending pushed commits rewrites shared history
type: learning
status: provisional
scope: reusable-technical
fixture: true
created: 2026-09-30
updated: 2026-09-30
tags: [engineering, git]
aliases: [git commit amend, amend after push]
---

# Amending pushed commits rewrites shared history

## Summary
git commit --amend replaces the last commit with a new one. If the old commit was already pushed to a shared branch, pushing the amend needs a force push and can disrupt collaborators; prefer a new follow-up commit on shared branches.
