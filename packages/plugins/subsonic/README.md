# Subsonic

The `subsonic` plugin reads and writes playlists on a Subsonic-compatible server such as Navidrome.
Its contract is spec #256. This file records the rules a user can see that the settings don't
explain.

## Which servers

- **Navidrome is the supported and tested server.** Every test runs against an in-process fake
  that behaves as Navidrome does (`test/fake-subsonic.ts`).
- **Gonic is expected to work.** The fake has a `gonic` flavour for each place the research found
  it differs (`docs/research/subsonic-api.md`).
- **Other OpenSubsonic servers** (LMS, Ampache) may work and are untested.
- **Servers without OpenSubsonic** may work for reading, untested: the input needs only token
  authentication and JSON. The fake's `legacy` flavour is such a server. **The output refuses
  them** as misconfigured before it writes anything, because only an OpenSubsonic server promises
  the whole-library read it matches against.

**Not yet checked against a real server.** The read-only check against the home server's Navidrome
waits on #242, so the fixtures in `test/fixtures/` are written from the OpenSubsonic
specification's documented shapes, not recorded. Nothing here has contradicted the spec, because
nothing has been measured.

## How the plugin signs in

The connection holds the server URL, an optional username, one secret, and whether to verify the
TLS certificate (ADR-0035).

- **No username: the secret is an API key.** The plugin sends `apiKey` and no `u`. Navidrome makes
  a key under the user menu, "Players & API keys". A key is safer, since ultrasonics then never
  holds the password.
- **A username: the secret is that user's password.** Each request carries `u`, a fresh
  16-character salt `s`, and the token `t`, the MD5 of the password followed by the salt. The
  password itself (`p`) is never sent.
- **The method is never found by trying.** Before signing in, the plugin asks
  `getOpenSubsonicExtensions` without credentials. A blank username on a server that doesn't list
  `apiKeyAuthentication` is reported as misconfigured, and no sign-in is attempted.
- **A refused credential is tried once.** After Subsonic error 40 or 44 the run stops with
  `invalid-credentials`. Nothing retries and the other method is never tried, because Navidrome
  refuses every sign-in, correct ones included, after five failures in 20 seconds from one address.
  "Test connection" costs one signed-in request, a `ping`.
- **Credentials stay out of URLs where the server allows.** On a server that lists `formPost`,
  every signed-in request is a form `POST`, reads included. Otherwise requests are `GET`s, and the
  salt and token travel in the query string, so use HTTPS.
- No log line or error message holds the key, the password, a token or a salt.

Errors 41 to 43 mean the server doesn't take this kind of credential for this user, and are
reported as misconfigured with which one to enter instead.

## The server URL

