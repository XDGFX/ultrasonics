# Glossary

Domain glossary for ultrasonics. No implementation details — terms only. When a term maps to a
decision, it links the ADR that owns it.

## Core Domain

**ultrasonics** — A tool for syncing music playlists between services. A user chains plugins
into an **Applet** that pulls playlists from one place, optionally transforms them, and pushes
them somewhere else. Self-hostable and free; a hosted paid tier is planned (ADR-0002).

**Song dict** — The universal interchange format passed between every plugin:
`{ version, playlists: [Playlist] }`, each **Playlist** `{ name, description?, id, songs: [Song] }`.
This shape is the project's core asset and is deliberately service-agnostic. Its Zod schema lives
in `packages/plugin-sdk` (ADR-0023). Changing it is an ADR-level decision.
_Avoid_: "track list", "payload" — it is always the *song dict*.

**Song** — One entry in a playlist: `{ title, artists: [string], album?, date?, isrc?, durationMs?,
explicit?, location?, id }`. `title` is non-empty; `artists` may be empty. `date` is a partial ISO
date, `location` a `file://` URI. Blank optional fields count as absent (ADR-0023). A `location` is
the path as the plugin that set it can open it: for the local plugins, ultrasonics' own view of the
file, not the path a player's playlist names (spec #178, decision 4).

**ID space** — A key in a song's or playlist's `id` map: what the ID is unique within, such as
`spotify`, `musicbrainz` or `plex:<server id>`. Not a plugin name (ADR-0023).

**ISRC** — International Standard Recording Code. A globally unique per-recording identifier.
When present on both sides it is the most reliable cross-service match short of an exact ID.

**Playlist** — A named, ordered collection of songs, optionally carrying per-service IDs so the
same playlist can be recognised across services.

**Applet** — A saved sync pipeline: one or more **Inputs**, zero or more **Modifiers**, and one or
more **Outputs**, plus its **Trigger** configuration. Modelled on IFTTT. The mental model users
already understand; keep it — the UI still reads "when this, do that" even though a trigger is
server-side configuration rather than a component in the pipeline (ADR-0011). Runs on a trigger or on
manual run.

## Plugins

**Plugin** — A self-contained integration with a service or a transformation step. Declares what
it is via a **Handshake**, does its work in `run()`, optionally validates credentials in
`test()`, and describes its per-applet settings via `builder()`. In v2 a plugin is a typed
module registered explicitly (ADR-0004), not discovered by dynamic import.

**Handshake** — A plugin's self-description: name, description, **Mode**(s), version, declared
**auth** need, and its settings schemas. In v2 a settings schema is a Zod object that drives
validation, the TypeScript type, and the auto-generated settings form at once. The **Component**
types are *not* declared — they are derived from the keys of `run` (ADR-0012), so the list exists
in one place rather than three.

**Component** — A role a plugin fills: one of an applet's three slots, **Input**, **Modifier** or
**Output**, or the **Contributor** role, which runs outside applets (ADR-0048). A single plugin may support several (e.g. Spotify is both input and output), and in
v2 it does so by supplying one `run` handler and one `instanceSettings` schema per component
(ADR-0012), not by branching on a component argument as v1 did.
**Trigger is not a component** (ADR-0011); earlier docs list four.

**Input** — A component that fetches playlists/songs from a service and emits a song dict.

**Modifier** — A component that receives a song dict and returns a transformed one (merge,
dedupe, filter, substitute). Optional in an applet.

**Output** — A component that receives a song dict and writes it to a service. Terminal; emits
nothing back into the pipeline.

**Output result** — What an output returns: for each playlist it received, whether it was
**written**, **skipped** or **failed**, and which of its songs were **unmatched** (not written to
the playlist: no counterpart was found on the service, or the service refused it, as Plex refuses a
repeated track, or the service's daily quota had no room for it yet, as on YouTube, where a later
run adds it; a warning says which). A failure of one playlist belongs here; only a failure of the whole output is
an error (ADR-0020).
_Avoid_: "not found" for unmatched songs.

