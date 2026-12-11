# Plex

Reads playlists from your Plex Media Server and writes playlists to it. It works through Plex
itself, so ultrasonics doesn't need to see your music files.

## Connecting

You need your server's address and a Plex token for an account that can edit playlists on it. In
ultrasonics, open **settings**, choose `plex` under **services:**, fill in the form and press
**test and save**. ultrasonics checks them with your server before saving.

- **Server URL**: the server's address and port (`32400` unless you changed it), such as
  `http://192.168.1.10:32400`. It must be reachable from the machine running ultrasonics. In the
  app, a Plex server on the same computer is `http://127.0.0.1:32400`. In Docker, `localhost` is
  the container, not your computer. If the server answers with a redirect, the connection is
  refused: enter the address it answers on directly.
- **Plex token**: Plex's help page,
  [Finding an authentication token](https://support.plex.tv/articles/204059436-finding-an-authentication-token-x-plex-token/),
  shows how to find it. In short: sign in to Plex Web, open **Get Info** on any item in your
  library, choose **View XML**, and copy the value after `X-Plex-Token=` in the address of the page
  that opens.
- **Verify the TLS certificate**: turn this off if your server uses a self-signed certificate over
  `https`.

The token is stored encrypted and never shown again. If Plex stops accepting it, runs fail and say
so: enter a new token in the same place.

## Input

Choose what to read under **source**:

- **all my playlists**: every audio playlist on the server, smart playlists included. **leave out**
  skips playlists by name.
- **playlists i choose**: the playlists your patterns match, in the order of the patterns.

Both use [the name filter](/plugins/#name-filter). The log warns about a pattern that matches
nothing, and about one with no wildcard that matches several playlists (all of them are read).
Video and photo playlists are never read.

Each playlist keeps its title, its summary as a description, and its Plex ID. Each song carries its
title, artist, album, length and Plex ID.

These are skipped with a warning:

- items that aren't tracks or have no title;
- a playlist deleted while the run was reading it.

## Output

Leave **Library** blank if the server has one music library. Otherwise, give its name or section
number. If ultrasonics can't find it, the run fails and lists the music libraries it did find.

Only ordinary audio playlists are written to, never smart playlists. For each playlist it receives,
the output:

1. writes to the Plex playlist this applet wrote it to last time, even if you've renamed either
   since;
2. otherwise, writes to the Plex playlist with exactly the same name, matching case (if there's
   more than one, the playlist is skipped). A Plex playlist already linked to another playlist, or
   written to earlier in the run, isn't taken;
3. otherwise, creates a new one.

**Existing playlists**:

- **append** (the default) adds the matched tracks the playlist doesn't already have, at the end.
- **update** makes the playlist hold exactly the matched tracks, in the source's order.

**Matching.** A song read from this Plex server is written as the same track if that track is in
the chosen library. Any other song is searched for in the library by its title, and ultrasonics' matcher picks the best result, if any.
Songs with no match are listed as unmatched in the run. A playlist with no matches is skipped, and
nothing is created for it.

## Limits

- **One failure per playlist.** If Plex refuses a playlist, only that playlist fails and the output
  moves on. A refused token fails the whole run, as does a server that can't be reached when the
  output starts. If the server stops answering part-way, each playlist it fails on fails, and the
  output moves on.
- **Playlists with no ID**, such as those read from a local playlist file, are found by name every
  run. Two of these with the same name each get a Plex playlist on the first run, then are skipped
  until you rename or delete one of the two Plex playlists.

## Coming from v1

v1's Plex connection is carried over (server URL, token and certificate setting), so you don't
retype it.

- **An input** without a filter becomes **all my playlists**. v1's filters were regular
  expressions: one that can be written as a name filter becomes **playlists i choose** with that
  filter; one that can't is kept as written and listed in the import report for you to edit.
- **An output** keeps its library and its append or update choice. v1's legacy Plex output always
  replaced a playlist's tracks, so it becomes **update**.
- **The legacy plugin's music folder settings** are dropped, because v2 adds tracks through Plex
  itself.
- v1's fuzzy ratio is dropped, since v2 has no match thresholds.
