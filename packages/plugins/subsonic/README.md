# Subsonic

The `subsonic` plugin reads playlists from a Subsonic-compatible server such as Navidrome. Its
contract is spec #256. The output that writes playlists is ticket #258, so until that lands the
plugin has `inputs` only. This file records the rules a user can see that the settings don't
explain.

## Which servers

- **Navidrome is the supported and tested server.** Every test runs against an in-process fake
  that behaves as Navidrome does (`test/fake-subsonic.ts`).
- **Gonic is expected to work.** The fake has a `gonic` flavour for each place the research found
  it differs (`docs/research/subsonic-api.md`).
- **Other OpenSubsonic servers** (LMS, Ampache) may work and are untested.
- **Servers without OpenSubsonic** may work for reading, untested: the input needs only token
  authentication and JSON. The fake's `legacy` flavour is such a server.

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
