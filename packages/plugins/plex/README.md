# Plex

Reads playlists from your Plex Media Server and writes playlists to it. It talks to the server
through Plex's own interface, so ultrasonics doesn't need to see your music files.

## Connecting

The plugin needs your server's address and a Plex token for an account that can edit playlists on
it. In ultrasonics, open **settings**, choose `plex` under **services:**, fill in the form and
press **test and save**, which asks your server one question with them before saving.

**Server URL.** Your Plex Media Server's address with its port, which is `32400` unless you changed
it: `http://192.168.1.10:32400`, for example. Use an address the ultrasonics container can reach.
Any `http` or `https` address works, including one on your own network.

- If the server answers with a redirect, the connection is refused: enter the address the server
  answers on directly.
- If your server uses a self-signed certificate over `https`, turn off **Verify the TLS
  certificate**.

**Plex token.** Plex's own help page,
[Finding an authentication token](https://support.plex.tv/articles/204059436-finding-an-authentication-token-x-plex-token/),
shows how to find it. In short: sign in to Plex Web, open **Get Info** on any item in your library,
choose **View XML**, and copy the value after `X-Plex-Token=` in the address of the page that
opens.

The token is stored encrypted, and once saved it is never shown again. If Plex later refuses it,
runs fail with a message saying so: enter a new token in the same place.

## Input

Choose what to read under **source**:

- **all my playlists**: every audio playlist on the server, smart playlists included, in Plex's
  order. **leave out** skips playlists by name.
- **playlists i choose**: the playlists your patterns match, in the order of the patterns. A
  playlist two patterns match is read once, at the first. The log warns about a pattern that
  matches nothing, and about a pattern with no wildcard that matches several playlists, which are
  then all read.

Both settings use [the name filter](/plugins/#name-filter), and the names are matched before any
songs are read. Video and photo playlists are never read.

Each playlist keeps its title, its summary as a description, and its Plex ID. Each song carries its
title, artist, album, length and its Plex ID on this server.

**Skipped, with a warning:** items that aren't tracks or have no title, summed up once per
playlist; and a playlist deleted while the run was reading.

## Output

The output writes each playlist it receives to a playlist in one music library on your server.

**Which library.** Leave **Library** blank on a server with one music library. With several, give
the library's title, in any case, or its section number. If it can't be found, the run fails with a
message listing your music libraries.

**Which Plex playlist.** Only ordinary audio playlists are written to, never smart, video or photo
ones. For each source playlist, the first of these that exists:

1. the Plex playlist this applet wrote it to before, so renaming either one keeps writing to the
   same playlist. The Plex playlist keeps the title it has;
2. the audio playlist with exactly its name. Two or more with that name and the playlist is
   skipped, since the output can't tell which is meant;
3. a new playlist with its name.

A Plex playlist this applet already writes another source playlist to, or wrote earlier in the same
run, is never taken by name. So two source playlists with the same name, neither written before,
each get their own Plex playlist, and the log warns that two Plex playlists now share the title.
From then on each keeps to its own. If the Plex playlist an applet wrote to is deleted, the source
playlist is found by name again.

**Existing playlists:**

- **append**, the default, adds the matched tracks the playlist doesn't already hold, at the end.
- **update** makes the playlist hold exactly the matched tracks, in the source's order, removing
  the rest.

**Matching.** A song read from this Plex server is written as the same track. Any other song is
searched for in the library by its title, and ultrasonics' matcher picks the best result or none,
comparing title, artists, album and length. Songs from local playlist files with no artist can
still match. A song with no match is listed as unmatched in the run, and the log says how many of
each playlist's songs matched.

A playlist with no matched songs is skipped, and nothing is created for it.

## Limits

- **A source playlist with no ID**, such as one read from a local playlist file, can't be
  remembered, so it is found by name every run. Two of those with the same name each get a Plex
  playlist on the first run, and are skipped from then on until you rename or delete one of the two
  Plex playlists.
- **If the record of what each applet wrote to can't be read**, it starts afresh with a warning,
  and every playlist is found by name for that run.
- **One failure per playlist.** A refusal from Plex fails that playlist only, and the output moves
  on. An unreachable server or a refused token fails the whole run.

## Coming from v1

v1's Plex connection is carried over: its server URL, token and certificate setting are imported,
so you don't retype them.

- **An input** without a filter is imported as **all my playlists**. v1's filter was a regular
  expression: where it can be written as a name filter, it becomes **playlists i choose** with that
  filter; where it can't, it is kept as written and listed in the import report for you to edit.
  Some v1 releases matched the filter from the start of a title and others anywhere in it; if your
  install ran both, the report shows the pattern for each so you can choose.
- **An output** keeps its library and its append or update choice. v1's legacy Plex output always
  replaced a playlist's tracks, so it is imported as **update**.
- **The legacy plugin's music folder settings** are dropped, because v2 adds tracks through Plex
  itself. The report says so.
- v1's fuzzy ratio is dropped, since v2 has no match thresholds.
