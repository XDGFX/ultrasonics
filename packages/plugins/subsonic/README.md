# Subsonic

Reads and writes playlists on your own music server, if it speaks the Subsonic API: Navidrome,
Gonic and others.

Which servers work:

- Navidrome is the server the plugin is built and tested for.
- Gonic is expected to work.
- Other servers that support OpenSubsonic, such as LMS and Ampache, may work but haven't been
  tried.
- A server without OpenSubsonic may work for reading, but the output won't write to it.

## Connecting

In ultrasonics, open **settings**, choose `subsonic` under **services:**, fill in the form and press
**test and save**. The test signs in once to check the details.

- **Server URL**: the server's address, with its port and any path it's served under, such as
  `http://192.168.1.10:4533` for Navidrome's usual port, or `https://example.net/music` behind a
  reverse proxy. It must be reachable from wherever ultrasonics runs. If the server answers with a
  redirect, the connection is refused: enter the address it answers on directly.
- **Verify the TLS certificate**: turn this off if the server uses a self-signed certificate over
  `https`.

To sign in, use an API key, or a username and password:

- **API key** (safer, since ultrasonics never holds your password): leave **Username** blank and put
  the key in **API key or password**. In Navidrome, make one from the user menu, under **Players &
  API keys**. If your server doesn't take API keys, the test says so.
- **Password**: fill in **Username** too.

The key or password is stored encrypted and never shown again.

**A refused key or password** stops the run at once, and isn't tried again within it: Navidrome
locks out every sign-in, even a correct one, after five failures in 20 seconds from one address. A
scheduled or webhook-started run that wrote nothing is retried once, 5 minutes later, well outside
that window. Check what you entered, then press **test and save** again.

Prefer `https` for a server you reach over a network you don't trust. Over plain `http`, a server
without OpenSubsonic's form posts receives, in the address of every request, the API key itself or,
with a password, a sign-in token made from it.

## Input

Choose what to read under **source**:

- **all my playlists**: every playlist the server lists for you, including other users' public
  playlists and smart playlists. **leave out** skips playlists by name.
- **playlists i choose**: the playlists your patterns match, in the order of the patterns.

Both use [the name filter](/plugins/#name-filter). The log warns about a pattern that matches
nothing, and about one with no wildcard that matches several playlists (all of them are read).

Each playlist keeps its name, its comment as a description, and its ID on this server. Each song
carries whatever the server gives of its title, artists, album, length, year, ISRC, whether it's
explicit, MusicBrainz ID and ID on this server. Navidrome adds a version or subtitle to some titles
by default, such as `Song (Live)`, and the plugin passes titles on as it gets them.

These are skipped with a warning:

- entries with no title;
- a playlist deleted while the run was reading it.

## Output

Only playlists you own and can change are written to, never a smart playlist or another user's.
For each playlist it receives, the output writes to the first of these that exists:

1. the playlist it was read from, if it came from this server, whatever it's called now;
2. the playlist this applet wrote it to last time, even if you've renamed either since;
3. your playlist with exactly the same name, case included (if there's more than one, the playlist
   is skipped);
4. a new playlist with its name. Its comment is set from the source's description when it's
   created, so a comment you edit on the server stays.

**existing playlists**:

- **append** (the default) adds the matched songs the playlist doesn't already have, at the end.
- **update** makes the playlist hold exactly the matched songs, in the source's order.

A matched song the server didn't keep is reported as unmatched.

**Matching.** Your server holds your files, not a whole catalogue, so a song you don't have is
unmatched, not an error. Each run, the output reads your whole library once, then matches each song
by this server's own ID, a shared ISRC or MusicBrainz ID, or else its title, artists, album and
length. A playlist with no matches is skipped, and nothing is created for it, so **update** never
empties a playlist.

## Limits

- **Large libraries.** Reading the library takes one request per 500 songs, every run. The output
  refuses a library of more than 250,000 songs and writes nothing. Two outputs reading libraries
  near that size at once can still pass a Docker container's memory limit, which restarts it. That
  limit doesn't apply to the app.
- **Long playlists** are written in parts. If a later part fails, the playlist keeps the parts
  already written and is reported as failed. The next run finishes it.
- **One failure per playlist.** If the server refuses a playlist, only that playlist fails and the
  output moves on.
- **Changing the server's address** (its host, port or path) means playlists are found by name
  again and songs are matched afresh. Moving from `http://` to `https://` without writing a port
  counts as a change.
- **Still unknown:**
  - whether Navidrome overwrites a change ultrasonics made to a playlist it imported from an `.m3u`
    file, at its next scan;
  - whether Gonic gives a playlist a new ID when it's renamed. If it does, the playlist is found by
    name instead.
