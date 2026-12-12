# ADR-0048 — Recordings, signals and the music graph are core, and plugins contribute to them

**Status:** Accepted (Cal, 2026-12-12)
**Date:** 2026-12-12
**Builds on:** ADR-0003 (every row carries an account), ADR-0009 and ADR-0028 (the core owns the
schema), ADR-0012 (the SDK surface keyed by component), ADR-0023 (ID spaces)

## Context

ultrasonics moves playlists but knows nothing about listening. To curate (mixes a self-hoster wants
to put on instead of opening Spotify) it needs a lasting record of what was played, loved and
skipped, and of how recordings relate. That knowledge comes from many services (Last.fm, Plex,
Spotify, more later) and must be readable by the core regardless of which ones a user has. The
better curation gets as sources are added, the more sources are worth adding.

Today a plugin's only lasting state is its `configDir` (ADR-0010 #8, ADR-0031), and the host side of
the worker boundary offers only `credentials()` and `log()`.

## Decision

1. **A recording is one canonical identity across services.** Songs from every source resolve to a
   recording: by ISRC or MusicBrainz ID when present, otherwise by the matcher, with every service's
   ID spaces attached to it. Signals and graph edges are keyed by recording, never by a service's ID.
2. **Signals are one core store of typed, timestamped events about a recording**, each with its
   source: played, skipped, rated, loved, kept, expired. New kinds extend an enum, not the schema.
   Loved is a state, not a count: a recording loved on any service is loved, and loving it again
   elsewhere adds nothing.
3. **The music graph is a core store** of recordings, artists, albums and tags joined by typed,
   weighted edges, each from a source: co-listened, sonically close, similar, shares a tag, same
   artist, or proposed by an LLM. Recordings the user does not own are in it.
4. **A plugin can be a contributor**, declared per component as inputs and outputs are (ADR-0012).
   A contributor writes signals and edges through a new host method across the worker boundary. It
   cannot read the graph: reading belongs to the curator.
5. **Contributors run as background jobs per connected account**, not as applets. Keeping library
   knowledge current is not a pipeline the user builds.
6. **The curator is core** (`packages/curator`). It reads signals and the graph, and applets reach it
   through a built-in Mixes input. It is not a plugin.
7. **Storage stays split in two.** A plugin's private state stays in its `configDir`, as the Last.fm
   similar-songs cache already does; no plugin defines tables or migrations. Every store more than
   one component reads is core-owned, account-scoped and migrated by the core.

## Rejected

- **One node per service linked by same-as edges.** Walks would spend steps hopping between copies of
  one song, and every consumer would have to resolve identity itself.
- **Separate stores per signal kind** (a listen store, a rating store, ...). Each new kind would be a
  migration and a new host method.
- **History as an input that outputs recent plays as a playlist**, as the Last.fm input does. It loses
  timestamps and repeat plays, so "played a lot, then stopped" cannot be computed.
- **Plugin-defined tables.** Every plugin would own a schema, the hosted tier would need a tenancy
  audit per plugin, and removing a plugin would orphan its tables.
- **A key-value API for private plugin state now.** `configDir` already works per account. The
  trigger to revisit is a hosted tier running more than one server instance, where a folder on one
  machine's disk no longer reaches every run.
- **The curator as a plugin.** Its behaviour is the product and it reads across every contributor; a
  swappable curator would freeze an unstable contract.

## Consequences

- The SDK contract gains a contributor role and a host method; the schema gains recordings,
  signals and the graph. Both are checkpoints.
- Outcomes are recorded from the start: which recording a mix offered and when, so the effect of
  each edge type on what was then played can be shown, and edge weights learned later without a
  migration.
