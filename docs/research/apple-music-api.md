# Apple Music plugin: platform research

Researched 2026-12-06. Primary sources were read on that date; Apple's documentation pages are
JavaScript-rendered, so they were read through their JSON data endpoints
(`developer.apple.com/tutorials/data/documentation/applemusicapi/<page>.json`). Anything marked
**unverified** could not be confirmed against a primary source.

## Verdict

Feasible as an **input** plugin and as an **append-only output** plugin. Not feasible as a true
mirror: the public API cannot remove, reorder or replace playlist tracks, nor rename or delete
playlists. Unlike Spotify there is no app review, user allow-list or quota tier; the walls are
(a) a paid Apple Developer Program membership behind every developer token, (b) the missing
destructive endpoints, (c) a user token with no refresh that needs a browser re-authorisation
roughly every six months, and (d) licence terms that forbid sharing credentials and monetising
access to Apple Music.

## 1. What is needed to call the API

| Item | Finding | Source |
|---|---|---|
| Membership | Developer tokens require being a "member of the Apple Developer Program". US$99 per year; Apple lists local currency only during enrolment. **A$149 per year is the commonly cited Australian price but is unverified for 2026.** Fee waivers exist only for non-profits, accredited educational institutions and government entities; individuals and sole traders are excluded. | [Generating Developer Tokens](https://developer.apple.com/documentation/applemusicapi/generating-developer-tokens), [Enrolment help](https://developer.apple.com/support/enrollment/), [Fee waivers](https://developer.apple.com/help/account/membership/fee-waivers/) |
| Identifier and key | Register a Media ID (Identifiers, then Media IDs), create a Media Services private key (`.p8`) and associate it; at most two keys per Media ID. Needs the Account Holder or Admin role. The Media ID's description is shown to users as the app name on the consent screen. | [Create a media identifier and private key](https://developer.apple.com/help/account/capabilities/create-a-media-identifier-and-private-key) |
| Developer token | JWT signed **ES256** only. Header `alg`, `kid` (10-character key ID). Claims `iss` (10-character Team ID), `iat`, `exp`; `exp` at most **15,777,000 s (6 months)** ahead. Optional `origin` claim (array of web origins) restricts the token to requests whose `Origin` header matches. Sent as `Authorization: Bearer`. Other algorithms are rejected with 401. | [Generating Developer Tokens](https://developer.apple.com/documentation/applemusicapi/generating-developer-tokens) |
| Music User Token (MUT) | Required for every `/v1/me/...` request, sent as the `Music-User-Token` header. | [User Authentication for MusicKit](https://developer.apple.com/documentation/applemusicapi/user-authentication-for-musickit) |

A server holding the `.p8`, key ID and team ID can mint developer tokens itself on any schedule, so
the six-month cap is only a problem for a token that is distributed pre-signed.

### Obtaining the MUT from a web app

- `MusicKit.configure({ developerToken, app: { name, build } })`, then
  `await MusicKit.getInstance().authorize()`. This opens Apple's sign-in and consent window
  (`authorize.music.apple.com`) and resolves with the MUT. If a valid MUT is already stored for the
  origin it resolves without opening the window. `unauthorize()` invalidates it.
  Source: [MusicKit on the Web, User Authorization](https://js-cdn.music.apple.com/musickit/v3/docs/index.html?path=/docs/user-authorization--page).
- MusicKit on the Web must be loaded from Apple's CDN
  (`https://js-cdn.music.apple.com/musickit/v3/musickit.js`); the licence forbids re-hosting or
  bundling it (section 6 below).
- There is no server-side or OAuth-style flow. The token must be captured in the browser and
  posted to the server. Apple says a MUT "is specific to your app and the device the user
  authenticated on" and "must not be shared across devices"
  ([WWDC22 session 10148](https://developer.apple.com/videos/play/wwdc2022/10148/)), so using it
  from a server is tolerated practice rather than a documented pattern.

### Lifetime and refresh

- Apple documents no lifetime. WWDC22: the token "may become invalid based on changes to a person's
  subscription or password, or if they revoke access to your app. It may also expire with time.
  Authentication can be refreshed by prompting them to sign back in."
- **No refresh token and no unattended renewal.** Observed lifetime is about 180 days: Music
  Assistant's documentation says the token "needs to be re-authenticated manually after 180 days"
  ([Music Assistant docs](https://www.music-assistant.io/music-providers/apple-music/)); a forum
  feature request says the same ([thread 777549](https://developer.apple.com/forums/thread/777549)).
  Some forum posters report one to two days (seen in search results for threads
  [744156](https://developer.apple.com/forums/thread/744156) and
  [724576](https://developer.apple.com/forums/thread/724576), not read in full); treat the 180-day
  figure as observed, not guaranteed.
- A password change invalidates it immediately
  ([thread 810309](https://developer.apple.com/forums/thread/810309)).
- A dead token returns **403**; a bad developer token returns **401**
  ([HTTP Status Codes](https://developer.apple.com/documentation/applemusicapi/http-status-codes)).
  The plugin needs a "re-authorise" state in the UI, since a scheduled sync cannot recover alone.

### Self-hosted origins (http://192.168.x.x:5000)

- Apple's documentation is silent. An Apple DTS engineer, October 2026: "The documentation doesn't
  say whether a local or IP-address origin is acceptable"
  ([thread 852793](https://developer.apple.com/forums/thread/852793)).
- **It works in practice over plain HTTP on a LAN IP.** Music Assistant, a self-hosted open-source
  server, tells users to run the flow from `http://<IP>:8095`, and its code serves the MusicKit
  page from that origin ([docs](https://www.music-assistant.io/music-providers/apple-music/),
  [setup_flow.py](https://github.com/music-assistant/server/blob/dev/music_assistant/providers/apple_music/setup_flow.py)).
  The MusicKit v3 script fetched on 2026-12-06 contains no HTTPS or secure-context check on the
  authorise path. Not tested by me end to end, so **verify with a spike before speccing**.
- Consequences of arbitrary self-hosted origins: the `origin` claim cannot be used on a shared
  token, and the stored authorisation lives in that origin's `localStorage`.
- The page must send a referrer. `Referrer-Policy: no-referrer` breaks `authorize()` with
  `AUTHORIZATION_ERROR`; `strict-origin` fixed it (community diagnosis, not confirmed by Apple,
  [thread 837028](https://developer.apple.com/forums/thread/837028)).
- HTTPS is reported on the forums as required for full-track **playback** (encrypted media),
  which a sync tool does not need (secondary, thread not read in full).
- Child (under-13) Apple Accounts cannot authorise MusicKit (forum report, August 2026).

### Current reliability (late 2026)

Open, unresolved Apple Feedback reports as of this week, all on the forums' first page:

- `authorize()` failing after the user clicks Allow, Windows Chrome and Edge, FB25267497, October
  2026 ([thread 853567](https://developer.apple.com/forums/thread/853567)); same symptom
  FB23587284 and FB25477648, July 2026 onwards ([thread 837028](https://developer.apple.com/forums/thread/837028)).
- Valid developer tokens rejected with 401 by one server pool and accepted by another, 1 December
  2026, FB25810322; the reporter suspects newer teams or keys
  ([thread 860970](https://developer.apple.com/forums/thread/860970)).
- 403 code 40300 on every `/me` request after a week of working, FB25575398
  ([thread 857638](https://developer.apple.com/forums/thread/857638)).

None is a policy wall, but a newly created key may hit them. Build retry and clear error surfacing.

## 2. Bring-your-own credentials or a project-owned token

- **Bring your own** is technically clean: the self-hoster supplies Team ID, Key ID and the `.p8`,
  and the server mints tokens. It costs each self-hoster US$99 (about A$149, unverified) per year
  on top of their Apple Music subscription, and enrolment takes identity verification. Realistic
  for a minority only.
- **Project-owned token** is what the comparable project does. Music Assistant ships a bundled
  developer token (`MUSIC_APP_TOKEN = app_var("apple_music_token")`), falls back to a user-supplied
  one only when the bundled token is rejected, and notes that the token expires after six months
  and so needs a distribution channel outside releases
  ([constants.py](https://github.com/music-assistant/server/blob/dev/music_assistant/providers/apple_music/constants.py),
  [`__init__.py`](https://github.com/music-assistant/server/blob/dev/music_assistant/providers/apple_music/__init__.py)).
  A developer token is public by design in any MusicKit web page, so embedding or serving one from
  a project endpoint is technically ordinary. Costs of this model: rate limits are per developer
  team, so every install shares one budget (section 5); Apple can revoke the key for everyone; and
  the consent screen shows the project's name.
- **Terms.** The licence agreement (dated 29 October 2026) has no open-source carve-out and says:
  - s 2.1: credentials "(e.g., keys, tokens, password)" are to be used only as authorised, and
    "You agree not to share, sell, resell, rent, lease, lend, or otherwise provide access to Your
    developer account or any services provided therewith ... to anyone who is not an Authorized
    Developer on Your team".
  - s 2.8: "You agree not to share access to mechanisms provided to You by Apple for the use of the
    Services with any third party."

  Whether a self-hoster running the project's unmodified software is the project's "end user"
  (normal app distribution) or a "third party" given access is not addressed. Read strictly, a
  token that forks and other software can lift is sharing. Music Assistant does this openly
  and still ships the bundled token today, but that is tolerance, not permission. **Unverified
  legal position; treat as a checkpoint for Cal.** The private key must never be distributed
  under either reading.
- Sensible spec shape: support bring-your-own first (no terms exposure, no shared rate limit),
  with a project-supplied token as an optional, separately decided convenience.

Source: [Apple Developer Program License Agreement (PDF)](https://developer.apple.com/support/downloads/terms/apple-developer-program/Apple-Developer-Program-License-Agreement-English.pdf).

## 3. Library playlist endpoints

Documented today ([Playlists collection](https://developer.apple.com/documentation/applemusicapi/playlists-api)):

| Operation | Endpoint | Notes |
|---|---|---|
| List library playlists | `GET /v1/me/library/playlists` | Paginated with `limit`/`offset` and a `next` link. Alphabetical order. |
| Get one | `GET /v1/me/library/playlists/{id}` | Attributes include `canEdit`, `isPublic`, `hasCatalog`, `name`, `description`, `dateAdded`. |
| List tracks | `GET /v1/me/library/playlists/{id}/tracks` | **Maximum 100 per page** (the docs give the default as 25 in one place and 100 in another). `include=catalog` attaches the catalogue song. |
| Playlist folders | Read and create endpoints exist | Paths not checked. |
| Create playlist | `POST /v1/me/library/playlists` | Body: `attributes.name` (required), `attributes.description`, optional `relationships.tracks` and `relationships.parent`. Returns 201. "There may be a delay before a new resource appears". |
| Add tracks | `POST /v1/me/library/playlists/{id}/tracks` | "Add new tracks **to the end** of a library playlist." Items are `{id, type}` with type `songs`, `library-songs`, `music-videos` or `library-music-videos`. Returns 204. Catalogue IDs can be added directly. |

**Missing: remove a track, reorder, replace contents, rename or re-describe, delete a playlist.**
None has a documented endpoint. Evidence that this still holds in late 2026:

- The documentation read on 2026-12-06 lists only "Create a New Library Playlist" and "Add Tracks
  to a Library Playlist" under "Creating and Modifying User Playlists".
- January and May 2026: `DELETE /v1/me/library/playlists/{id}` returns 401 immediately after a
  successful create with the same tokens; a second developer confirms "Can't delete track from
  playlist, can't rename/delete playlist". No Apple reply
  ([thread 813068](https://developer.apple.com/forums/thread/813068)).
- October 2025: asked how to delete playlist tracks, Apple DTS only pointed at `canEdit`; the
  developer's `DELETE` attempt with `canEdit=true` did not work
  ([thread 805461](https://developer.apple.com/forums/thread/805461)).
- Undocumented `DELETE` and `PUT` worked until August 2018, then began returning 403
  ([thread 107807](https://developer.apple.com/forums/thread/107807)). Feature requests since
  (FB10042390, FB13543760) are unanswered.
- Music Assistant's provider hard-codes the error "Removing tracks from playlists is not supported
  by the Apple Music API" ([library.py](https://github.com/music-assistant/server/blob/dev/music_assistant/providers/apple_music/library.py)).
- Removal exists only in MusicKit for Swift on Apple platforms (`MusicLibrary.edit`), only for
  playlists created by the same app, and not on macOS. Apple engineer, June 2022: "You cannot edit
  playlists created via Apple Music API"
  ([thread 707759](https://developer.apple.com/forums/thread/707759)). Not usable from a server.

Design consequences for an output plugin:

- Only "create" and "append" are possible. A sync that must drop or reorder tracks can only
  create a **new** playlist and leave the old one for the user to delete by hand, or diff and
  append the missing tracks, accepting that removals and order never propagate.
- Appending to playlists the app did not create: allowed when `canEdit` is true (user-created
  playlists); Apple's editorial and shared playlists are read-only. Check `canEdit` first.
  Behaviour on playlists made in the Music app is **unverified** beyond the `canEdit` flag.
- Duplicate handling on append and any cap on tracks per request are **unverified**; assume
  duplicates are appended and batch conservatively.
- Library IDs are unstable: "If a user removes an item from their music library but then adds it
  back later, it will have a new and different identifier"
  ([Handling Requests and Responses](https://developer.apple.com/documentation/applemusicapi/handling-requests-and-responses)).

## 4. Metadata and matching

- **Catalogue songs carry `isrc`** (optional attribute), plus `name`, `artistName`, `albumName`,
  `durationInMillis`, `trackNumber`, `discNumber`, `releaseDate`, `contentRating`
  ([Songs.Attributes](https://developer.apple.com/documentation/applemusicapi/songs/attributes-data.dictionary)).
- **ISRC lookup exists:** `GET /v1/catalog/{storefront}/songs?filter[isrc]=A,B,...`, at most
  **25 ISRCs per request**; "one ISRC value may return more than one song" (the same recording on
  several albums), so a tie-break on album and duration is still needed
  ([Get Multiple Catalog Songs by ISRC](https://developer.apple.com/documentation/applemusicapi/get-multiple-catalog-songs-by-isrc)).
  Needs only the developer token. Fetch by catalogue ID allows 300 IDs per request.
- **Library songs have no ISRC** and a thinner attribute set (`name`, `artistName`, `albumName`,
  `durationInMillis` "approximate", `trackNumber`, `discNumber`)
  ([LibrarySongs.Attributes](https://developer.apple.com/documentation/applemusicapi/librarysongs/attributes-data.dictionary)).
  Their `catalog` relationship gives "the song in the Apple Music catalog the library song is
  associated with, **when known**"; request it with `include=catalog` on the playlist-tracks call
  to get the ISRC in one round trip. Real responses also carry `playParams.catalogId`, which
  Apple's `PlayParameters` reference does not document (observed in Music Assistant's code).
  Uploaded, matched and purchase-only tracks have no catalogue song, so fall back to
  title/artist/album/duration for those.
- **Storefront:** every catalogue path needs a storefront (ISO 3166 alpha-2, for example `au`).
  Get the user's with `GET /v1/me/storefront`. Catalogue IDs and availability differ by
  storefront; `filter[equivalents]` maps IDs to the equivalent available song in another
  storefront (300 per request)
  ([Storefronts and Localization](https://developer.apple.com/documentation/applemusicapi/storefronts-and-localization)).
- Text search: `GET /v1/catalog/{storefront}/search` for the non-ISRC fallback.

## 5. Rate limits

- Documented: limits are per developer token; exceeding them returns `429 Too Many Requests`,
  which "resolves itself shortly after the request rate has reduced". **No numbers are published**
  and no `Retry-After` behaviour is documented
  ([Generating Developer Tokens, Request Rate Limiting](https://developer.apple.com/documentation/applemusicapi/generating-developer-tokens)).
  Forum requests for figures are unanswered ([thread 699396](https://developer.apple.com/forums/thread/699396)).
- Observed: Music Assistant throttles to 4 requests per second with exponential back-off (1 s to
  64 s, 8 attempts), and comments that "Apple throttles per developer account, so 429s follow the
  fleet-wide load on the bundled token ... and they clear within a second". It reduced library
  sync to daily because "all installs share the bundled token"
  ([api_client.py](https://github.com/music-assistant/server/blob/dev/music_assistant/providers/apple_music/api_client.py)).
- Apple also returns transient 500s; retry them.

## 6. Terms

From the licence agreement dated 29 October 2026, section 3.3.6(D) "MusicKit" unless noted:

- **Purpose limit:** not to use the APIs "for purposes unrelated to facilitating access to Your end
  users' Apple Music subscriptions".
- **User metadata:** "Metadata from users (such as playlists and favorites) may be used only to
  provide a service or function that is clearly disclosed to end users and that is directly
  relevant to the use of Your Application, website, or web application, as determined in Apple's
  sole discretion". **There is no clause forbidding transfer of playlist data to another music
  service**, unlike Spotify's terms; a clearly disclosed sync is within the wording, subject to
  Apple's discretion. "Managing playlists" is named as a permitted use of metadata text.
- **Monetisation:** "You agree not to require payment for or indirectly monetize access to the
  Apple Music service (e.g. in-app purchase, advertising, requesting user info)". Section 2.8 adds
  "not to charge any fees to end users solely for access to or use of the Apple Services ... and
  You agree not to sell access to the Apple Services in any way". A paid hosted tier that charges
  for hosting in general is arguable; **gating the Apple Music plugin itself behind payment looks
  prohibited**. Paid converters that include Apple Music exist, but on what terms is unverified.
  Checkpoint for Cal before any paid tier.
- **MusicKit JS:** use "only as a stand-alone library"; not to "recombine MusicKit JS with any
  other JavaScript code or separately download and re-host it". Load it from Apple's CDN only.
- **Content:** no downloading, uploading or modifying "MusicKit Content" (audio, video, artwork);
  artwork and text "may not be used separately from music playback or managing playlists".
- **Branding:** the Apple Music Identity Guidelines apply.
- **Revocation:** s 2.8 lets Apple "change, suspend, deprecate, deny, limit, or disable access ...
  at any time without notice", and reserves the right to charge for Apple Services later.
- s 2.8 also says services are "only for use on Apple-branded products", which sits oddly with
  MusicKit on the Web and Android; 3.3.6(D) defines MusicKit JS as for "websites, or web
  applications". Unresolved wording, not a known enforcement issue.

## 7. End-user subscription

- **Required.** Apple staff, April 2022: "The authorization flow is only expected to resolve with
  a valid user token if the user logs in, authorizes your app, and has a valid Apple Music
  subscription" ([thread 704063](https://developer.apple.com/forums/thread/704063)). WWDC22:
  "Personalized features are available for people with an active subscription". A lapsed
  subscription invalidates the token. Catalogue calls (including ISRC lookup) need no user.
- **Australian prices** ([apple.com/au/apple-music](https://www.apple.com/au/apple-music/), read
  2026-12-06): Student **A$7.99** per month (verified university students only), Individual
  **A$14.99**, Family A$23.99. No Voice plan is listed. Cheapest plan open to anyone is Individual.
- **Trial:** one month free for new subscribers on each plan; three months with an eligible new
  device. Whether a trial account counts as subscribed for the API is **unverified** (likely yes).

## Unverified items to settle with a spike

1. `authorize()` from `http://<LAN IP>:<port>` on current Chrome, Firefox and Safari.
2. Actual MUT lifetime, and whether a MUT is bound to the developer team that requested it.
3. Whether a freshly created key hits the December 2026 401 and 403 problems.
4. Append behaviour: duplicates, batch size cap, playlists created in the Music app.
5. Current AUD enrolment price for the Developer Program.
6. Whether a project-distributed developer token is acceptable to Apple (ask Apple, or decide the
   risk explicitly).

## Alternatives to the paid developer programme

Researched 2026-12-06. "Live" means the request was made with curl on that date. Nothing here was
tested with a signed-in Apple Account, so every statement about library reads and writes outside
the official API rests on other projects' code and notes, not on our own test.

### Short answer

Paying is the only **sanctioned** way to read or write a user's library, but the payer need not be
the self-hoster, and two things need no payment at all:

- **Public and shared playlists can be read with no credentials** from the page HTML (first 300
  tracks, no ISRC).
- **The web player's own developer token is free to lift** and, with a session cookie, does more
  than the official API (remove, rename, delete). It breaches Apple's consumer terms and puts the
  user's Apple Account at Apple's discretion.

No third-party service lifts the create-and-append limit, and none is cheaper than US$99 a year in
a form a self-hoster could use as an API.

| Route | Read public | Read library | Write | Cost | Stability | Terms |
|---|---|---|---|---|---|---|
| Page HTML of a shared playlist | Yes, 300 tracks, no ISRC | No | No | Free | Page structure can change | Site terms forbid page-scraping; no account involved |
| Web-player token, catalogue only | Yes, complete, with ISRC | No | No | Free | Broke twice in 14 months, fixed in a day | Breaches Media Services Terms; no account involved |
| Web-player token plus `media-user-token` cookie | Yes | Yes | Create, add, remove, rename, delete; reorder unverified | Free | As above, plus a hand-copied cookie | Breaches Media Services Terms; user's account exposed |
| Official API, project-owned token | Yes | Yes | Create, append | Project pays US$99/yr | Good; shared rate limit | Licence s 2.1/2.8 risk (section 2) |
| Official API, own key | Yes | Yes | Create, append | US$99/yr each | Good | Clean |
| MusicAPI | Yes | Yes | Create, append | Own key still needed, or €500/month | Vendor | Clean, but no redistribution |
| FreeYourMusic Pro CLI | Yes | Yes | Create, append | €89/yr | Consumer product, not an API | Their terms discourage scripted use |
| Mac bridge (AppleScript) | No | Yes, no ISRC | Add library tracks, remove; no catalogue add | Free; needs a Mac left on | Edits sometimes revert | Apple's own software; not forbidden |
| Shortcuts | No | Yes, no IDs | Append, unreliable | Free; needs a device | Fragile | Apple's own software |
| File exports, privacy export | No | Yes, manual | No | Free | Stable | Fine |

### A. Public and shared playlist pages, no credentials

Checked live against an editorial playlist (`pl.f4d1…`, 100 tracks), a chart playlist
(`pl.c125e4b2998a4015abbe6b9ae90d5479`, "10 Years of Apple Music: Top Songs") and a user-shared
playlist (`pl.u-gxblMPmsMJZ4y2`, 69 tracks), all on the `au` storefront.

- A plain `GET` of `https://music.apple.com/{storefront}/playlist/{slug}/{id}` returns 200 with
  no cookies and no browser user agent. The slug is not ignored: a wrong or missing one answers 301
  to the canonical address on the same host, as an upper-cased storefront does (rechecked
  2026-12-06 for spec #269). An unknown storefront answers 301 to `us`.
- The data sits in `<script type="application/json" id="serialized-server-data">`. Its JSON is an
  object, `{ "data": [page], "userTokenHash": "" }`, so the sections are under
  `data[0].data.sections[]` of that object, and `data[0].intent` names the page's kind
  (`PlaylistDetailPageIntent`) and the playlist's id:
  - the header item (`containerDetailHeaderLockup`) has `title`, `trackCount` and curator links;
  - each track (`trackLockup`) has `title`, `artistName`, `subtitleLinks`, the album name
    (`tertiaryLinks[0].title`), `duration` in milliseconds, `showExplicitBadge`, and the catalogue
    song ID (`contentDescriptor.identifiers.storeAdamID`) with the album ID in its URL.
    `subtitleLinks[].title` is the artist list, one entry per artist. `artistName` is a display
    string that joins them ("Cardi B, Bad Bunny & J Balvin").
- **No ISRC anywhere in the page** (zero occurrences of the string).
- **The page holds at most 300 tracks.** The chart playlist returned exactly 300 and a
  `nextIntent` of `/v1/catalog/au/playlists/{id}/tracks?l=en-AU&offset=300`, which needs a
  developer token. The header `trackCount` and the footer ("300 songs") report the number on the
  page, not the true total, so a non-null `nextIntent` is the only truncation signal. The cap on a
  `pl.u-` playlist is assumed to be the same; **unverified** (no shared playlist over 300 tracks
  was found to test).
- Editorial and chart pages also carry a schema.org `MusicPlaylist` JSON-LD block (track name, song
  URL, ISO 8601 duration; no artist). The user-shared page had none, so do not depend on it.
- The user must have shared the playlist (Share, Copy Link produces the `pl.u-` ID); a private
  library playlist has no public page
  ([thread 707629](https://developer.apple.com/forums/thread/707629)).
- **Open-source use today:** common. A GitHub code search for `serialized-server-data` with
  `playlist` returns dozens of importers, for example
  [arsaboo/beets-plexsync](https://github.com/arsaboo/beets-plexsync) (`beetsplug/providers/apple.py`),
  [angall1/CSVMusic](https://github.com/angall1/CSVMusic) and
  [jjalangtry/playlist](https://github.com/jjalangtry/playlist) ("No sign-in required for public
  playlists"). None was read line by line.
- **Getting from catalogue ID to ISRC without a token:** not found. The iTunes Search and Lookup
  API (`https://itunes.apple.com/lookup?id=…`) is keyless and returns `trackId`, but no ISRC, and
  `lookup?isrc=` returned nothing (probed live). Match on title, artist, album and duration, or
  use route B for ISRC.
- **Terms:** Apple's website terms say "You may not use any "deep-link", "page-scrape", "robot",
  "spider" or other automatic device ... to access, acquire, copy or monitor any portion of the
  Site" ([site terms](https://www.apple.com/legal/internet-services/terms/site.html), dated 2009).
  No Apple Account is involved, so the practical exposure is blocking. Volume from one home server
  is a page per playlist per sync.

### B. The developer token inside the music.apple.com web player

**Extraction (live).** `GET https://music.apple.com/us/browse` references one bundle,
`/assets/index~<hash>.js`, which contains three ES256 JWTs. The music one has `iss: AMPWebPlay`,
`kid: WebPlayKid` and `root_https_origin: ["apple.com"]`; the copy read was issued 2026-12-01 and
expires 2027-02-09 (70 days). JWT headers now begin `eyJ0`, so the long-standing `eyJh` regex finds
nothing. Pin on the `AMPWebPlay` issuer, as
[epheterson/applemusic-mcp](https://github.com/epheterson/applemusic-mcp/blob/main/src/applemusic_mcp/auth.py)
does; [gamdl](https://github.com/glomatico/gamdl/blob/4.0/src/gamdl/api/auth.py) takes the first
JWT-shaped match.

**Maintained projects using it** (last push in brackets):
[glomatico/gamdl](https://github.com/glomatico/gamdl) (2026-11-30, downloader),
[zhaarey/apple-music-downloader](https://github.com/zhaarey/apple-music-downloader) (2026-11-30),
[sonorahq/sonora](https://github.com/sonorahq/sonora) (2026-12-06, player with playlist writes),
[Kopuz-org/kopuz](https://github.com/Kopuz-org/kopuz) (2026-12-05, player),
[epheterson/applemusic-mcp](https://github.com/epheterson/applemusic-mcp) (2026-11-09, playlist
create, rename, remove, delete),
[LengxiQwQ/playlistout](https://github.com/LengxiQwQ/playlistout) (2026-12-05, playlist export,
TypeScript). Cider v1 is archived (2024-12-10); Cider 2 is closed source.

**What the token allows (live, catalogue only).**

- `amp-api.music.apple.com/v1/catalog/...` returned 200 for `filter[isrc]`, an editorial `pl.`
  playlist and a `pl.u-` playlist (100 tracks per page plus `next`). So it gives complete public
  playlists **with ISRC**, and the ISRC-to-catalogue-ID lookup an output plugin needs.
- **An `Origin: https://music.apple.com` header is mandatory.** No Origin, Referer alone, or
  another origin all returned 401. The server has to spoof the web player's origin.
- It also returned 200 on the public host `api.music.apple.com` with that Origin.
- `/v1/me/...` without a user token returns 403.

**User library.** MusicKit `authorize()` cannot be used: the token is locked to `apple.com`
origins. Every project instead has the user copy the `media-user-token` cookie out of a signed-in
music.apple.com browser session and sends it as the `Music-User-Token` header (or as a cookie).
Cookie lifetime of about six months with no refresh is **unverified** (secondary statements only).

**Undocumented writes (from other projects' code; not tested by us).** With the web token and the
cookie, on `amp-api.music.apple.com` only (the public host rejects them):

- remove a track: `DELETE /v1/me/library/playlists/{id}/tracks?ids[library-songs]={id}&mode=all`
  ([sonora](https://github.com/sonorahq/sonora/blob/main/crates/apple/src/client.rs),
  [kopuz](https://github.com/Kopuz-org/kopuz/blob/master/daemon/server/src/applemusic/api.rs));
- rename: `PATCH /v1/me/library/playlists/{id}`;
- delete a playlist: `DELETE /v1/me/library/playlists/{id}`;
- reorder or replace by `PUT .../tracks`: seen only in archived Cider v1 code; **unverified** today.
- Caveat: epheterson reports that adding to playlists created in the Music app returned 500 in
  June 2026, with only API-created playlists writable. **Unverified**; test before relying on it.

**Breakage.** Two breaks in fourteen months, both a changed bundle name or token prefix:
October–November 2025 ([gamdl #229](https://github.com/glomatico/gamdl/issues/229)) and 12 June
2026 ([gamdl #313](https://github.com/glomatico/gamdl/issues/313), fixed next day in
[#315](https://github.com/glomatico/gamdl/pull/315)). Each needs a code release, unless the
extraction is made tolerant and an environment override is offered, as sonora does. In December
2022 Apple added client checks that stripped Cider's token for a time
([9to5Mac](https://9to5mac.com/2022/12/08/apple-music-third-party-app-api-change)).

**Terms.** The Developer Program licence does not bind a non-member; the Apple Media Services
Terms bind the user ([AU text](https://www.apple.com/legal/internet-services/itunes/au/terms.html),
updated 14 September 2026). Section F: "You may access our Services only using Apple's software",
no "software, device, automated process ... to scrape", and "You may not tamper with or circumvent
any security technology". Section G lets Apple terminate the Apple Account without notice on
suspicion of a breach. Apple staff, March 2022, on lifted tokens: "Any other method may be blocked
at any time" ([thread 702228](https://developer.apple.com/forums/thread/702228)). No account ban
or takedown for metadata-only use was found, which is weak evidence of absence.

### C. A project-owned developer token

- **Music Assistant** fetches `app_secrets.json` from a private repository at build time and ships
  it in the wheel and Docker image, XOR-obfuscated in a way its own source calls "NOT a security
  boundary"; users can override it with `MASS_APP_VAR_APPLE_MUSIC_TOKEN`
  ([app_vars.py](https://github.com/music-assistant/server/blob/dev/music_assistant/helpers/app_vars.py)).
  Its incidents have all been the six-month expiry
  ([2024-10](https://github.com/music-assistant/support/issues/3038),
  [2025-10](https://github.com/music-assistant/support/issues/4328)); no revocation or contact
  from Apple was found. It declined a request to default to user-supplied tokens
  ([support #5931](https://github.com/music-assistant/support/issues/5931)).
- **ListenBrainz** signs tokens from MetaBrainz's own key for its hosted service; self-hosters
  supply their own
  ([apple.py](https://github.com/metabrainz/listenbrainz-server/blob/master/listenbrainz/domain/apple.py)).
  [Playlistor](https://github.com/akornor/playlistor) likewise requires your own key.
- **Cider v1** fetched its token from `api.cider.sh`; that endpoint no longer connects.
- **Apple action against a shared paid token:** none found. A token served from a project endpoint
  rather than baked into releases would avoid the six-month release problem and allow rotation.
  The rate limit is still shared across every install (section 5) and the licence question in
  section 2 stands.

### D. Third-party unified and transfer APIs

- **MusicAPI** ([docs](https://musicapi.com/docs)), from the FreeYourMusic team: a real,
  self-serve REST API that lists Apple Music playlists and items, creates playlists and adds
  tracks. Update, delete, remove and move are listed as unsupported on Apple Music
  ([services and features](https://musicapi.com/docs/get-started/services-and-features)).
  - With your own Apple developer app it needs "a paid Apple Developer Program membership"
    ([configure Apple Music](https://musicapi.com/docs/connect-users/configure-apple-music)), so it
    saves nothing.
  - With MusicAPI's managed credentials there is a €500 per month minimum
    ([pricing](https://musicapi.com/pricing)). Usage is €0.60 per 1,000 requests.
  - An unbilled evaluation account is capped at 5 connected users; whether Apple Music is
    available there as a managed integration is **unverified**.
  - Terms forbid sharing keys or redistributing the service
    ([terms](https://musicapi.com/terms-of-service)); each self-hoster would need an account.
- **FreeYourMusic** has no API beyond MusicAPI, but the Pro plan (€9.99 per month, €89 per year,
  €399 lifetime; [pricing](https://freeyourmusic.com/pricing)) includes a `fym` CLI with JSON
  output and an `FYM_TOKEN` for headless use ([CLI](https://freeyourmusic.com/ai/cli)). It avoids
  the Apple membership, presumably on FreeYourMusic's own developer token (**unverified**), but
  "Apple Music does not let apps remove songs from a playlist"
  ([source](https://freeyourmusic.com/ai/apple-music-mcp)). Its terms allow suspending accounts
  that use "scripts or automated requests" to get around limits, and the CLI's licence is not
  stated. Wrapping a paid consumer CLI is not a sound plugin dependency.
- **Soundiiz** has a preview API ([docs](https://soundiiz.com/api/doc)) that works on Soundiiz-side
  playlists and can only trigger a pre-configured sync; it needs the Creator plan, from A$144 per
  year ([pricing](https://soundiiz.com/pricing)). No direct Apple Music read or write.
- **TuneMyMusic:** no developer API found (**unverified** beyond the site having no such page).
- **Songlink/Odesli:** song and album link matching only, never playlists, and the public API is
  closed: a keyless call returned `401 PUBLIC_API_ACCESS_DEPRECATED` (live). Retirement on 31 July
  2026 is from search snippets of the
  [official notice](https://linktree.notion.site/API-d0ebe08a5e304a55928405eb682f6741);
  **unverified**.
- **Others:** [Musicfetch](https://musicfetch.io/) is link and metadata lookup only (US$50–200 per
  month). Apify actors and scraping vendors read public pages only, which route A does for free.

### E. File and automation routes

AppleScript facts are from the Music app's scripting dictionary on macOS 26.6.1
(`/System/Applications/Music.app/Contents/Resources/com.apple.Music.sdef`), read but not run.

- **Export Playlist (macOS).** XML, plain or Unicode text, M3U and M3U8; AppleScript's `export`
  returns the data as text, so it can be scripted. A streaming track carries Name, Artist, Album
  Artist, Album, Total Time, Persistent ID, `Track Type` Remote and `Apple Music` true. **No
  catalogue ID and no ISRC** ([sample](https://github.com/phonghtran/2024-Parse-Apple-Music-Playlists/blob/HEAD/musicXML/2025-09-26.xml),
  [Apple guide](https://support.apple.com/guide/music/mus27cd5060f/mac)). Import cannot add
  catalogue songs: an imported playlist "includes only songs and music videos already in your"
  library.
- **Apple Music for Windows** has no export or import
  ([thread 802317](https://developer.apple.com/forums/thread/802317), no replies; otherwise
  community reports, **unverified**).
- **iTunes Library.xml.** No longer written automatically on macOS since Catalina; manual Export
  Library only. Same fields, no ISRC.
  [music-library-exporter](https://github.com/kylekingcdn/music-library-exporter) regenerates it
  on a schedule through iTunesLibrary.framework.
- **Privacy data export.** `Apple Music Library Playlists.json` and `Apple Music Library
  Tracks.json` include title, artist, album, duration and an "Apple Music Track Identifier"
  (presumed to be the catalogue ID, **unverified**), no ISRC
  ([schemas](https://github.com/UChicagoSUPERgroup/dsar-export-schemas/tree/HEAD/schemas/Apple/Apple_Media_Services/Apple%20Music%20Activity)).
  Takes days, needs identity verification, cannot be automated. A one-off migration at best.
- **Shortcuts.** Get Playlist and Get Details of Music expose title, artist, album and duration
  but no store ID, persistent ID or ISRC
  ([action reference](https://matthewcassinelli.com/actions/get-details-of-music/)); the result
  can be posted to a webhook with Get Contents of URL. Add to Playlist accepts results of Search
  iTunes Store, so a catalogue song can be appended by search term, but failures with
  `MPErrorDomain` errors are reported
  ([January 2026](https://mygeekdaddy.net/2026/01/18/using-apple-music-and-chatgpt-to-recreate-playlists/)).
  There is no remove or clear action. Time-of-day automations can run unattended. Published
  export shortcuts exist on RoutineHub but could not be read (**unverified**).
- **AppleScript or JXA on a Mac.** Reads playlists and tracks (name, artist, album, duration,
  persistent ID, `cloud status`; no store ID or ISRC). Can create a playlist, `duplicate` library
  tracks into it and `delete` tracks from it; there is no track reorder short of emptying and
  rebuilding. **It cannot add a catalogue song that is not already in the library**: `add` takes
  files only and there is no catalogue search; the workaround is UI scripting
  ([thread 694200](https://developer.apple.com/forums/thread/694200)). Edits reach other devices
  through Sync Library, but playlists can truncate or revert after syncing
  ([thread 844902](https://developer.apple.com/forums/thread/844902), September 2026;
  [mcp-applemusic](https://github.com/epheterson/mcp-applemusic) warns that some playlists
  "silently revert AppleScript edits"). Needs a Mac that stays on and signed in, plus a helper
  process the Docker server can reach.
- **Native frameworks.** iTunesLibrary.framework is read-only with no store ID. On iOS,
  `MPMediaItem.playbackStoreID` gives the catalogue ID and
  `MPMediaPlaylist.addItem(withProductID:)` appends a catalogue song, with no remove or reorder
  ([docs](https://developer.apple.com/documentation/mediaplayer/mpmediaplaylist)). Whether that
  runs under free seven-day provisioning is **unverified**, and a companion app is out of scope
  for a Docker tool.
- **Terms.** These all drive Apple's own software and nothing in the Media Services Terms names
  AppleScript or Shortcuts. Not forbidden, rather than endorsed.

### F. Free Apple developer accounts

No. Apple staff, May 2022: "You need to be a *paid* member of the Apple Developer Program in order
to use MusicKit" ([thread 706861](https://developer.apple.com/forums/thread/706861)). Media IDs
and keys are made in Certificates, Identifiers & Profiles, which a free account cannot open: "Once
you're enrolled, you'll be able to access additional resources, like Certificates, Identifiers &
Profiles" ([compare memberships](https://developer.apple.com/support/compare-memberships/)). The
same applies to MusicKit for Swift's automatic tokens, which need the MusicKit service enabled on
an App ID. No change to this was found in 2026.

### What this means for the plugin

- **Input** has a free, credential-free tier: a shared playlist URL read from the page, matched on
  title, artist, album and duration, limited to 300 tracks. Reading a private library playlist
  still needs the official API (own key or a project token) or an unofficial route.
- **Output** has no free sanctioned route. The official API remains the only stable writer, and
  it is create-and-append whoever pays. The only route found that removes tracks from a server is
  the web-player token with a copied cookie, which is unsanctioned and puts the user's Apple
  Account at risk; adopting it, even as an opt-in, is a decision for Cal.
- Using the web-player token for catalogue calls only (full public playlists, ISRC) involves no
  user account, but still spoofs Apple's origin and will break whenever Apple rebuilds its bundle.

Further items to settle with a spike:

7. Page cap on a `pl.u-` playlist over 300 tracks.
8. With a test account: the undocumented remove, rename, delete and `PUT` reorder calls, and
   whether playlists created in the Music app accept writes.
9. Lifetime of the `media-user-token` cookie.
