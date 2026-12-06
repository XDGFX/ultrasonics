# ADR-0034 — The matcher exports the core title

**Status:** Accepted (Cal, 2026-12-07)
**Date:** 2026-12-06
**Refines:** ADR-0029 and ADR-0032 (which limited the matcher's exports to `match`, `bestMatch`, `MatchIndex` and `lengthVetoMs`)
**Ticket:** [Local music database: a file whose title tag carries a decoration is never offered to the matcher](https://github.com/XDGFX/ultrasonics/issues/248)

## Context

The local music database keeps its files in SQLite and selects candidates by a stored title key,
because its spec ([#179](https://github.com/XDGFX/ultrasonics/issues/179), decision 1) chose SQL
queries over loading the whole library each run. Its key was its own normalisation of the whole
title, so a file tagged `Heroes - 2017 Remaster` was never offered for the song `Heroes`, a pair
`match` accepts. Which parts of a title are decoration is the matcher's rule. A plugin that copied
it would go stale when the rule changes, as ADR-0032 found for the length veto.

## Decision

**`@ultrasonics/matcher` exports `coreTitle(title)`**: the title as `match` compares it, folded and
without the decorations and credits of one release. Two titles with the same core agree fully on
title. A plugin whose candidates live in a store keys them by it, beside any key its spec gives
it, and still hands every candidate to `bestMatch`.

It is a key for exact lookup, not blocking that can't lose a match: a misspelt title has another
core. `MatchIndex` stays the answer for songs held in memory.

## Considered options

- **The plugin copies the title rules.** Rejected: the copy goes stale at the next change to them.
- **Loading the library into a `MatchIndex` each run.** Rejected for this plugin by its spec, which
  chose SQL candidate queries so that a run doesn't load the whole index.
- **Exporting `parseTitle`.** Rejected: its decorations are how the matcher reads versions, which
  no caller needs.
