# ADR-0049 — AI is an opt-in provider setting, and curation works without it

**Status:** Accepted (Cal, 2026-12-12)
**Date:** 2026-12-12
**Supersedes:** ADR-0002's paragraph on product AI (the rest of ADR-0002 stands)
**Builds on:** ADR-0048 (the curator and the music graph)

## Context

ADR-0002 kept product AI out of the initial product, deferred and opt-in. Curation (ADR-0048) is
where it now earns its place: naming and describing a mix from the graph paths behind its picks,
and proposing edges between recordings. Both are small jobs, a handful of calls per run.

## Decision

1. **AI is a provider setting, off by default.** A provider is either an Anthropic API key or any
   OpenAI-compatible endpoint (base URL, key, model), which covers OpenRouter and local models.
2. **Curation never requires it.** Without a provider, mixes are still made and get plain names.
3. **The LLM is a namer and a contributor, not the curator.** It writes names and descriptions and
   may contribute edges like any source. Choosing what goes in a mix stays with the curator, which
   is repeatable and testable.

## Rejected

- **Signing in with a Claude subscription, or running `claude -p`.** Anthropic does not allow third
  parties to offer claude.ai login or to route requests through subscription credentials, and a
  server in Docker has no `claude` install anyway. An API key works everywhere.
- **The LLM choosing the tracks.** It cannot be tested under `bun:test`, it costs money on every run,
  and it would put a black box at the centre of the product.
- **Anthropic only.** Labelling clusters is small enough for a local model, so self-hosters without
  a cloud key stay first-class.
