# Plex

Reads playlists from your Plex Media Server and writes playlists to it. It talks to the server
through Plex's own interface, so ultrasonics doesn't need to see your music files.

## Connecting

The plugin needs your server's address, and a Plex token for an account that can edit playlists on
it. In ultrasonics, open **settings**, choose `plex` under **services:**, fill in the form and
press **test and save**. That asks your server one question with those details before anything is
saved.

**Server URL.** This is your Plex Media Server's address with its port, which is `32400` unless
you've changed it: `http://192.168.1.10:32400`, for example. Use an address the ultrasonics
container can reach, which can be any `http` or `https` address, including one on your own network. If
the server answers with a redirect, the connection is refused, and you need to enter the address
the server answers on directly. If your server uses a self-signed certificate over `https`, turn
off **Verify the TLS certificate**.

**Plex token.** Plex's own help page,
[Finding an authentication token](https://support.plex.tv/articles/204059436-finding-an-authentication-token-x-plex-token/),
shows how to find it. In short, sign in to Plex Web, open **Get Info** on any item in your library,
choose **View XML**, and copy the value after `X-Plex-Token=` in the address of the page that
opens.

The token is stored encrypted, and once it's saved you'll never see it again. If Plex refuses it
later on, runs fail with a message saying so. Enter a new token in the same place.

## Input

Choose what to read under **source**:

- **all my playlists**: every audio playlist on the server, smart playlists included, in Plex's
  order. **leave out** skips playlists by name.
- **playlists i choose**: the playlists your patterns match, in the order of the patterns. If two
  patterns match the same playlist, it's read once, at the first. The log warns you about a pattern
  that matches nothing, and about a pattern with no wildcard that matches several playlists, which
  then all get read.

Both settings use [the name filter](/plugins/#name-filter), and the names are matched before any
songs are read. Video and photo playlists are never read.

Each playlist keeps its title, its Plex ID, and its summary as the description. Each song carries
its title, artist, album and length, along with its Plex ID on this server.

Items that aren't tracks or have no title are skipped with a warning, summed up once per playlist.
So is a playlist that gets deleted while the run is reading it.

## Output

The output writes each playlist it receives to a playlist in one music library on your server.

Leave **Library** blank if the server has one music library. If it has several, give the library's
title, in any case, or its section number. When it can't be found, the run fails with a message
listing your music libraries.

The output only ever writes to ordinary audio playlists, never to smart, video or photo ones. For
each source playlist it uses the first of these that exists:

1. The Plex playlist this applet wrote it to before, so renaming either one keeps it writing to the
   same playlist. The Plex playlist keeps the title it has.
2. The audio playlist with exactly its name. If two or more have that name, the playlist is
   skipped, since the output can't tell which one is meant.
3. A new playlist with its name.

The output never takes a Plex playlist by name if this applet already writes another source
playlist to it, or wrote to it earlier in the same run. That means two source playlists with the
same name, neither written before, each get their own Plex playlist, and the log warns
that two Plex playlists now share the title. From then on, each one keeps to its own. If the Plex
playlist an applet wrote to is deleted, the source playlist is found by name again.

**Existing playlists:**

- **append**, the default, adds the matched tracks the playlist doesn't already hold to the end.
- **update** makes the playlist hold exactly the matched tracks, in the source's order, and removes
  the rest.

A song read from this Plex server is written as the same track. Any other song is searched for in
the library by its title, and ultrasonics' matcher compares title, artists, album and length to
pick the best result, or none. Songs from local playlist files with no artist can still match. A
song with no match is listed as unmatched in the run, and the log tells you how many of each
playlist's songs matched.

If a playlist has no matched songs, it's skipped and nothing is created for it.

## Limits

A source playlist with no ID, such as one read from a local playlist file, can't be remembered, so
it's found by name on every run. If two of those have the same name, each gets a Plex playlist on
the first run, and both are skipped from then on until you rename or delete one of the two Plex
playlists.

If the record of what each applet wrote to can't be read, it starts afresh with a warning and every
playlist is found by name for that run.

A refusal from Plex fails only that playlist and the output moves on, but an unreachable server or
a refused token fails the whole run.

## Coming from v1

Your v1 Plex connection carries over. Its server URL, token and certificate setting are imported,
so you don't have to retype them.

An input without a filter is imported as **all my playlists**. v1's filter was a regular
expression. Where it can be written as a name filter, it becomes **playlists i choose** with that
filter, and where it can't, it's kept as written and listed in the import report for you to edit.
Some v1 releases matched the filter from the start of a title and others anywhere in it. If your
install ran both, the report shows the pattern for each so you can choose.

An output keeps its library and its append or update choice. v1's legacy Plex output always
replaced a playlist's tracks, so it's imported as **update**.

The legacy plugin's music folder settings aren't carried over, because v2 adds tracks through Plex
itself. You'll see that noted in the import report. v1's fuzzy ratio is dropped as well, since v2 has no match thresholds.