**Webhook output** — An output (`webhook-output`) that sends each run's playlists, signed, to an
address the user gives (ADR-0042). It is not a trigger, and not the applet's **webhook**, which
starts a run: this one sends what a run produced.
_Avoid_: "outgoing webhook", "callback".

**Rejection** — A song or playlist the runner drops because what a plugin returned breaks the song
dict's shape. It is always the plugin's fault, and it is recorded on the run (ADR-0021). Distinct
from a **skip**, which a plugin chooses.
_Avoid_: calling a rejection a skip.

**Trigger** — What decides *when* an applet runs: a **schedule**, and/or an authenticated **inbound
webhook**. Not part of the song-dict flow. **A trigger is not a plugin and not a Component** — it is
applet configuration owned by the server (ADR-0011). Any trigger firing runs the applet (**OR**,
hardcoded — v1's AND was an acknowledged bug, and the question dissolves once triggers stop being
components). A trigger firing while the applet is already running **queues** it, at a **queue depth of
one**; further firings are absorbed into the pending run and the applet shows a `queued` state.
Concurrency across *different* applets is allowed.
_Avoid_: "trigger plugin" — v1's webhook and time-trigger plugins are not ported as plugins.

**Schedule** — A trigger that fires an applet every N hours, days or weeks, counted from an
**anchor** time in a named timezone. Days and weeks follow the local clock, so a daily schedule
keeps its hour across a clock change. Each due time is a **slot** on the anchor's grid. A due time
missed while the server was down fires once when it returns; one passed while the applet was
disabled does not (ADR-0018).
_Avoid_: "cron", "timer" — a schedule is not a cron expression.

**Run** — One execution of an applet, recorded with what triggered it (`schedule`, `webhook` or
`manual`) and how it ended: **succeeded**, **partial** (something was written, but not everything
the outputs attempted, or something was rejected), or **failed** (nothing was written). Unmatched
songs never change how a run ends. A run cut short by the server stopping is **interrupted**, not
failed, and is never retried. A failed scheduled or webhook run may be **retried** once.

**Retry** — One further run of an applet, started five minutes after a scheduled or webhook run
failed in a way that may pass. It is a run of its own, and there is at most one for each failed run
(ADR-0037).
_Avoid_: "retry" for a plugin repeating a request inside a run, and "rerun".

**Run event** — One thing that happened during a run, as the run view sees it: a log line, a
component starting or finishing with its song counts, a rejection, an output's result, or the end.
A finished run's record is the run events it produced (ADR-0026).
_Avoid_: "run log" for the whole stream; the log is only its log lines.

**Journal** — A run's run events as its row stores them, with the log capped. Written while the
run goes on, so an interrupted run keeps everything up to its last write (ADR-0026 §4).

**Run hub** — The server's in-memory holder of each live run's events. It writes the journal and
hands the events to every run stream following the run, then forgets the run once it ends.

**Run stream** — The server-sent event stream of one run's events (`/api/runs/:id/events`). A
reconnecting browser resumes after the last event it saw; a finished run replays its journal.
_Avoid_: "websocket", "socket" — the stream only flows from server to browser.

**Mode** — Whether a plugin operates on whole **playlists** or on a flat list of **songs**. A
songs-mode plugin contributes a single synthetic playlist to the flow. Mixing many playlists
into a songs-mode output is unsupported and should warn.

**Plugin SDK** — The typed contract and helper library every plugin builds against
(`packages/plugin-sdk`). Owns `definePlugin()`, the handshake/settings types, and auth helpers.
Changes here are a checkpoint gate (AGENTS.md). **The surface is frozen** as of ADR-0012 and
specified in `docs/proposals/plugin-sdk-v2.md`; changing it is an ADR-level act.

**Conformance test** — A shared test suite every plugin must pass to be considered ported: it
exercises the handshake shape, settings validation, and the input/output contract against the
song dict. The gate for Phase 2 parity work.

## Matching

