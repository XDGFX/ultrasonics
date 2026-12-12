# Roadmap

Living plan. Seven phases, each with a hard **exit gate**; a phase isn't done until its gate is
green. Sequential where correctness demands it, parallel where work is independent. Every phase
boundary is a checkpoint for Cal (AGENTS.md). Update the **Status** lines as work lands.

**No live check against a third-party service gates a phase** (Cal, 2026-12-06). A plugin is built,
reviewed and merged on fixtures and fakes. Seeing it work against the real service is a **live
check**: tracked per plugin in [Spec: the home-server install and the live checks](https://github.com/XDGFX/ultrasonics/issues/241),
run when the service allows, and never a reason to hold other work. Spotify's limits held Phase 1's
gate for three weeks, and one plugin must not block the app. The checks that *do* gate a phase run
on Cal's home server, against services with no gatekeeper.

Decisions this plan rests on: ADR-0001 (stack), 0002 (revenue), 0003 (multi-tenancy), 0004 (plugin
SDK), 0005 (auth), 0022 (design the song dict and matcher fresh).

Decisions **not yet made** are tickets on an open wayfinder map (a GitHub issue labelled
`wayfinder:map`). This roadmap assumes they land; it does not make them.

---

## Phase 0 — Foundations
**Status:** done 2026-10-19 — contracts frozen ([Phase 0 contracts](https://github.com/XDGFX/ultrasonics/issues/70) closed, 2026-10-15); scaffold landed (2026-10-15); song dict landed (2026-10-19) · **Owner mix:** mostly agents; Cal approves ADRs + SDK/auth contracts

Build the factory, not the product. Scaffold the Bun monorepo and CI. Freeze the plugin SDK
(ADR-0004) and `AuthProvider` (ADR-0005) as typed contracts *before* any plugin. Settle the
**account model** (ADR-0007) and the **account-scoped database schema** (ADR-0003, ADR-0009) — the
schema is the one thing that cannot be retrofitted later, so it is decided here, not in Phase 1.
Design the song dict as a Zod schema. Establish the docs system (this repo, done) and `AGENTS.md`.

The contract decisions were tickets on the
[Phase 0 contracts](https://github.com/XDGFX/ultrasonics/issues/70) map. How cells and waves are
dispatched is in `build-process.md`.

**Start immediately, in parallel with everything (Cal, not agents):** file the **Spotify
extended-quota** and **Apple Developer** applications (ADR-0002's early track). Approval lead time is
the one dependency engineering speed cannot compress, so it must be ticking in the background from
the outset.

**The scaffold cell must deliver:**
- **Read-only CI with `:check` variants** — `lint:check` / `format:check` / `type-check` run
  read-only so CI *fails* rather than silently repairing (the mutating `bun run check` stays local).
  Trigger on both PRs and direct pushes to `revival`.
- **Import-cycle gate** — a `cycle-check` CI step, a mechanical anti-slop guard on the dep graph.
  **Amended by [ADR-0014](../adr/0014-monorepo-conventions-naming-boundaries-and-gates.md):** it is
  *two* gates (Biome `noImportCycles` inside a package, a workspace dep-graph script across them),
  and the `cycle-check:update` rebaseline hatch this brief originally specified is **retired** —
  Biome has no baseline, so a standing cycle is justified in a per-site suppression comment instead.
- **`.claude/settings.json`** — a scoped permission allowlist (`bun test`/`build`/`check`, `git`,
  read-only `gh`) to cut permission prompts during agent waves, plus the deny entries that make
  GitHub issues read-only to agents. Both listed in `../build-process.md`.
- **Conventions** — settled by ticket [Monorepo conventions](https://github.com/XDGFX/ultrasonics/issues/78) →
  [ADR-0014](../adr/0014-monorepo-conventions-naming-boundaries-and-gates.md): no file-suffix
  taxonomy, Biome over ESLint+Prettier, colocated tests, one package per plugin, shared base tsconfig
  with no project references. The scaffold cell implements these; it does not revisit them.

**The song dict** — designed fresh for v2 as a Zod schema with tests, starting from v1's shape
([ADR-0022](../adr/0022-design-the-song-dict-and-matcher-fresh.md)), specified in
[Spec: the v2 song dict](https://github.com/XDGFX/ultrasonics/issues/95).

**Exit gate:** CI green on an empty pipeline · SDK + `AuthProvider` interfaces frozen · account
model + initial account-scoped schema decided (ADR'd) · trigger model settled · song-dict Zod schema
+ its tests merged · docs skeleton and ADRs in place · **the Phase 0 contracts map is closed**.

## Phase 1 — Vertical slice (prove the whole pipe)
**Status:** built 2026-11-16 — all eight specs on the [Phase 1 specs](https://github.com/XDGFX/ultrasonics/issues/100) map are delivered. The exit gate was re-pointed on 2026-12-06 (below) and is pending its two home-server checks: a real Deezer → Plex sync through the UI, and the matcher's service-tier figure reported from the lookups already cached ([#121](https://github.com/XDGFX/ultrasonics/issues/121)) · **Owner mix:** agents build; Cal reviews the slice end-to-end

The make-or-break phase. Build the **matcher**, designed fresh and measured against a labelled
**match dataset** (ADR-0022),
the applet runner, one input (**Spotify**, BYO + PKCE), one output (**Plex**, via the PlexAPI-style
approach — the most-requested pairing in the issues), and the Vue screens to build and run *one*
applet, in the v2 design rather than v1's. First, write the plugin SDK and `AuthProvider` types
that Phase 0 froze as decisions (ADR-0012, ADR-0013); Phase 0 built none of them. Implement the schema and account model decided in Phase 0 — account-isolation seams from day one
(ADR-0003), self-host still login-free. Build the **scheduler and the inbound webhook route** here:
ADR-0011 makes triggers server capabilities rather than plugins, so this phase owns them outright
(OR semantics, queue-depth-of-one on a same-applet collision) and Phase 2 has no trigger cells to
port. Architecture is map ticket [Scheduler architecture](https://github.com/XDGFX/ultrasonics/issues/85). The v1
**importer** moved to Phase 2: it proves nothing about the pipe, and Phase 2's gate needs every
plugin's mapping anyway.

**Note on this phase's exit gate.** That it targets Spotify → **Plex**, which Cal has no setup to
test personally, was raised and deliberately reaffirmed on 2026-08-04: it is the most-requested
pairing and the work has to happen regardless, so the plan is not rearranged around testability.
Not a live question — do not re-raise it. Since 2026-11-16 there is a Plex test server
([#116](https://github.com/XDGFX/ultrasonics/issues/116)), and the Plex plugin's fixtures are
recorded from it.

**Exit gate:** a real playlist from a streaming service syncs to Plex through the UI (`/verify`) ·
the matcher holds its accepted baseline on the match dataset's CC0 tier
([#132](https://github.com/XDGFX/ultrasonics/issues/132)) · the matcher's service-tier figure is
reported ([#121](https://github.com/XDGFX/ultrasonics/issues/121)) · self-host first run reaches a
working applet without a login prompt.

**The gate no longer names Spotify** (Cal, 2026-12-06). The sync is a Deezer public playlist to the
Plex on Cal's home server, which needs no service auth. The service-tier figure is reported from
what the collector cached before Spotify's daily cap stopped it: Deezer complete, Spotify about
1,400 of 1,790 lookups. The Spotify half of [#126](https://github.com/XDGFX/ultrasonics/issues/126)
(connect, a real Spotify → Plex sync, a revoked grant) is now a live check.

**Note on the matcher's gate.** The staged-rules matcher missed #117's targets (recall ≥ 95%,
precision ≥ 99%, rejection ≥ 95% per trap), and Cal accepted its figures as a baseline on
2026-11-03. On 2026-11-16 Cal dropped those targets for best effort:
[Spec: the matcher, rebuilt on record-linkage practice](https://github.com/XDGFX/ultrasonics/issues/132)
rebuilt the matcher, and the held-out figures it reached are now the accepted baseline. They are
held in `packages/matcher/src/floor.ts` as a floor that CI won't let a change regress.

## Phase 2 — Plugin parity (fan out)
**Status:** opened by Cal on 2026-11-16, alongside Phase 1's last check. Specs grilled and filed
on 2026-11-16 on the [Phase 2 specs](https://github.com/XDGFX/ultrasonics/issues/176) map, each with its tickets · **Exit gate green** on 2026-12-06 (see the exit gate below) ·
**Owner mix:** heavily parallel — one worktree + agent per plugin

**Overlap with Phase 1.** Phases normally open only once the previous gate is green. Cal waived
that order for this one overlap: Phase 1 is built and its remaining checks wait only on Spotify's
rate limit, so Phase 2's specs are drafted meanwhile. The waiver covers this overlap only, not
later phase boundaries.

Port the rest against the proven SDK: the Spotify output, the Plex input, deezer (the
public-playlist input only), lastfm, local-music-database, local-playlists, playlist-merger,
custom-file, log-tracks. Each plugin is an independent unit gated by the SDK **conformance test**.
See `docs/reference/legacy-architecture.md` for per-plugin behaviour and the parity matrix.

**Name filters.** Every plugin that filters playlists by name uses one style: simple wildcards
(`*` and `?`), case-insensitive, matched against the whole name, through one helper in the plugin
SDK. There is no regex anywhere in v2. The importer converts v1 patterns that are plain text or
equivalent to a simple wildcard, and reports the rest as needing a manual edit (Cal, 2026-11-16).

**Filesystem plugins** (local-playlists, local-music-database, custom-file) get no folder
restrictions in this phase. The container's mounts are the boundary, plus each plugin's own guards.

**Not ported as plugins:** `webhook` and `time-trigger`. ADR-0011 makes triggers **server
capabilities, not plugins** — the schedule and the inbound webhook route are Phase 1 server work
(below), so there is nothing left to port here. Two fewer cells in this phase.

**Not ported:** `system-command` is **dropped** (ADR-0041) — on self-host with the default
`bootstrapped` source there is no login, so a command field would be remote code execution for
anyone who reaches the port, and the tools people call live on the host or in other containers, not
in the image. The webhook output and the folder export replace it. `spotify-mixer`, the Deezer
output and Deezer's private-playlist input are **dropped** too, for the reasons under Dropped below. `rickroll` and `skeleton` are v1 samples, not
features. Subsonic is net-new, so it
sits in Phase 3 with the other new services rather than under a parity gate.

**First in this phase: the v1 importer** (ADR-0017), moved here from Phase 1. It reads a v1
`ultrasonics.db`; each plugin port then adds its own mapping, Spotify's and Plex's included.

**Also in this phase: adopt `WorkerExecutor`.** ADR-0010 freezes the plugin boundary as
Worker-shaped but ships Phase 1 running plugins in-process, on the grounds that first-party reviewed
plugins do not need isolation and Bun's `Worker` termination is still experimental. Fanning out to
ten ported plugins is where that stops being true. The swap is a runner change, not an SDK change.
Its pre-flight checks passed on Bun 1.4.2 (`../research/worker-executor-preflight.md`), and ADR-0031
adopts it with that research's mitigations, reusing a worker only within one account. It is specced
in [Spec: adopt WorkerExecutor](https://github.com/XDGFX/ultrasonics/issues/210). The plugin ports
don't wait for it.

**Exit gate:** feature parity with v1 *minus the dropped plugins above* · every plugin passes
conformance + a smoke test · every plugin's v1 import mapping tested against a v1 fixture (ADR-0017
§5) · parity matrix in docs marked complete.

**The smoke test** is one real run of each plugin on the home-server install
([#241](https://github.com/XDGFX/ultrasonics/issues/241)). A plugin whose service is unavailable
that day is recorded as *not yet live-checked* and does not hold the gate (Cal, 2026-12-06). Every
plugin is built: the Spotify output, the last, landed on 2026-12-06
([#183](https://github.com/XDGFX/ultrasonics/issues/183)).

**The gate is green** (2026-12-06). [The home-server run](https://github.com/XDGFX/ultrasonics/issues/244)
ran every plugin it could that day, and each did what its spec says (`../reference/live-checks.md`);
the parity matrix is marked complete. The Last.fm input and modifier and the Spotify input and
output are `not yet`, for want of credentials only Cal can supply, and do not hold the gate.

## Phase 3 — Beyond v1 (requested services + AI seams)
**Status:** opened by Cal on 2026-12-06, alongside Phases 2 and 4. All seven specs on the
[Phase 3 specs](https://github.com/XDGFX/ultrasonics/issues/239) map built by 2026-12-07: Subsonic,
YouTube (input and output), Tidal, the Apple Music shared-playlist input, the Last.fm similar-songs
modifier and the automatic retry. Every new service's live check is still `not yet`, except
Subsonic and Apple Music (`docs/reference/live-checks.md`). The gate needs a release to "ship" a
service, so it closes with 2.0 or a 2.x · **Owner mix:** agents build;
Cal prioritises from the issue backlog

Ship what people keep asking for and v1 never delivered. What each service allows was researched on
2026-12-06 (`../research/subsonic-api.md`, `youtube-api.md`, `tidal-api.md`, `apple-music-api.md`),
and Cal set the scope from it:

- **Subsonic**, input and output, first. It talks to the user's own server, so there is no
  gatekeeper, quota or developer agreement. Tested against Navidrome on the home server.
- **YouTube** (#43), on the official Data API only, with the user's own Google Cloud project. The
  input comes first. The output is its own spec: the API allows about 100 searches and 200 inserts
  a day, so a write has to resume across days. The cookie-based unofficial route breaches YouTube's
  terms and is not built.
- **Tidal** (#44), input and output, **self-host only**, with the user's own client ID. Tidal's
  developer guidelines prohibit moving data to another service without approval, so the setup
  wizard shows those terms, the hosted catalogue excludes the plugin, and Cal asks Tidal for
  approval in parallel.
- **Apple Music** (#55), as a **shared-playlist input only**: paste a link, no account and no key.
  Reading a user's library or writing a playlist needs a paid Apple Developer Program membership
  for every self-hoster, and the only free writer puts the user's Apple Account at risk. Both are
  left out until someone who already pays asks.
- **The Last.fm similar-songs modifier**, on `track.getSimilar`, standing in for the dropped
  `spotify-mixer` (see Dropped).
- **Automatic retry after a failed run** (#12), which the Phase 1 map promised for Phase 2 and
  nothing specced.

**No AI seam.** This phase once reserved `matcher.strategy = "fuzzy" | "llm"`. The matcher spec
removed that seam ([#104](https://github.com/XDGFX/ultrasonics/issues/104), decision 6): there is
one matcher. A natural-language playlist plugin would be an ordinary input and needs no seam, so
nothing is reserved for it either.

Backlog triage happened before this phase ([Triage the v1 issue backlog](https://github.com/XDGFX/ultrasonics/issues/79)),
so that Phases 1–2 had the evidence of what users actually hit.

**Exit gate:** ≥1 net-new service shipped · Phase 3 backlog issues linked to the work that closes
them. 2.0 does not wait for this phase: a service that lands after the release ships in a 2.x.

## Phase 4 — Release & announce
**Status:** opened by Cal on 2026-12-06, alongside Phases 2 and 3. Specs on the
[Phase 4 specs](https://github.com/XDGFX/ultrasonics/issues/240) map · **Owner mix:** agents draft;
Cal presses publish. The first beta, `2.0.0-beta.1`, is on the registry (2026-12-07). The docs site is
live at https://xdgfx.github.io/ultrasonics/ (2026-12-07). The migration guide was tested against a
real v1 install on 2026-12-08 ([#286](https://github.com/XDGFX/ultrasonics/issues/286)), going back
on a local build of v1's last release, since `:1` isn't published yet. The install and upgrade steps
that changed when self-host started on defaults (ADR-0043) were followed again on `2.0.0-beta.3` on
2026-12-09 ([#363](https://github.com/XDGFX/ultrasonics/issues/363)). v1's last release waits until
Cal has tried v2.

Multi-arch Docker image, a real docs site (v1's README admits documentation was "incomplete"), a
v1→v2 migration guide (centred on the automatic v1 importer, ADR-0017, and the services it asks the
user to reconnect), and a 2.0 announcement to re-engage the 275 stargazers and open issues.

- **The image** keeps v1's name, `ghcr.io/xdgfx/ultrasonics`, built for amd64 and arm64. Betas are
  published as `beta`; `latest` moves to v2 at 2.0.0 and v1 stays at `:1` (ADR-0033).
- **The docs site** is VitePress on GitHub Pages, in this repo: `packages/docs-site`, built and
  link-checked on every pull request since 2026-12-06, and deployed from `revival` since 2026-12-07
  ([#283](https://github.com/XDGFX/ultrasonics/issues/283)).
- **An update checker** (#14), opt-out, tells a self-hoster when a newer release exists.
- **v1 is kept** on a `v1` branch with a last release that announces the change. Merging `revival`
  into `master` is Cal's step, not an agent's.
- **Each plugin is labelled** live-checked or experimental in the docs at release, from the live
  checks in [#241](https://github.com/XDGFX/ultrasonics/issues/241).

**Exit gate:** Docker image published · docs site live · migration guide tested against a real v1
install · release notes out.

## Phase 5 — Curation (local music worth putting on)
**Status:** not started; opens after the 2.0 release (Cal, 2026-12-12) · **Owner mix:** agents
build; Cal signs off the SDK contract and the schema

Make a self-hoster's own library something they reach for instead of a streaming service's
algorithmic playlists. Two problems: a library that went stale once discovery moved to streaming,
and nothing curated waiting when the player opens. The core learns from **signals** (plays, skips,
ratings, loves) and a **music graph** fed by **contributors**, and the **curator** writes **mixes**
to Plex (and Spotify). Wanted songs reach the library through an **acquisition backend** the user
runs; songs fetched for a mix are **on loan** until kept (ADR-0048, ADR-0049, ADR-0050).

Specs, in order (A first; then D and B in parallel; then C; then E):

- **A. Recordings and signals.** Canonical recording identity; the signal store; the contributor role
  and its host method; a full Last.fm scrobble import; a one-off Spotify streaming-history import;
  the Plex webhook for live plays, skips and ratings.
- **B. The music graph.** Edges from co-listening, Last.fm similar songs and Plex sonic analysis; a
  basic cluster view, which is also how the curator is judged.
- **C. The curator and the Mixes input.** Weekly mixes and a daylist-style playlist through the day,
  named by an LLM when a provider is set; outcomes recorded from the start.
- **D. Wanted and slskd.** Wanted songs with their state and reason; the slskd backend and how it
  ranks results; placing files, the media server scan and landing; Spotify Liked Songs into the
  library.
- **E. On loan.** Openness above zero; the keep-or-toss playlist; expiry and the expired cache;
  thumbs-down and skips as signals.

**Exit gate:** on Cal's home server, a weekly mix and the daylist-style playlist appear in Plexamp
from real listening history, a Spotify Liked Song lands in the library through slskd with no
manual step, and a song on loan is kept by rating it and expires when no mix holds it.

---

## Phase 6 — Hosted tier (revenue)
**Status:** not started · **Owner mix:** agents build; Cal owns the business surface
**Early parallel track — start immediately, not when this phase opens:** file the Spotify
extended-quota and Apple Developer applications (ADR-0002). Approval lead time is measured in weeks
to months and is the one dependency no amount of engineering speed can compress, so it runs from
day one, in parallel with Phase 0. Tracked as Wave 0.0 on the board.

Turn the account-isolation foundation into the hosted SaaS (ADR-0002): the `Proxy` `AuthProvider` with
ultrasonics-owned app credentials, accounts/billing (Stripe, subscription + freemium), deploy
infra, per-service **kill-switch** flags, and the marketing site. Launches **cloud-services-only**;
the **home agent** (A2 — CLI runner with remote dispatch) is a later addon.

**Requirement:** the hosted plugin catalogue excludes the filesystem plugins (local-playlists,
local-music-database, custom-file, folder-export, itunes-library). They run with no folder
restrictions beyond the container's mounts, which is safe for one self-hoster and not for accounts
sharing a host (Cal, 2026-11-16).
It also excludes `tidal`: Tidal's Developer Guidelines prohibit transferring data to another
service without Tidal's written approval, and its Developer Terms allow non-commercial use only, so
Tidal runs only on a self-hoster's own app until Tidal approves in writing (ADR-0039; Cal,
2026-12-06). Which services the hosted tier can offer at all is
[#135](https://github.com/XDGFX/ultrasonics/issues/135).

**Exit gate:** hosted signup → connect Spotify → sync works end-to-end · Stripe subscription +
freemium gate live · kill-switch verified · commercial-API approvals in hand for launch services.

---

## Deferred / not yet decided

Open decisions are wayfinder tickets, not entries here. This list is what sits beyond the Phase 0
map's destination, deliberately out of scope until a later phase makes it live.

- Exact freemium tier limits (Phase 6 launch detail).
- Hosting/infra choice for the hosted tier.
- A2 home-agent dispatch protocol (NAT traversal, auth).
- Third-party plugin distribution/install story under explicit registration (ADR-0004) — revisit
  when a third-party plugin actually exists.
- Product AI (an LLM matcher, natural-language playlists) — nothing is reserved for it (Phase 3).
- Apple Music library reading and playlist writing, on a paid developer key (Phase 3).
- Public-facing `README.md` rewrite — kept as-is until v2 is real to avoid misleading users.

## Dropped

- **`system-command` plugin** — not ported (ADR-0041). On self-host with the default
  `bootstrapped` source there is no login, so a command field would be remote code execution for
  anyone who reaches the port, and the tools people call live on the host or in other containers,
  not in the image. The webhook output, with a listener the user runs on their host, and the folder
  export replace it. Reversing this needs a superseding ADR.
- **`spotify-mixer` plugin** — dropped from Phase 2 parity (Cal, 2026-11-16). It was built on
  Spotify's recommendations endpoint, which Spotify closed to apps created after 27 November 2024,
  so no app a self-hoster registers now can call it. The v1 importer reports mixer applets with this
  reason. A Last.fm `track.getSimilar` modifier is a Phase 3 idea in its place.
- **The Deezer output and Deezer's private-playlist input** — dropped until Deezer reopens app
  registration (Cal, 2026-11-16). Both need a user token, and Deezer accepts no new apps, so no
  self-hoster can get one. Phase 2 ships the public-playlist input, which needs no service auth.
  The v1 importer skips and reports every v1 Deezer applet.
