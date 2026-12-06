# Tidal plugin: feasibility research

Researched 2026-12-06. Primary sources read directly: the official OpenAPI document (`info.version`
`2026.12.04.1`), the developer portal's documentation pages and Developer Terms/Guidelines v3.0, and
the official `tidal-music` GitHub Discussions forum (staff replies marked "staff"). Anything not
confirmed from those is marked **unverified**. Nothing here was tested against a live account.

## Verdict

Technically feasible on the official API today: an individual can register an app for free and get
PKCE user login, playlist read/create/add/remove/reorder, favourites read/write, ISRC on tracks and a
batch ISRC lookup, all at the default `THIRD_PARTY` tier with no review.

The wall is contractual, not technical:

- The Developer Guidelines prohibit, without TIDAL's express written approval, "Enabling the transfer
  of data to another service", "Integrating TIDAL content with content or streams from another
  service" and "Applications that scrape or store end user data".
- The Developer Terms license only **non-commercial** offerings.
- The approval route ("Production Mode") exists in the terms but has no working intake; requests in
  the forum go unanswered.

Bring-your-own-client-ID self-hosting works mechanically and keeps each user on their own quota. A
hosted paid tier has no visible route to approval.

## 1. Is the platform open to individuals? Tiers, review, caps

- **Open, self-service, free.** Log in to the dashboard with a regular TIDAL account ("If you don't
  have an account, register for free"), accept the guidelines, create an app; a Client ID and Client
  Secret are generated immediately. Max **10 apps per developer account**. App name/description are
  shown to end users on the consent screen; "If the provided information is not credible, TIDAL may
  disable your app." Scopes are ticked per app in the dashboard; redirect URIs are configured there
  (the form edits up to three; client-side check is only "valid URL, no fragment" — whether
  `http://localhost` is accepted server-side is **unverified**).
  Source: <https://developer.tidal.com/documentation/api-sdk/api-sdk-manage-apps>
- **Access tiers** are assigned per client and are hierarchical. Enum in the spec: `THIRD_PARTY`,
  `THIRD_PARTY_PROD`, `PARTNER`, `PARTNER_TIDAL_CONNECT`, `INTERNAL`. New apps are `THIRD_PARTY`.
  The spec tags 101 operations `THIRD_PARTY`, 368 `INTERNAL`, 1 `PARTNER`. Everything a playlist
  sync needs is `THIRD_PARTY`. Nothing in the spec is gated on `THIRD_PARTY_PROD`, so what that tier
  adds is **unverified** (presumably quota; full-length playback returns
  `FULL_REQUIRES_HIGHER_ACCESS_TIER` for `THIRD_PARTY` apps, which does not concern us).
  Source: <https://tidal-music.github.io/tidal-api-reference/tidal-api-oas.json>
- **"In development" vs "Production Mode"** (Developer Terms v3.0, clause IV): "Upon gaining access
  to the Developer Tools, Your Offering will remain in 'in development,' with applicable quota limits
  and use restrictions. To obtain TIDAL's approval for a quota extension, i.e., approval to move Your
  Offering into 'Production Mode', you must submit Your Offering for formal approval by TIDAL... we
  will review Your Offering, including Your Offering's source code". Approval is tied to the
  submitted use case and revocable.
  Source: <https://developer.tidal.com/documentation/guidelines/guidelines-developer-terms>
- **The approval route does not function in practice.** Staff, Feb 2025: "TIDAL Developer is still in
  Beta, and we don't accept requests for increased access quota as of now." Oct 2026 thread "How can
  developers currently apply for Production Mode?" notes the dashboard has no submission form; no
  staff reply. Dozens of 2026 "access request" threads sit at zero staff comments.
  Sources: <https://github.com/orgs/tidal-music/discussions/135>,
  <https://github.com/orgs/tidal-music/discussions/404>,
  <https://github.com/orgs/tidal-music/discussions/470>
- **User cap:** none documented — no equivalent of Spotify's allow-listed users found in the docs,
  terms or spec. **Unverified** that none is enforced. Rate limits are per client (see 4), so a shared
  client ID starves quickly; BYO client ID avoids this.
- Apps were historically provisioned inconsistently (missing refresh tokens, missing client
  credentials grant); staff fixed both in July 2026.
  Sources: <https://github.com/orgs/tidal-music/discussions/333>,
  <https://github.com/orgs/tidal-music/discussions/340>

## 2. Endpoints, OAuth flow, scopes, tokens

Base URL `https://openapi.tidal.com/v2`, JSON:API (`application/vnd.api+json`). All operations below
are `THIRD_PARTY` tier. `me` is accepted as the user's ID. Every mutation accepts an
`Idempotency-Key` header (replays for one hour).

| Need | Operation | Scope |
| --- | --- | --- |
| List the user's own playlists | `GET /playlists?filter[owners.id]=me` (also `filter[collaborators.id]`) | `playlists.read` |
| Playlists in the user's collection (incl. followed) | `GET /userCollectionPlaylists/me/relationships/items` | `collection.read` |
| Playlist metadata | `GET /playlists/{id}` (name, description, `numberOfItems`, `lastModifiedAt`, `accessType`, `playlistType`) | none listed for user token |
| Playlist tracks | `GET /playlists/{id}/relationships/items?include=items` (sort default `itemIndex`) | none listed |
| Create playlist | `POST /playlists` (name ≤ 250, description ≤ 500, `accessType` `PUBLIC` or `UNLISTED`) | `playlists.write` |
| Rename / delete playlist | `PATCH` / `DELETE /playlists/{id}` | `playlists.write` |
| Add items | `POST /playlists/{id}/relationships/items` — max **50** per request; `meta.positionBefore`; `meta.onDuplicates` = `ADD` (default) / `FAIL` / `SKIP` | `playlists.write` |
| Remove items | `DELETE /playlists/{id}/relationships/items` — max **50**; each entry needs `meta.itemId` (the per-occurrence ID returned when reading items) | `playlists.write` |
| Reorder | `PATCH /playlists/{id}/relationships/items` — max **20**; moves the selected `itemId`s before `meta.positionBefore` or to the end | `playlists.write` |
| Favourite tracks | `GET/POST/DELETE /userCollectionTracks/me/relationships/items` (writes max 50) | `collection.read` / `collection.write` |
| Favourite albums / artists | `/userCollectionAlbums/me/...`, `/userCollectionArtists/me/...` | same |
| User (country, ID) | `GET /users/me` | `user.read` |

Notes:

- There is no "private" value on create: `accessType` accepts only `PUBLIC` or `UNLISTED`
  (<https://github.com/orgs/tidal-music/discussions/265>).
- No replace-all operation is exposed for playlist items (`mode` enum is `INCREMENTAL` only), so a
  full resync is remove + add in batches. There is no documented playlist snapshot/revision on these
  operations for third parties (**unverified**; the spec describes `revision`/`expectedRevision`
  generically "where supported").
- Playlist folders (`/userCollectionFolders`) are `INTERNAL` only.
- Unavailable tracks: reads return the stored IDs; `replaceMedia=items` asks TIDAL to substitute an
  available equivalent, flagged per item in `meta.replacement`.

**OAuth** (<https://developer.tidal.com/documentation/api-sdk/api-sdk-authorization>):

- Authorisation code with PKCE (S256 enforced for all clients). Authorise at
  `https://login.tidal.com/authorize`, token at `https://auth.tidal.com/v1/oauth2/token`. The
  documented code exchange sends `client_id` and `code_verifier` only — no client secret — so a public
  client works.
- Client credentials (`Authorization: Basic client_id:client_secret`) for catalogue-only calls.
- Refresh: `grant_type=refresh_token`. The docs' example sends only the refresh token; TIDAL's own
  SDK also sends `client_id` (plus secret if held) and `scope`. Send `client_id`.
- **Device-code flow is not offered to portal apps.** It is absent from the docs and the spec's
  security schemes; a portal client ID used against the device endpoint returned "Client is not a
  Limited Input Device client" (Oct 2025, <https://github.com/EbbLabs/python-tidal/issues/371>). One
  forum user claims otherwise (<https://github.com/orgs/tidal-music/discussions/270>) — treat as
  **unverified** and probably using extracted credentials.
- **Lifetimes:** documented examples show `expires_in: 86400` (24 h) for access tokens. Refresh-token
  lifetime and rotation are **not documented**; the refresh response example carries no new refresh
  token. Read `expires_in` at runtime; be ready to store a rotated refresh token.
- Scopes at `THIRD_PARTY`: `playlists.read`, `playlists.write`, `collection.read`,
  `collection.write`, `user.read`, `search.read`, `search.write`, `recommendations.read`,
  `entitlements.read`, `playback`. (`r_usr`/`w_usr` are `INTERNAL`.) The terms require requesting
  only what is strictly necessary.

## 3. Track metadata, ISRC, search

- **ISRC is returned**: `tracks.attributes.isrc`. Also `title`, `version` (e.g. remix/live label,
  separate from title), `duration` (ISO 8601, `PT2M58S`), `explicit`, `popularity`, `mediaTags`.
  Artists and albums are relationships, fetched via `include=artists,albums`.
- **Batch ISRC lookup**: `GET /tracks?filter[isrc]=A,B,...&countryCode=XX` — up to **20 ISRCs** per
  request. "When a single ISRC is provided, pagination is supported and multiple tracks may be
  returned. When multiple ISRCs are provided, one track per ISRC is returned without pagination."
  Results are restricted to tracks available in `countryCode`. Brackets must be URL-encoded
  (`filter%5Bisrc%5D`). A Jan 2026 user report says the single-ISRC form can return 20 results with no
  next link (unanswered). Sources: spec; <https://github.com/orgs/tidal-music/discussions/130>
- **Batch ID lookup**: `GET /tracks?filter[id]=...` — up to 20 IDs, with `include=artists,albums`.
- **Token type for `GET /tracks`:** the spec lists client credentials, or a user token with `r_usr`
  (an `INTERNAL` scope). Whether an ordinary third-party user token is accepted on the collection
  form is **unverified**; `GET /tracks/{id}` lists no scope. The document's answer is under
  [open question 1](#open-questions-to-spike-before-speccing).
- **Search**: `GET /searchResults?filter[query]=...&countryCode=XX&include=tracks` (contract changed
  in Aug 2026 from a path ID to a filter, a breaking change announced only in the forum). Free-text
  only — no field filters (no `isrc:`, `artist:`); `explicitFilter=INCLUDE|EXCLUDE`. Relationship
  endpoints (`/searchResults/{id}/relationships/tracks`) page the results. Works with client
  credentials or a user token (`search.read`).
  Source: <https://github.com/orgs/tidal-music/discussions/366>
- Includes: nested paths allowed (e.g. `include=items.artists`), bounded by default at depth 3 and 10
  distinct relationship names per request.

## 4. Rate limits and paging

- **No numbers are documented.** Every operation declares `429 TOO_MANY_REQUESTS`. Since July 2025
  429s carry a `Retry-After` header and the old `X-RateLimit-*` headers were removed (staff:
  "simplified and slightly more relaxed"). Staff declined to publish the rate.
  Source: <https://github.com/orgs/tidal-music/discussions/135>
- **Observed (community, unverified, may be stale):** before July 2025 a token bucket of burst 10,
  refill 1/s, 5 tokens per request, i.e. about one request per 5 s sustained. After the change, one
  user reported 500 ms spacing ran clean (Aug 2025). Limits are reported to be **per client ID**, not
  per user. A Dec 2025 report mentions rate-limit rejections arriving as 403 during OAuth testing.
  Source: <https://github.com/orgs/tidal-music/discussions/269>
- **Paging:** cursor only (`page[cursor]` from `links.next`); no page-size parameter, no offsets.
  Staff (Sept 2024): "We're applying global cap of 20 items everywhere". Still 20 per page in late-2025
  user reports; current value **unverified**. `meta.total` may be present and approximate.
  Source: <https://github.com/orgs/tidal-music/discussions/6>
- Cost model for a spec: reading a 1,000-track playlist is about 50 requests; resolving 1,000 ISRCs is
  about 50 requests; writing 1,000 tracks is 20 requests. Pace on `Retry-After`; do not assume a rate.
- Deprecated fields/endpoints are promised six months' notice in the spec, but the search change above
  shows breaking changes do land with little notice.

## 5. Developer terms

All from Developer Terms v3.0 and Developer Guidelines v3.0 (both dated 6 May 2024, still the current
versions served by the portal), accepted on first dashboard login.
Sources: <https://developer.tidal.com/documentation/guidelines/guidelines-developer-terms>,
<https://developer.tidal.com/documentation/guidelines/guidelines-developer-guidelines>

- **Non-commercial only.** "You may use the Developer Tools for the sole purpose of developing and
  distributing non-commercial applications, websites or services". Staff (Nov 2024) said commercial
  use is for "commercial partners who have received explicit approvals"
  (<https://github.com/orgs/tidal-music/discussions/113>). 2026 requests for commercial approval,
  including a paid app that only reads the user's own playlists, have no staff reply
  (<https://github.com/orgs/tidal-music/discussions/430>,
  <https://github.com/orgs/tidal-music/discussions/416>).
- **Prohibited offerings "unless you have TIDAL's express written approval"** (Guidelines III),
  including: "Enabling the transfer of data to another service"; "Integrating TIDAL content with
  content or streams from another service"; "Applications that scrape or store end user data";
  "Offering products or services targeted for use by businesses"; anything using TIDAL content with AI.
  A cross-service playlist sync is squarely the first of these, most plainly with Tidal as input.
- **Storage.** No "stored databases or other compilations" of TIDAL Content (which expressly
  "includes playlist data"); local hosting limited to "temporary caching of metadata and cover art";
  "Do not store TIDAL Content indefinitely." A sync tool that persists Tidal track IDs/ISRCs as match
  state is in tension with this.
- **No competing product**: must not "create a product or service that functions substantially the
  same as, or competes with ... any TIDAL product or service".
- **Personal data addendum (Annex 1)** applies once user scopes are requested: published privacy
  notice, data minimisation, an easy way for users to revoke the grant, 24-hour breach notification,
  no sale/sharing of personal data.
- **Branding**: the offering "must include TIDAL branding together with a link back to the TIDAL
  Service".
- TIDAL may limit calls or remove access "in its sole discretion, without notice".
- Reading for BYO client ID (interpretation, not legal advice): the person who registers the app
  accepts these terms, so each self-hoster carries them for their own personal, non-commercial use.
  Enforcement against such users is not visible in the forum; other transfer tools openly request and
  use `playlists.read`/`playlists.write` on the official API. The hosted paid tier is a different
  matter: commercial, shared client ID, data transfer — three approvals TIDAL is not currently issuing.

## 6. Subscription and Australian pricing

- **Developer side:** a free TIDAL account is enough to register an app.
- **End-user side:** the spec states no subscription requirement on playlist, collection, track or
  search operations (subscription only appears for full-length playback, `FULL_REQUIRES_SUBSCRIPTION`).
  Whether a lapsed or never-subscribed account can read and write playlists through the API is
  **unverified** — needs a test. Whether TIDAL still offers any free listening tier was not checked
  (**unverified**); assume real users subscribe.
- **Price (AUD):** Individual rose from A$12.99 to **A$15.99/month** from each subscriber's first
  billing date on or after 3 August 2026. Student and Family AUD prices not confirmed (**unverified**;
  an eligible student plan would be the cheapest). A **30-day free trial** for new customers is
  reported. tidal.com blocks automated fetches, so these come from press, not TIDAL's own page.
  Sources:
  <https://www.whathifi.com/au/streaming-entertainment/bad-news-for-tidal-users-as-the-music-streaming-service-reveals-an-august-price-hike>,
  <https://www.channelnews.com.au/tidal-increases-subscription-prices-as-streaming-costs-continue-to-rise/>

## 7. The unofficial route (comparison only)

- `tidalapi` / python-tidal (<https://github.com/EbbLabs/python-tidal>): maintained (v0.8.11, Jan
  2026; commits to Nov 2026), about 580 stars, Python only. It talks to TIDAL's private app API using
  **client IDs and secrets extracted from TIDAL's own apps** (stored obfuscated in `session.py`),
  offering a device-code ("limited input device") login and a PKCE login that redirects to TIDAL's
  Android login URL for the user to paste back.
- **Risk:** it breaks when TIDAL rotates those credentials — on 15 Oct 2025 device login failed
  outright with `invalid_client` until new credentials were extracted and released
  (<https://github.com/EbbLabs/python-tidal/issues/371>). The maintainer: "Tidalapi is unsupported by
  Tidal so we cannot use the client ID from the developers portal." It impersonates a TIDAL client,
  which the Developer Terms forbid ("will not misrepresent or mask ... Your Offering's identity"), and
  the consumer terms apply to the user's account. Account bans for this use: none found, **unverified**.
- It offers no advantage the official API now lacks for playlist sync (official has ISRC lookup,
  writes, favourites). Not recommended; noted only as the fallback others use.

## The `security` the document lists (spike, 2026-12-06)

Read from the published OpenAPI document on 2026-12-06, `info.version` `2026.12.04.1`, for the
operations the Tidal plugin uses. Its security schemes are `Client_Credentials` and
`Authorization_Code_PKCE`; each alternative below is one entry of the operation's `security` list,
and the scopes in brackets are those the entry names.

| Operation | `security` |
| --- | --- |
| `GET /tracks` | `Client_Credentials` · `Authorization_Code_PKCE` (`r_usr`) |
| `GET /searchResults` | `Client_Credentials` · `Authorization_Code_PKCE` (`r_usr`, `search.read`) |
| `GET /playlists` | `Client_Credentials` · `Authorization_Code_PKCE` (`playlists.read`, `r_usr`) |
| `GET /playlists/{id}/relationships/items` | `Client_Credentials` · `Authorization_Code_PKCE` (no scope) |
| `POST /playlists/{id}/relationships/items` | `Authorization_Code_PKCE` (`playlists.write`, `w_usr`) |
| `PATCH /playlists/{id}/relationships/items` | `Authorization_Code_PKCE` (`playlists.write`, `w_usr`) |
| `DELETE /playlists/{id}/relationships/items` | `Authorization_Code_PKCE` (`playlists.write`, `w_usr`) |
| `GET /users/{id}` | `Authorization_Code_PKCE` (`r_usr`, `user.read`) |
| `GET /userCollectionTracks/{id}/relationships/items` | `Authorization_Code_PKCE` (`collection.read`, `r_usr`) |

The document defines no `GET` on `/playlists/{id}/relationships/items` other than the one above,
so the "four operations" on that path are the `GET`, `POST`, `PATCH` and `DELETE` listed.
`GET /userCollectionTracks/{id}/relationships/items` takes no `countryCode`; it takes `locale`.

## Open questions to spike before speccing

1. **Answered from the document, 2026-12-06 (`2026.12.04.1`).** `GET /tracks`, which carries the
   batch ISRC lookup, lists `Client_Credentials`, or `Authorization_Code_PKCE` with `r_usr` alone,
   and `r_usr` is an `INTERNAL` scope a `THIRD_PARTY` app cannot be granted. Where the document lists
   a public scope beside `r_usr` (`GET /playlists`, `GET /searchResults`, `GET /users/{id}`), the
   scopes read as "any of", so on the document's own terms an ordinary third-party user token is
   not accepted on the lookup, and a client-credentials token, which needs the client secret, is.
   The plugin therefore tries the lookup with the user's token and treats a `403`, a `404` or any
   other `4xx` as "unavailable" for that call, falling back to search; an empty `200` sends those
   songs to search too. Both answers are built and tested against the fake. Whether Tidal enforces
   what the document says is left to the live check.
2. Actual rate limit and page size today, measured on a fresh app.
3. Does the dashboard accept an `http://localhost:<port>/callback` redirect URI?
4. Refresh-token lifetime and whether it rotates.
5. Does the API work for an account with no active subscription?
6. A decision for Cal, not a spike: whether to ship a plugin whose core function the Developer
   Guidelines prohibit without written approval, and whether to ask TIDAL in the forum first.