**Fuzzymatch** — The weighted song-matching engine that decides whether two songs are "the same"
across services. Hard keys (`location`, then `isrc`/`id`) short-circuit to a match; otherwise a
weighted average of fuzzy field scores (title, artist, album, date) is compared to a threshold.
That is v1's design. v2 designs the matcher fresh and measures it on the **match dataset**; v1's
weights and regexes are reference only (ADR-0022, `docs/reference/legacy-architecture.md`).

**Match dataset** — Labelled song pairs whose answer is known: the same recording on two services
(they share an ISRC, which the test hides from the matcher), or different recordings that look
alike. The matcher's accuracy is measured on it (ADR-0022).

**Match index** — Songs indexed so that `match` is asked only of pairs it could accept, which
finds exactly what comparing every pair finds. Record linkage calls this **blocking**; the
**length window** is the widest length gap at which a weighed pair can still match (ADR-0032).

**Core title** — A title as the matcher compares it: folded, and without the decorations and
credits of one release, so `Heroes - 2017 Remaster` and `Heroes` share one. A plugin that keeps
its candidates in a store keys them by it (ADR-0034).

**Matcher strategy** — A proposed choice between matching approaches, such as `"fuzzy"` or
`"llm"`. v2 has none: there is one matcher, and any future alternative replaces or sits behind
its interface.

## Curation

**Recording** — One piece of recorded music, the same however many services carry it. Every
service's ID for it hangs off the one recording (ADR-0048).
_Avoid_: "track" when the cross-service identity is meant.

**Signal** — Something the user did with a recording, when, and on which service: played, skipped,
rated, loved, kept or expired. **Loved** is a state, not a count: loved on any service means loved
(ADR-0048).
_Avoid_: "scrobble", "listen" for the general idea; a scrobble is one service's played signal.

**Music graph** — Recordings, artists, albums and tags, joined by typed, weighted edges, each from a
source: co-listened, sonically close, similar, shares a tag, same artist. It holds recordings the
user does not own (ADR-0048).

**Contributor** — A plugin component that writes signals or edges into the core. It runs in the
background for a connected account, not inside an applet, and never reads the graph (ADR-0048).

**Curator** — The core's judgement of what to play: it reads signals and the music graph and picks
recordings for mixes. Not a plugin (ADR-0048).

**Mix** — A playlist the curator makes and keeps fresh, named for what binds it. The **Mixes** input
is how an applet asks the curator for them.

**Openness** — How freely an applet's mixes reach for recordings the user does not own, from only
what they own to anything (ADR-0050).

**Wanted** — A song an output could not place on its target, kept with a state and a reason until it
lands or is given up. A song **lands** when the target has it (ADR-0050).
_Avoid_: "missing", "unmatched list" for the lasting record.

**Acquisition backend** — A downloader the user runs, which ultrasonics asks to fetch a wanted song
for a library target. ultrasonics contains no downloader (ADR-0050).
_Avoid_: "downloader plugin".

**On loan** — A song downloaded for a mix and not yet kept. It sits in the library, marked as on loan,
until it is **kept** (rated or loved anywhere) or **expires** (no mix holds it, or a thumbs-down)
(ADR-0050).
_Avoid_: "trial", "temporary", "discovery".

**Expired cache** — Where expired songs go, outside the library, so a song wanted again is restored
rather than downloaded again. Cleared by size or age (ADR-0050).

## Auth

Two different things share the word "auth" and must never be conflated:
**service auth** (how a *plugin* gets credentials for Spotify) and **user auth** (how a *person*
gets into ultrasonics). `AuthProvider` is the first. Accounts and sessions are the second.
_Avoid_: unqualified "auth" in prose — say **service auth** or **user auth**.

### Service auth — credentials for a plugin

**AuthProvider** — The swappable interface through which a plugin obtains credentials for a
service. A plugin declares *what* auth it needs (e.g. Spotify OAuth); it never encodes *how* the
credentials are obtained. Implementations: **BYO** (self-hoster supplies their own app
credentials, default, always works offline), **PKCE** (no client secret needed), and **Proxy**
(credentials brokered by a hosted service). See ADR-0005.

