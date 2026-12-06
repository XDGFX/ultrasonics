# Last.fm

Reads anyone's public listening history from Last.fm, and makes playlists of songs similar to
yours. Powered by AudioScrobbler.

You need a Last.fm account and an API key of your own: see [Connecting](#connecting). Last.fm's API
terms require an active Pro subscription on the account that holds the key, for anything but
scrobbling. This plugin only reads, and never scrobbles.

## Connecting

The plugin uses your own Last.fm API key. It never asks for your password, and it needs no
sign-in: everything it reads is public.

1. Sign in to Last.fm and open [last.fm/api/account/create](https://www.last.fm/api/account/create).
2. Fill in the form. Any application name will do.
3. Last.fm shows an **API key** and a **shared secret**. Copy the API key, which is 32 characters
   of `0`–`9` and `a`–`f`. The plugin never needs the shared secret.
4. In ultrasonics, open **settings**, choose `lastfm` under **services:**, paste the key and press
   **test and save**. ultrasonics asks Last.fm one question with it before saving.

Last.fm's API terms require an active Pro subscription on the account that holds the key, for
anything but scrobbling. That is between you and Last.fm: ultrasonics doesn't check it.

The key is stored encrypted, and once saved it is never shown again. One key serves every applet.

## Input

The input reads one user's listening as one playlist. The user can be you or anyone whose profile
is public: each applet names its own.

- **loved tracks**: the tracks the user has loved, newest first.
- **top tracks**: their most played tracks over a period, in rank order.
- **recent tracks**: what they scrobbled in a window, each track once, most recent first. The
  window ends now or some time ago, and lasts a day up to a year: **ending** `1m` and **span**
  `7d` reads the week that ended a month ago.

The **song limit** caps how many songs are read, at most 1,000. Each song carries its title and
artist, and its album or length where Last.fm gives one. Tracks with no title are skipped, and the
log counts them.

The songs come out as one playlist, named by **playlist name**.

## Modifier

The modifier makes, from each playlist it receives, a new playlist of songs Last.fm says are
similar:

- **Which songs it asks about.** Up to **songs to ask about** of the playlist's songs, spread
  evenly through it, so the same playlist asks about the same songs every run. Songs with no
  artist are passed over. Each song asked about is one request to Last.fm, unless it was asked
  about in the last seven days.
- **Which songs it adds.** Last.fm's answers are ranked by how alike it says each track is to the
  songs asked about, added up across them. The modifier takes the best, up to **similar songs**,
  leaving out any the playlist already holds and any it has already taken.
- **What comes out.** Only the new playlists. The playlists they were made from don't go on,
  unless **keep the playlist's own songs** is on, which puts the playlist's songs first in the new
  one. Each new playlist is named by **playlist name**, where `*` stands for the source playlist's
  name: `* (similar)` makes `Gym (similar)` from `Gym`.
- **Its own playlists.** A playlist whose name the modifier would have given it, such as
  `Gym (similar)`, is left out, so running it twice doesn't make `Gym (similar) (similar)`.
- **Nothing to make.** A playlist where no song has an artist, or where Last.fm knows none of the
  songs asked about, makes no playlist, and the log says why.

**Answers are kept** for seven days in the plugin's data in the config directory, for up to 5,000
songs, so running the modifier again over the same playlists costs few requests. The log says, for
each playlist, how many songs were answered from what was kept, and ends with how many requests
the run made.

## Limits

- **Pace.** The plugin makes at most one request a second. When Last.fm says its rate limit has
  been reached, the plugin waits 10 seconds and tries again, up to three times a request and two
  minutes in all per run. Past that the run fails.
- **The modifier's ceiling.** A run of the modifier makes at most 250 requests, across all its
  playlists. Past that, only songs whose answers are kept are answered, and the log says how many
  went unasked. Last.fm's terms allow
  50,000 requests a month: a run a day stays well inside them, but a schedule that runs the
  modifier every hour may not.
- **A username Last.fm doesn't know** fails the input's run.

## Coming from v1

An applet that used v1's `lastfm` input is imported with its selection, song limit, period or
window, and playlist title. v1 kept one username for the whole install, which is copied onto every
imported applet, since v2 asks each applet whose listening to read.

v1's key belonged to v1's sign-in service, which has shut down, so the import report asks you for
an API key of your own: follow [Connecting](#connecting). A setting v2 can't read, such as a song
limit that isn't a whole number, takes the default, and the report names it.