The server URL may be any `http` or `https` address, including private, loopback and LAN ones,
since a self-hosted server usually lives on the LAN (#168).

- **A path is kept**, so a server behind a reverse proxy at `https://example.net/music` is called
  at `https://example.net/music/rest/<endpoint>.view`. A query or fragment is dropped.
- **A redirect is refused**, without naming where it pointed: following one would hand the
  credentials on. Enter the address the server answers on.
- **What answers is untrusted.** The client reads at most 64 MiB of any response body
  (`maxResponseBytes`), then fails the request. Its error messages give the server URL's origin,
  the endpoint and the HTTP status or Subsonic error code, and nothing else from the response: an
  answer that isn't a Subsonic response gets one message whatever it held.
- Every request has a 30-second timeout, and requests are made one at a time.

The hosted tier must block internal addresses for user-supplied service URLs before it ships
(#135).

## Which playlists the input reads

- **Whatever the server lists for the connected user**: their own playlists and other users'
  public ones, smart playlists included. `getPlaylists` is asked once.
- **Names are filtered before any songs are read** (#15), with the shared name filter: `*` and `?`
  wildcards, case ignored, against the whole name.
- **`all`** reads every listed playlist in the server's order, less those `exclude` matches.
- **`chosen`** reads each pattern's matches in the order the patterns are given. A playlist two
  patterns match is read once, at the first. A pattern that matches nothing is warned about. A
  pattern without a wildcard that matches several playlists reads each of them, with a warning.
- **Each playlist** is emitted with its `name`, its comment as `description` (none when blank), its
  id in this server's ID space, and its songs in the server's order. A playlist with no songs is
  emitted with none.
- **Skipped:** a directory or an entry with no title, with one warning per playlist; and a playlist
  deleted between the list and the read (Subsonic error 70), with a warning. Any other failure
  fails the run.

## What a song carries

| Song field | From |
|---|---|
| `title` | `title` |
| `artists` | the names in `artists[]` when the server sends any, else `artist` as one entry, else none |
| `album` | `album` |
| `durationMs` | `duration`, which is whole seconds |
| `date` | `year` |
| `isrc` | the first entry of `isrc[]` that is a valid ISRC |
| `explicit` | `true` for `explicitStatus: "explicit"`, `false` for `"clean"`, absent otherwise |
| `id` | the server's song id in this server's ID space, and `musicbrainz` when `musicBrainzId` is a UUID |

`location` is never set: the server's `path` is relative to its own library, so it is no file
anyone else can open. Navidrome appends a subtitle or album version to titles by default
(`Song (Live)`), and the plugin passes titles on as it gets them.

**The ID space** is `subsonic:<server key>`. The API gives a server no identifier, so the key is
the first 16 hex characters of the SHA-256 of `<host>:<port><path>`: the host in lower case, the
port given or the scheme's default, the path without a trailing slash. The scheme is left out, so
`http` and `https` to the same address share a key. Changing the server's address changes the key,
and ids emitted before then stop matching exactly.

## Which playlist the output writes to

Only playlists the connected user can write are ever targets: not `readonly`, and owned by that
user. The user's name is the connection's, or with an API key the one `tokenInfo` gives, and is
compared without regard to case. A smart playlist and another user's playlist are never written
to. Gonic sends no `readonly` and answers a write to someone else's playlist with success while
doing nothing, so the owner check is the plugin's own. When the server can't say who the user is,
or a playlist has no owner, `readonly` alone decides.

Each source playlist is written to the first of these that exists:

1. **Its own playlist on this server**, when it carries an id in this server's ID space: a
   playlist read from the server is written back to itself, whatever it is now called.
2. **The playlist this applet linked it to.** A link is recorded whenever a playlist is targeted
   or created, so a rename on either side keeps writing to the same one. A link to a playlist
   that is gone or can no longer be written is dropped.
3. **The writable playlist with exactly its name**, after trimming, case included. A playlist
   linked to another source playlist of this applet, or already written this run, doesn't count.
   Two or more with the name skip the source playlist as `ambiguous-playlist`. None creates one.

Two unlinked source playlists that share a name each get their own playlist, and the log warns
that the name is now shared. Links are kept per applet in
`playlist-links/applet-<appletId>.json` in the plugin's config directory, under the source
playlist's id in the ID space that sorts first. A source playlist with no id is found by name
every run.

## What `append` and `update` do

The song ids written are the matched songs, each once, in source order.

- **A missing playlist** is created with the source's name. Its comment is set from the source's
  description in one further request, and only then: a comment edited on the server survives
  later runs. A created playlist gets the server's default visibility.
- **`append`** (the default) reads what the playlist holds and adds only the tracks it doesn't,
  at the end. When there are none, no write is sent.
- **`update`** replaces the playlist's songs in one request, so it ends holding exactly the
  matched tracks in source order, and tracks that aren't in the source are removed. The request
  never names the playlist and never goes without a song: Navidrome keeps a playlist sent no
  songs and Gonic empties it, and Gonic would rename it. A playlist with no matches is skipped
  before any request, so `update` can't empty a playlist.
- **Long playlists go in batches** (`batchSizes`): 10,000 song ids a request by form `POST`, or
  100 a request in a `GET`'s URL on a server without `formPost`. The first batch creates or
  replaces, and the rest are added in order. A failure on a later batch leaves the playlist
  holding the first part, reports it `failed`, and the next run completes it.
- **Every write is read back once.** A matched song the server didn't keep is reported as
  unmatched, with a warning, and the playlist is still `written`.

A Subsonic error or an HTTP error on one playlist reports that playlist `failed` and the output
moves on. A refused credential (error 40 or 44) stops the run at once.

## Matching, and what it costs

The server is a file library, not a catalogue. **A song the library doesn't hold is unmatched,
never an error**, and never changes how a run ends. A playlist where nothing matched is skipped
as `no-matches`, and nothing is created for it.

`search3` can't look up an ISRC or filter by artist, so the output reads the whole library once
per call and matches locally. Every song goes into the shared matcher's index (ADR-0032), which
picks each source song's track: on this server's own id, a shared ISRC or a shared MusicBrainz
recording id first, else on title, artist, album and length. The plugin has no threshold of its
own. A track a playlist names twice is written once, and the repeats are reported as unmatched.

- **Requests:** one per 500 songs plus one, so 21 for 10,000 songs and 201 for 100,000, whatever
  the number of playlists. Nothing is kept between runs, because a retag changes a song's id.
- **The read ends** at a page with no song it hasn't seen, and advances by what each page held,
  so a server that caps the page size is still read in full.
- **Ceiling: 250,000 songs** (`maxLibrarySongs`). Before the first page the output asks
  `getScanStatus` how many songs the server holds, and refuses a library past the ceiling there,
  naming both counts, with nothing read or written. A server that doesn't give a count is read
  anyway, and the read itself throws once it passes the ceiling, still before any write.
- **Measured** by hand on Linux under the container's 1 GiB limit, 2026-12-06 (Bun 1.4.2, the
  fake in its own container; #306 has every figure). The container's peak for the whole output
  call, which matched and wrote a 1,000-song playlist, against a library of fully tagged songs:

  | Songs   | Peak        | Whole call |
  | ------- | ----------- | ---------- |
  | 100,000 | 347–350 MiB | 2.1–2.3 s  |
  | 250,000 | 635–652 MiB | 6.5–6.9 s  |
  | 300,000 | 775 MiB     | 8.5 s      |
  | 500,000 | 899 MiB     | 32.5 s     |

  The last two were measured with the ceiling raised. Spec #256 set it at 500,000, which leaves
  the server and the other three workers almost nothing of the 1 GiB. 250,000 leaves them about
  370 MiB; the idle server takes 45 MiB. Two outputs reading libraries near the ceiling at once
  would still pass the limit, and the container would restart (ADR-0031).
  The library holds about 1,100 bytes a song once indexed, and the peak is about twice that, from
  the responses not yet collected. A real server adds its own time per request.
- **To measure again**, run the fake in one container and the script in another that shares its
  network, under the limit, from the repo root:

  ```sh
  docker run -d --name fake -v "$PWD":/w -w /w/packages/plugins/subsonic oven/bun:1.4.2-slim \
    bun scripts/measure-library-read.ts --serve 250000
  docker run --rm --memory 1g --network container:fake -v "$PWD":/w \
    -w /w/packages/plugins/subsonic oven/bun:1.4.2-slim \
    bun scripts/measure-library-read.ts --server "$(docker logs fake | head -1)" 250000
  docker rm -f fake
  ```

  The fake adds six songs of its own, so `249994` makes a library of exactly 250,000. Wait for
  the first container to print its URL before starting the second.

## Not yet checked against a real server

The output has run only against the fake. Four points wait for the live check on the home
server's Navidrome (`docs/reference/live-checks.md`), since each needs a server that can be
written to:

- what Navidrome does with a song id it doesn't know. The read-back reports the truth either way;
- whether Navidrome overwrites an API edit to a playlist it imported from an `.m3u` file at its
  next scan;
- whether Gonic's playlist id changes when a playlist is renamed there. A link to an id that is
  gone falls back to the name;
- the URL length a server without `formPost` accepts. 100 ids a request is about 4 kB.

One more needs only a read: whether `getScanStatus`'s `count` is the number of songs on Navidrome
and Gonic, as the API's documentation leaves open. If it counts more than songs, the ceiling
refuses a library a little early; if it is missing, the read's own count stands in.
