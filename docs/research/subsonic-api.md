# Subsonic / OpenSubsonic plugin: research findings

Researched 2026-12-06 against primary sources. Anything not checked against a primary source is
marked **unverified**. "Source read" means the server's current `master` source was read directly;
"demo" means a read-only call to the public Navidrome demo (`demo.navidrome.org`, Navidrome 0.65.0).

## Where the specs live now

- The OpenSubsonic site has moved: `opensubsonic.netlify.app` now 301-redirects to
  `https://opensubsonic.github.io/`. The spec repo is `opensubsonic/opensubsonic.github.io`
  (Apache-2.0, last push 2026-11-28).
- Original Subsonic API (1.16.1, frozen): https://www.subsonic.org/pages/api.jsp
- Navidrome's client-developer page was rewritten on 2026-12-03 and is the best single reference
  for server behaviour: https://www.navidrome.org/docs/developers/subsonic-api/
  (note: `navidrome.org`, not `.com`, which is a parked domain).

## 1. Playlist endpoints

All under `https://<server>/rest/<endpoint>` (`.view` suffix optional on Navidrome).

| Endpoint | Parameters | Returns |
|---|---|---|
| `getPlaylists` | `username` (optional, admin only) | List of `playlist`: `id`, `name`, `comment`, `owner`, `public`, `songCount`, `duration`, `created`, `changed`, `coverArt`, `allowedUser`; OpenSubsonic adds `readonly`, `validUntil` |
| `getPlaylist` | `id` (required) | `playlist` plus `entry[]` of songs (`Child`). **No paging**: the whole playlist comes back in one response |
| `createPlaylist` | `playlistId` (required if updating), `name` (required if creating), `songId` (repeatable) | Since 1.14.0 the created/updated playlist with songs; empty response before that |
| `updatePlaylist` | `playlistId` (required), `name`, `comment`, `public`, `songIdToAdd` (repeatable), `songIndexToRemove` (repeatable) | Empty response. Owner only |
| `deletePlaylist` | `id` (required) | Empty response |

Sources: https://opensubsonic.github.io/docs/endpoints/getplaylists/ ,
`/getplaylist/`, `/createplaylist/`, `/updateplaylist/`, `/deleteplaylist/`,
https://opensubsonic.github.io/docs/responses/playlist/

### Replace vs append

The spec itself does not define ordering, index base, or replace semantics. Servers fill the gap:

- **Replace** = `createPlaylist` with `playlistId` + the full ordered `songId` list.
- **Append** = `updatePlaylist` with `songIdToAdd` (appended at the end; no insert-at-position).
- **Remove** = `updatePlaylist` with `songIndexToRemove` (positional, not by song id).
- There is **no reorder** operation; reordering means a full replace.

### Server differences

| Behaviour | Navidrome 0.65.0 (docs) | Gonic 0.23.0 (source read) |
|---|---|---|
| `createPlaylist` with `playlistId` | Replaces all songs, **ignores `name`** | Replaces all songs, applies `name` if sent |
| `createPlaylist` with `playlistId` and no `songId` | **Keeps existing songs** (cannot empty this way) | **Empties** the playlist (`Items = nil` unconditionally) |
| Emptying a playlist | `updatePlaylist` with every index in `songIndexToRemove` | Either route |
| `updatePlaylist` order of operations | Removes first, then adds | Removes first (indices sorted descending), then adds |
| `songIndexToRemove` base | 0, relative to `getPlaylist` order | 0 (slice index) |
| Size limit per request | 50,000 songs | None found |
| Unknown song id | **Unverified** | Error 70, whole request fails |
| Playlist id | Opaque string | base64 of the m3u path `<userid>/<name>.m3u` — **the id is derived from the name**; whether a rename changes the id is **unverified** but likely |
| Storage | Database; also auto-imports `.m3u` files from the library (`AutoImportPlaylists`, default true) | m3u files on disk (`GONIC_PLAYLISTS_PATH`) |
| Read-only playlists | Smart playlists (`.nsp`) and other users' playlists: `readonly: true`, writes return error 50 | Other users' playlists: error 50 on create/delete; `updatePlaylist` on someone else's playlist **silently returns ok** |
| `getPlaylists` | Own + others' public; admins see all; **ignores `username`** | Own + public |

