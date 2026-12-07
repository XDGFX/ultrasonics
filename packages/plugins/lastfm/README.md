# Last.fm

This plugin reads anyone's public listening history from Last.fm, and makes playlists of songs
similar to yours. Powered by AudioScrobbler.

You need a Last.fm account and an API key of your own (see [Connecting](#connecting)). Last.fm's
API terms require an active Pro subscription on the account that holds the key, for anything but
scrobbling. This plugin only reads, and never scrobbles.

## Connecting

The plugin uses your own Last.fm API key. It never asks for your password, and you don't sign in,
because everything it reads is public.

1. Sign in to Last.fm and open [last.fm/api/account/create](https://www.last.fm/api/account/create).
2. Fill in the form. Any application name will do.
3. Last.fm shows an **API key** and a **shared secret**. Copy the API key, which is 32 characters
   of `0`–`9` and `a`–`f`. The plugin never needs the shared secret.
4. In ultrasonics, open **settings**, choose `lastfm` under **services:**, paste the key and press
   **test and save**. ultrasonics asks Last.fm one question with it before saving.

Last.fm's API terms require an active Pro subscription on the account that holds the key, for
anything but scrobbling. That's between you and Last.fm, and ultrasonics doesn't check it.

The key is stored encrypted and is never shown again once it's saved. One key serves every applet.

## Input

The input reads one user's listening as one playlist. Each applet names its own user, who can be
you or anyone whose profile is public.

- **loved tracks**: the tracks the user has loved, newest first.
- **top tracks**: their most played tracks over a period, in rank order.
- **recent tracks**: what they scrobbled in a window, each track once, most recent first. The
  window ends now or some time ago, and lasts anything from a day to a year. For example,
  **ending** `1m` and **span** `7d` reads the week that ended a month ago.

The **song limit** caps how many songs are read, at most 1,000. Each song carries its title and
artist, plus its album or length where Last.fm gives one. Tracks with no title are skipped, and the
log counts them. The songs come out as one playlist, named by **playlist name**.

## Modifier

From each playlist it receives, the modifier makes a new playlist of songs Last.fm says are similar.

It asks about up to **songs to ask about** of the playlist's songs, spread evenly through it, so the
same playlist asks about the same songs every run. Songs with no artist are passed over. Each song
it asks about is one request to Last.fm, unless that song was asked about in the last seven days.

Last.fm's answers are ranked by how alike it says each track is to the songs asked about, added up
across them. The modifier takes the best, up to **similar songs**, leaving out any the playlist
already holds and any it's already taken.

Only the new playlists come out. The playlists they were made from don't go on, unless
**keep the playlist's own songs** is on, which puts the playlist's songs first in the new one. Each
new playlist is named by **playlist name**, where `*` stands for the source playlist's name, so
`* (similar)` makes `Gym (similar)` from `Gym`. A playlist whose name the modifier would have given
it, such as `Gym (similar)`, is left out, so running it twice doesn't make
`Gym (similar) (similar)`.

A playlist makes nothing if none of its songs has an artist, or if Last.fm doesn't know any of the
songs it was asked about. The log tells you which.

Answers are kept for seven days in the plugin's data in the config directory, for up to 5,000
songs, so running the modifier again over the same playlists costs few requests. The log shows how many songs
in each playlist came from those kept answers, and finishes with the number of requests the run
made.

## Limits

The plugin makes at most one request a second. When Last.fm says its rate limit has been reached,
the plugin waits 10 seconds and tries again, up to three times for a request and two minutes in all
per run. Past that the run fails.

A run of the modifier makes at most 250 requests across all its playlists. Past that, it only
answers songs it already has kept answers for, and counts the rest in the log. Last.fm's terms allow
50,000 requests a month. A run a day stays well inside that, but a schedule that runs the modifier
every hour may not.

If Last.fm doesn't know the username, the input's run fails.

## Coming from v1

An applet that used v1's `lastfm` input is imported with its selection, song limit, period or
window, and playlist title. v1 kept one username for the whole install. Because v2 asks each applet
whose listening to read, that username is copied onto every imported applet.

v1's key belonged to v1's sign-in service, which has shut down, so the import report asks you for an
API key of your own, which you get by following [Connecting](#connecting). A setting v2 can't read,
such as a song limit that isn't a whole number, takes the default, and the report names it.