**Service** — The thing a grant is *for* (`"spotify"`, `"plex"`), declared by a plugin as
`defineAuth({ service })`. A **contract string, not a label**: it is the key of the stored
credential row, so two plugins declaring the same service **share one grant by design**, as v1's
`spotify` and `spotify mixer` shared one connection (ADR-0013).
_Avoid_: treating `service` as a display name, or assuming one plugin means one grant.

**Grant** — One account's stored credential for one service: the encrypted row keyed
`(account_id, service)` (ADR-0009). What `resolve()` returns credentials from, and what a user
"reconnects" when it expires.

**Flow** — *How* a secret is obtained: `oauth2-pkce`, `oauth2`, `token` (the user pastes one), or
`none`. Distinct from **fields**, which is *what* must be collected — a Zod object the plugin
declares, from which `Credentials` is inferred (ADR-0013).
_Avoid_: `apiKey` or `serverUrl` as flow names — both are `token` flows differing only in fields.

**BYO credentials** — "Bring your own": the self-hoster registers their own developer app with a
service and pastes the client ID (and secret only where unavoidable). The default and offline
path. Contrast with the hosted tier, where ultrasonics holds the app credentials.

**ultrasonics-api** — *(legacy, dead)* The v1 proxy server that held secret API keys for public
services. Ran on Heroku free tier and stopped working in Nov 2022, breaking Spotify sync for new
users. Replaced entirely by **AuthProvider**. Referenced only for historical context.

### User auth — getting a person into ultrasonics

The model is settled in ADR-0007. v1 had none of this — it shipped with no login at all.

**Account** — **The** principal, and the only one: a person *and* the boundary that owns their
applets, credentials, and run history, one-to-one and permanently (ADR-0007). One hosted
subscription means exactly one login. In the **hosted tier** an account is created at signup; in
**self-host** one is bootstrapped on first run and the user never sees it (ADR-0003). Every
persisted row carries `account_id`; every route resolves an account before touching data.
_Avoid_: "tenant", "org", "team", "workspace" — there is one word and it is *account*. (Earlier ADRs
say *tenant*; read **Account**. See ADR-0007 for why the term was retired.)

**Session** — An authenticated request context: which account is making this request, and therefore
whose data it may touch. A server-side `sessions` row behind an opaque HTTP-only cookie — not a JWT
(ADR-0007), so it can be revoked instantly. The server resolves it; the **core** never sees it.

