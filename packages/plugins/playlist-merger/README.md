# Playlist merger

Combines playlists that share a name into one. Use it when two inputs read the same playlist from
different services, so that the output gets that playlist once, with every song.

## Modifier

Playlists whose names match, ignoring case and any spaces at either end, become one playlist. It
takes the first playlist's place and name, and its songs in their order. Each later playlist only
adds the songs the earlier ones don't already hold, and the same song from two services counts as
one: it's recognised by a shared ISRC or ID, or failing that by its title, artists, album and
length. A song that appears twice in the same playlist keeps both entries, though. It's only
repeats across playlists that get dropped.

The merged playlist keeps the IDs the playlists have on each service, and if two of them have
different IDs on the same service, the first one is kept and the log warns you. It also keeps the
first description it finds.

A playlist with no namesake passes through unchanged. For each merged playlist, the run's log tells
you how many playlists went in and how many songs were dropped as duplicates.

## Coming from v1

An applet that used v1's `playlist merger` is imported, minus its fuzzy ratio settings, because v2
doesn't have match thresholds and decides which songs are the same with its own matcher. The import
report mentions this once.
