# Subsonic

Reads and writes playlists on your own music server, if it speaks the Subsonic API. Navidrome,
Gonic and others do.

The plugin is built and tested for Navidrome, and Gonic is expected to work. Other servers that
support OpenSubsonic, such as LMS and Ampache, may work but haven't been tried. A server without
OpenSubsonic may work for reading, but the output refuses it before writing anything, because only
an OpenSubsonic server promises the full read of the library that the output matches songs against.

## Connecting

In ultrasonics, open **settings**, choose `subsonic` under **services:**, fill in the form and press
**test and save**. The test signs in once and asks the server to answer.

**Server URL.** This is the server's address, with its port and any path it's served under:
`http://192.168.1.10:4533` for Navidrome's usual port, or `https://example.net/music` behind a
reverse proxy. Use an address the ultrasonics container can reach, and one on your own network
works fine. If the server answers with a redirect, the connection is refused, because following it
would hand your credentials on. Enter the address the server answers on directly. If the server
uses a self-signed certificate over `https`, turn off **Verify the TLS certificate**.

You sign in with an API key, or with a username and password. For an API key, leave **Username**
blank and put the key in **API key or password**. It's the safer choice, since ultrasonics then
never holds your password. In Navidrome, make one from the user menu, under
**Players & API keys**. If your server doesn't take API keys, the test will tell you. For a password, fill in
**Username** too. The password itself is never sent, because each request carries a one-off token
made from it instead.

The key or password is stored encrypted, and once it's saved you'll never see it again.

A refused key or password stops the run straight away, and nothing is retried. Navidrome locks out
every sign-in, even a correct one, after five failures in 20 seconds from one address, so retrying
would only make that worse. Check what you entered, then press **test and save** again.

Over plain `http`, a server without OpenSubsonic's form posts receives the sign-in token in the
address of every request, so prefer `https` for a server you reach over a network you don't trust.

## Input

Choose what to read under **source**:

- **all my playlists**: every playlist the server lists for you, in the server's order. That
  includes other users' public playlists and smart playlists. **leave out** skips playlists by
  name.
- **playlists i choose**: the playlists your patterns match, in the order of the patterns. If two
  patterns match the same playlist, it's read once, at the first. The log warns you about a pattern
  that matches nothing, and about a pattern with no wildcard that matches several playlists, which
  then all get read.

Both settings use [the name filter](/plugins/#name-filter), and the names are matched before any
songs are read.

Each playlist keeps its name, its ID on this server, and its comment as the description. Each song
carries its title, artists, album, length, year, ISRC, whether it's explicit, its MusicBrainz ID
and its ID on this server, where the server gives them. By default, Navidrome adds a version or
subtitle to some titles, such as `Song (Live)`, and the plugin passes titles on as it gets them.

Entries with no title are skipped with a warning, summed up once per playlist. So is a playlist
that gets deleted while the run is reading it.

## Output

The output writes each playlist it receives to a playlist on your server. It only ever writes to
playlists you own and can change, never to a smart playlist or another user's. For each source
playlist it uses the first of these that exists:

1. Its own playlist, if it was read from this server. It's written back to itself, whatever it's
   called now.
2. The playlist this applet wrote it to before, so renaming either one keeps it writing to the same
   playlist.
3. Your playlist with exactly its name, case included, ignoring spaces at either end. If two or more
   have that name, the playlist is skipped, since the output can't tell which one is meant.
4. A new playlist with its name. Its comment is set from the source's description once, when it's
   created, so a comment you edit on the server stays.

Two source playlists with the same name, neither written before, each get their own
playlist, and the log warns that two playlists now share the name.

**Existing playlists:**

- **append**, the default, adds the matched songs the playlist doesn't already hold to the end. If
  there aren't any, nothing is sent.
- **update** makes the playlist hold exactly the matched songs, in the source's order, and removes
  the rest. A playlist with no matches is skipped first, so **update** never empties one.

After each write, the output reads the playlist back, and a matched song the server didn't keep is
reported as unmatched, with a warning.

Your server holds your files, not a whole catalogue, so a song you don't have is unmatched, never an
error. The output reads your whole library once per run, then matches each song on this server's
own ID, a shared ISRC or MusicBrainz ID, or failing those its title, artists, album and length. If
two songs in one playlist both match the same song, it's written once.

If a playlist has no matched songs, it's skipped and nothing is created for it.

## Limits

Reading the library takes one request per 500 songs, on every run. The output holds at most
250,000 songs in memory, and it refuses a larger library with a message giving both counts and
writes nothing. Two outputs reading libraries near that size at the same time can still go past the
container's memory limit, which restarts it.

Long playlists are written in parts. If a later part fails, the playlist holds the first part and
is reported as failed, and the next run completes it.

A refusal from the server fails only that playlist, and the output moves on.

The server's address goes into the IDs of the songs and playlists read from it, so if the address's
host, port or path changes, playlists are found by name again and songs are matched afresh. A URL
with no port counts as port 80 for `http` and 443 for `https`, which means moving from `http://` to
`https://` without writing a port is one of those changes.

As seen against Navidrome 0.65.0 on 2026-12-06, it ignores a song ID it doesn't know and still
answers `ok`, and the song count it reports counts songs only, not folders or albums.

Some things haven't been seen against a real server yet. Until they have, these are unknown:

- whether Navidrome, at its next scan, overwrites a change ultrasonics made to a playlist it
  imported from an `.m3u` file
- whether Gonic gives a playlist a new ID when it's renamed (if it does, the playlist is found by
  name instead)
- how long an address a server without OpenSubsonic's form posts accepts. Each request carries up
  to 100 song IDs, about 4 kB
- whether the song count Gonic reports counts only songs. If it counts more, a library a little
  under 250,000 songs may be refused.