**Session source** — Where a `Session` comes from. Authentication is never *bypassed*, only sourced
differently (ADR-0007): a **cookie login**, the **bootstrapped account** (self-host's default), or a
**trusted-proxy header** (Authelia et al.). All three are available in every
deployment. Self-host's realistic choice is **bootstrapped** or **trusted-proxy**: hosted login is
social OAuth, and a LAN box with no public DNS cannot complete an OAuth callback, so the cookie
source is hosted in practice (ADR-0008). The auth source, a setting in the UI that `AUTH_SOURCE`
overrides, picks one *inside* the always-run middleware, which it never skips, so `req.session` is
never undefined (ADR-0015).
_Avoid_: `DISABLE_AUTH`, "no auth" or "auth off": nothing is disabled, a source is selected.

**Trusted proxy** — A reverse proxy whose address is listed in `TRUSTED_PROXIES` and whose identity
header ultrasonics believes. It **authorises without identifying**: any user it lets through is the
install's one account (ADR-0015). A header from any other address is never believed.

**Login-free self-host** — The requirement that a self-hoster is never shown a login wall: first-run
bootstrap, with trusted-reverse-proxy mode for anyone who wants a wall. A first-class requirement,
not a flag bolted on — v1 had no login, so a wall would be a regression (ADR-0003). **Self-host has
no login wall on offer at all** (ADR-0008); a self-hoster wanting one runs a reverse proxy in front,
and supporting their proxy is outside ultrasonics' scope.
_Avoid_: "a default, not a ceiling" — that framing is withdrawn by ADR-0008.
_Avoid_: generalising this to "no setup", "no configuration" or "no env vars". The promise is about
the **login wall and nothing else**. Self-host starts with no configuration at all (ADR-0043), but
that is a separate decision with its own trade-offs, not a consequence of this promise.

**Login identity** — What a person presents to prove who they are: a `federated_identities` row
holding a provider name and an opaque `subject_id` (ADR-0008). Hosted is **social OAuth only** —
Google at launch — so ultrasonics stores no login credential at all: no password hash, no magic-link
token, no email dependency. An account may hold several identities by construction, though launch
behaviour is one.

**Linking** — Attaching a further login identity to an existing account. It happens **only** from
settings, by a user who has signed in recently. Signing in never links, even when the new provider
reports the same email; a collision is refused with a pointer to the original provider (ADR-0016).

**Login identity ≠ service connection** — The two must never be the same record (ADR-0008). Spotify
can occupy both roles — a service ultrasonics fetches playlists from *and* a possible sign-in
provider — so the rule is explicit: signing in with a service provider **may offer to seed** a
service connection, but the account **never depends** on it. Disconnecting Spotify from syncing does
not affect the ability to log in.

**Capabilities, not identity** — How the account boundary is enforced in code (ADR-0007). The server
resolves the account and hands **core** objects already scoped to it (an `AuthProvider` bound to that
account's credentials, a store bound to its rows). No core function takes an `accountId`, so core has
no way to name another account and cross-account leakage is structurally impossible rather than a
rule every query must remember.

## Deployment

**Self-host** — The free, open-source deployment: the full product on the user's own machine,
including services that live on their network (Plex, local files). Always the "real" product;
the paid tier withholds convenience, never capability. Login-free: one account, created on first
boot, reached via the bootstrapped source or a trusted proxy. Several users per install are not
supported (ADR-0015). It ships as the Docker image or the **desktop app**.

**Desktop app** — The self-host build a user downloads and double-clicks: one file on Windows and
Linux, `ultrasonics.app` on macOS. It keeps its data in the OS's per-user data folder, opens the
browser, listens on its own computer until **network access** is opened, and stops from its tray or
menu bar icon (ADR-0045).

**Hosted tier** — The planned paid SaaS (ADR-0002): ultrasonics runs it, users never touch
Docker. Launches **cloud-services-only** — it cannot reach a home Plex/local library from the
cloud. Subscription + freemium via Stripe.

**Home agent** — *(future, A2)* A lightweight worker a hosted user runs on their own network so
the cloud control plane can reach their Plex/local library. Architecturally the headless **CLI
runner** given a remote-dispatch mode. Deferred; not built in the first hosted launch.

**CLI runner** — The headless applet runner (`packages/cli`) that runs applets without the web
UI, for cron and homelab use. The web UI is a client of the same server API, not a separate
engine.

**Kill-switch** — A per-service feature flag in the hosted tier that disables a service without a
redeploy. Insurance for reactive gating if a platform objects to a service's API use (ADR-0002).

**Update check** — The request a **self-host** install makes for itself, at most once a day, to
GitHub's public list of ultrasonics releases, to learn whether a newer one exists. It is the only
request the server makes that nobody asked for, and it sends nothing about the install (ADR-0038).
It runs daily unless the settings screen or `UPDATE_CHECK=off` turns it off, and once whenever
someone presses **check now**; a build with no release version and the **hosted tier** never run it.
See `docs/reference/update-check.md`.

**Update notice** — What the UI shows when the **update check** has found a newer release: the new
version, the running one and a link to the release notes. Dismissed per version, so a later release
shows again. A beta install is told of any newer release, a stable install only of stable ones
(ADR-0033).

## Storage

**Applet store / Plugin store** — The persisted applets and per-plugin persistent settings. In
v2, typed rows with JSON columns via a real ORM — replacing v1's practice of persisting Python
`repr` strings parsed back with `ast.literal_eval`.

**v1 importer** — What brings a self-hosted v1 user's applets and settings into v2, once, on their
first v2 boot. It never runs v1 code and never changes v1's database. Whatever it cannot bring
across, it reports rather than guesses. Not to be confused with a **migration**, which changes v2's
own schema.