- Navidrome JSON quirk: original Subsonic fields are omitted when empty, so an empty playlist has
  **no `entry` key** and an empty search returns `"searchResult3": {}` (confirmed on demo).
- Whether Navidrome overwrites API edits to a playlist that was imported from an `.m3u` file on the
  next scan is **unverified** — worth testing; safest is for the plugin to write only playlists it
  created.

Sources: https://www.navidrome.org/docs/developers/subsonic-api/ (Playlists section);
https://github.com/sentriz/gonic/blob/master/server/ctrlsubsonic/handlers_playlist.go ;
https://github.com/sentriz/gonic#readme ;
https://www.navidrome.org/docs/usage/configuration/options/

### Other servers

| Server | Status | Notes |
|---|---|---|
| **Navidrome** | Active (v0.65.0, 2026-11-29), GPL-3.0 | Subsonic 1.16.1 + OpenSubsonic. Primary target |
| **Gonic** | Active (v0.23.0, 2026-10-22), GPL-3.0 | OpenSubsonic flag set; extensions: `transcodeOffset`, `formPost`, `songLyrics`, `topSongsByArtistId`, `transcoding`. No API keys |
| **LMS** (epoupon/lms) | Active, GPL-3.0 | Subsonic 1.16.0 + OpenSubsonic. **API key only** in practice: "Each user has to generate their own API key … to use the Subsonic API"; key may be sent as the password. `Child` list has `musicBrainzId` (recording MBID) but **no `isrc`**. https://github.com/epoupon/lms/blob/master/SUBSONIC.md |
| **Ampache** | Active, AGPL-3.0 | 8.0.0 defaults to OpenSubsonic; needs a separate "Subsonic Password" for token auth, or `apiKey`; `search3` accepts an empty query. Playlist behaviour not documented. https://ampache.org/api/subsonic/ |
| **Airsonic-Advanced** | Effectively unmaintained: last stable release 10.6.0 (2020-04), last push 2024-04, GPL-3.0 | Legacy Subsonic API only; OpenSubsonic support, ISRC and playlist quirks **unverified** (no evidence of any). Not worth targeting beyond "legacy fallback works" |
| **Original Subsonic** | Closed source since 6.0-beta2 | The REST API needs a Premium licence on the server after a 30-day trial (error 60). No OpenSubsonic |
| **Jellyfin** | No native Subsonic API (**unverified** against Jellyfin's own docs; no primary source says it does) | Third-party bridges only: `williamkray/subfin-plugin` (MIT, active, 13 stars, "OpenSubsonic-compatible REST API plugin for Jellyfin", per-client app passwords); `lyarenei/JellySonic` is archived (2022). A Jellyfin plugin of its own is the right answer for Jellyfin users, not this one |
| **Funkwhale** | "Supports a subset" of the Subsonic API | Whether playlist writes are included is **unverified**. https://docs.funkwhale.audio/developer/api/subsonic.html |

The OpenSubsonic site no longer publishes a server/client support matrix that I could find
(`/servers/` is 404). Detect capability at runtime instead (below).

## 2. Authentication

Required on every call (both specs): `v` (protocol version, send `1.16.1`), `c` (client name), plus
credentials. `f=json` is optional but the default is **XML**, so always send it. Navidrome accepts
any `v`. Sources: https://opensubsonic.github.io/docs/api-reference/ ,
https://www.subsonic.org/pages/api.jsp

| Method | Parameters | Notes |
|---|---|---|
| Token + salt (Subsonic ≥ 1.13.0) | `u`, `t`, `s` | `t = md5(password + salt)` as lowercase hex, salt ≥ 6 chars, meant to be fresh per request. Example: `sesame` + `c19b2d` → `26719a1196d2a940705a59634eb18eab` |
| Password | `u`, `p` | Plain or `enc:<hex>`; "testing only" since 1.13.0 |
| API key (OpenSubsonic extension `apiKeyAuthentication` v1) | `apiKey` | **Must not** send `u` (error 43); Navidrome also rejects `p`/`t`/`s` alongside it. Keys do not expire; user revokes them in the server UI. Detect via `getOpenSubsonicExtensions` |

- `getOpenSubsonicExtensions` must be callable **without credentials** — use it as the probe before
  login (confirmed on demo). OpenSubsonic responses carry `openSubsonic: true`, `type`
  (e.g. `navidrome`) and `serverVersion`.
- The spec says clients should prefer API key, implement all methods, and fall back on error 41
  (token auth unsupported) or 42 (mechanism unsupported). Error 40 = bad credentials, 44 = invalid
  API key, 50 = not authorised, 70 = not found.
- API errors come back as **HTTP 200** with an `error` element; check `status`, not the HTTP code.

Support matrix:

| Server | Token+salt | API key |
|---|---|---|
| Navidrome 0.65.0 | Yes | **Yes** (`nds_` + 22 chars, created under user menu → "Players & API keys"; also accepted as `p`; `tokenInfo` returns the owning username) |
| Gonic 0.23.0 | Yes | No (source read: only `p` or `t`+`s`) |
| LMS | **Unverified / probably no** | Yes (required) |
| Ampache 8 | Yes, with separate Subsonic password | Yes |
| Airsonic-Advanced, original Subsonic | Yes | No |

Design consequences:

- Token auth means the server must be able to reproduce `md5(password + salt)`, so the client has
  to hold either the plaintext password or a fixed `(salt, token)` pair. A stored pair is still a
  replayable credential, but avoids keeping the user's password. API key is strictly better where
  offered.
- Navidrome binds settings to a "player" identified by username + `c` + User-Agent name. Use a
  constant `c` with no version in it, and a `Name/version` User-Agent.
- Navidrome's `Subsonic.MinimalClients` / `Subsonic.LegacyClients` options strip fields for named
  clients (defaults `SubMusic`, `DSub`) — do not reuse those names as `c`.

Sources: https://opensubsonic.github.io/docs/extensions/apikeyauth/ ,
https://opensubsonic.github.io/docs/endpoints/getopensubsonicextensions/ ,
https://www.navidrome.org/docs/developers/subsonic-api/ (Authentication, Players),
https://github.com/sentriz/gonic/blob/master/server/ctrlsubsonic/ctrl.go

## 3. Song metadata and matching

`Child` (song) fields relevant to matching
(https://opensubsonic.github.io/docs/responses/child/):

| Field | Type | Origin | Notes |
|---|---|---|---|
| `id` | string | Subsonic | Only `id`, `isDir`, `title` are required. Treat as opaque; never parse or cast |
| `title`, `album`, `artist` | string | Subsonic | Optional in the schema |
| `track`, `discNumber`, `year` | int | Subsonic | Optional |
| `duration` | int, **whole seconds** | Subsonic | Optional |
| `isrc` | **array of string** | OpenSubsonic | "The track ISRC(s)." |
| `musicBrainzId` | string | OpenSubsonic | "The track MusicBrainzID." Navidrome (source read) and LMS (docs) return the **recording** MBID |
| `artists`, `albumArtists` | array of `{id, name}` | OpenSubsonic | Structured multi-artist credits; `displayArtist` is the joined string |

- OpenSubsonic fields are optional per server, but a server that supports one must return it with
  an empty value when it has no data. Navidrome returns `isrc: []` and `musicBrainzId: ""` for
  untagged files (confirmed on demo).
- Which servers return `isrc`: Navidrome yes (reads tags `TSRC` / `ISRC` / iTunes `ISRC` /
  `WM/ISRC`); Gonic yes (source: `ISRC []string` on the track, `GONIC_MULTI_VALUE_ISRC` option);
  LMS not listed; Ampache **unverified**; legacy servers no.
- **ISRC coverage depends entirely on the user's file tags.** On the Navidrome demo library, 94 of
  501 songs had an ISRC and 54 had an MBID. The title/artist/album/duration fallback will carry
  most matches on a typical library.
- Navidrome title trap: `Subsonic.AppendSubtitle` and `Subsonic.AppendAlbumVersion` default to
  `true`, so `title` can arrive as `Song (Live)` and `album` as `Album (Deluxe Edition)`. The
  matcher's normalisation needs to tolerate this.

### Search

- `search3` (ID3-organised; `search2` is the folder-organised twin; `search` is legacy and returns
  HTTP 410 on Navidrome). Parameters: `query` (required), `artistCount`/`albumCount`/`songCount`
  (default 20), `artistOffset`/`albumOffset`/`songOffset` (default 0), `musicFolderId`.
  https://opensubsonic.github.io/docs/endpoints/search3/
- **Free text only.** Neither spec defines field-scoped search, and there is no ISRC lookup
  endpoint or extension.
  - Navidrome: prefix-of-word match on names; no Lucene syntax; a single-character query returns
    nothing; **a query that is a MusicBrainz ID returns the items with that id**. ISRC is not
    documented as searchable, and a source grep finds ISRC only in the tag model, the Subsonic
    response builder and an internal matcher — so treat ISRC search as unavailable.
  - Gonic (source read): `LIKE` on **title only** for songs (album title for albums, name for
    artists), or exact MBID if the query is a UUID.
- So per-song lookup by `search3(title)` is weak (no artist filter, server-specific tokenising).
  Matching locally against a full dump is the reliable route.

### Fetching the whole library

- OpenSubsonic clarification on `search3`: "Servers must support an empty query and return all the
  data to allow clients to properly access all the media information for offline sync."
- Navidrome documents exactly this: "Use `search3` with an empty `query`, `songCount`, and
  `songOffset` to sync the full library", and "There is no maximum for `artistCount`, `albumCount`,
  and `songCount`. To skip one type of result, set its count to 0."
- The form of "empty" varies: the spec example and Gonic use the literal two-character value `""`
  (Gonic checks `query == "\"\""`); Navidrome accepts both `query=` and `query=""` (confirmed on
  demo). **Send `query=""` (URL-encoded `%22%22`)** for portability.
- Recommended loop: `search3?query=""&artistCount=0&albumCount=0&songCount=500&songOffset=N`,
  advance until a page is short or `song` is missing. Paging past the end on Navidrome returns
  `"searchResult3": {}`.
- Result ordering stability across pages for the empty query is **unverified**; de-duplicate by id.
- Legacy fallback (servers without empty-query support): `getAlbumList2?type=alphabeticalByName`
  paged at `size` ≤ 500, then `getAlbum` per album. One request per album, so much slower.
- Song ids are not permanent identities. On Navidrome they derive from the Persistent ID
  (`musicbrainz_trackid`, else album id + disc + track + title), so retagging can change them.
  Do not store server song ids as the long-term key; rebuild the index each run.
  https://www.navidrome.org/docs/usage/configuration/persistent-ids/

## 4. Rate and paging limits

- **Neither spec defines rate limits**, and there are no API quotas: it is the user's own server.
- Navidrome **failed-login limiter**: 5 failures in 20 s from the same IP with the same username or
  API key locks out *all* attempts (including correct ones) until the window ends, returning the
  same error 40/44. Configurable via `AuthRequestLimit` / `AuthWindowLength`. "Do not retry
  automatically after error 40 or 44."
- Navidrome HTTP 429s apply only to `stream`/`download` (transcode limit) and `getCoverArt`
  (concurrency) — irrelevant to playlist sync.
- Paging caps: `getAlbumList(2)` `size`, `getRandomSongs` `size`, `getSongsByGenre` `count` max 500
  (spec and Navidrome). `search3` counts: default 20, no spec maximum, none on Navidrome.
  `getPlaylist`: unpaged.
- **URL length is the real limit on writes.** A playlist write carries one `songId` per song. Use
  the OpenSubsonic `formPost` extension (`POST`, `application/x-www-form-urlencoded`) when the
  server advertises it: Navidrome accepts bodies up to 10 MB and 50,000 songs per request; Gonic
  advertises `formPost` too. Without it, create the playlist with a first chunk and append the rest
  with `updatePlaylist&songIdToAdd=…` in chunks (a few hundred ids per GET is a safe guess —
  **unverified** per server).
- Some failures are plain HTTP statuses with no Subsonic body on Navidrome (404, 410, 501), so
  check the HTTP status before parsing.

Source: https://www.navidrome.org/docs/developers/subsonic-api/ (Failed logins, Errors, Quick
reference), https://opensubsonic.github.io/docs/api-reference/

## 5. Test setup

Simplest Docker route (https://www.navidrome.org/docs/installation/docker/):

```yaml
services:
  navidrome:
    image: navidrome/navidrome:latest
    user: 1000:1000          # must own ./data and be able to read ./music
    ports:
      - "4533:4533"
    volumes:
      - "./data:/data"
      - "./music:/music:ro"
```

- First run: open `http://<host>:4533` and create the admin user in the web UI
  (https://www.navidrome.org/docs/getting-started/). A CLI exists too
  (`docker compose exec navidrome navidrome user create`, interactive password prompt;
  https://www.navidrome.org/docs/usage/admin/cli/).
- `ND_DEVAUTOCREATEADMINPASSWORD` exists in the source (`conf/configuration.go`) and would allow an
  unattended throwaway instance for CI, but it is a `Dev*` flag absent from the documented options
  — treat as unsupported.
- Then create an API key under the user menu → "Players & API keys".
- `PUID`/`PGID` do nothing on this image; use `user:`.
- A public demo exists for read-only smoke tests: `https://demo.navidrome.org`, `demo` / `demo`,
  "works with all Subsonic clients" (https://www.navidrome.org/demo/). It is shared and public, so
  do not run write tests against it.

Test music:

- Navidrome's demo uses "free music" credited to Jamendo, Chillhop, Nine Inch Nails, NCS and
  blocSonic. The page names no licence, so that is not blanket permission to redistribute.
- Navidrome's own repo keeps a handful of tiny tagged audio files in `tests/fixtures/`.
- For this project the more useful fixture is **synthetic**: generate a few seconds of silence or
  tone with `ffmpeg` and write exact tags (title, artist, album, track, `ISRC`,
  `MUSICBRAINZ_TRACKID`). That gives deterministic ISRC and fallback cases, costs kilobytes, and
  has no licensing question. That this is "commonly done" is my judgement, **unverified** as a
  community norm.
- For a realistic library on the home server, CC-licensed or public-domain sources (Jamendo, Free
  Music Archive, Musopen, Internet Archive netlabels) are the usual choices — **unverified**, check
  each track's licence.

## 6. Licensing and terms

- **OpenSubsonic spec**: Apache-2.0 repo; the site describes it as open, collaborative and
  optional. No registration, API key programme, or client approval.
- **Original Subsonic API**: publicly documented; the only commercial condition is on the *server*
  ("access to the REST API requires that the server has a valid license (after a 30-day trial
  period)"). The page has no terms aimed at client authors.
- **Server licences** (Navidrome, Gonic, LMS GPL-3.0; Ampache AGPL-3.0) bind people who distribute
  or modify the server. A separate program talking to it over HTTP is not a derivative work — that
  is the standard reading, but it is my analysis, **not legal advice and unverified**.
- **No third-party platform terms apply**: unlike Spotify or Apple Music there is no developer
  agreement, quota, or commercial-use clause. The user is connecting their own server, and whatever
  music is on it is their responsibility. The plugin moves playlist metadata only, never audio.
- **"Subsonic" trademark**: whether the name is a registered mark is **unverified**. Describing the
  plugin as "for Subsonic-compatible / OpenSubsonic servers" is the common, low-risk phrasing.
- Practical concerns for a **paid hosted service** (engineering, not legal):
  - The service holds a long-lived credential to a user's home server. Prefer API key; otherwise a
    stored salt+token pair rather than the password. Either way it is service-auth credential
    storage, which is a checkpoint item in this repo.
  - The server URL is user-supplied, so a hosted deployment is making requests to arbitrary hosts:
    SSRF protection (block private/link-local ranges for hosted, allow them for self-hosted) is
    needed.
  - The user's server must be reachable from the hosted service (public URL or tunnel) and should
    be HTTPS, since credentials travel in the query string or form body.
  - Navidrome's failed-login lockout is per source IP: one hosted egress IP retrying bad
    credentials for one user can lock that user out for the window.

## Suggested spec shape (opinion)

1. Probe `getOpenSubsonicExtensions` unauthenticated, then `ping` with credentials. Record `type`,
   `serverVersion`, and whether `apiKeyAuthentication` and `formPost` are present.
2. Auth: API key if advertised, else token+salt. No automatic retry on 40/44.
3. Read: `getPlaylists` → `getPlaylist` per playlist; map `Child` to the song dict with `isrc[]`,
   recording MBID, title/artist/album, whole-second duration. Skip nothing on `readonly` for reads.
4. Write: dump the library once per run via empty-query `search3`, match locally, then replace with
   `createPlaylist(playlistId, songId…)` over form POST. Never call `createPlaylist` with
   `playlistId` and zero songs (Navidrome keeps, Gonic empties). Refuse to write `readonly`
   playlists. Append mode uses `updatePlaylist(songIdToAdd…)`.
5. Songs with no match on the server cannot be added (it is a file library, not a catalogue):
   the plugin needs a defined "unmatched" outcome rather than an error.
