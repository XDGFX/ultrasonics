# Last.fm

Reads anyone's public listening history from Last.fm, and makes playlists of songs similar to
yours. Powered by AudioScrobbler.

You need a Last.fm account and an API key of your own: see [Connecting](#connecting).

## Connecting

The plugin uses your own Last.fm API key. It never asks for your password, and it needs no
sign-in: everything it reads is public.

1. Sign in to Last.fm and open [last.fm/api/account/create](https://www.last.fm/api/account/create).
2. Fill in the form. Any application name will do.
3. Copy the **API key** Last.fm shows: 32 characters of `0`–`9` and `a`–`f`. You don't need the
   **shared secret**.
4. In ultrasonics, open **settings**, choose `lastfm` under **services:**, paste the key and press
   **test and save**. ultrasonics checks the key with Last.fm before saving it.

The key is stored encrypted and never shown again. One key serves every applet.

Last.fm's API terms require an active Pro subscription on the account that holds the key, for
anything but scrobbling. This plugin only reads, and never scrobbles. ultrasonics doesn't check
your subscription: that's between you and Last.fm.

## Input

The input reads one user's listening as one playlist. It can be you or anyone with a public
profile: each applet sets its own **Last.fm username**. Choose what to read:

- **loved tracks**: the tracks they've loved, newest first.
- **top tracks**: their most played tracks over a **period**, in rank order.
- **recent tracks**: what they scrobbled in a window, each track once, most recent first. **span**
  sets how long the window lasts, from a day to a year. **ending** sets when it ends, now or some
  time ago: **ending** `1m` and **span** `7d` reads the week that ended a month ago.

**song limit** caps how many songs are read, at most 1,000. Tracks with no title are skipped. The
playlist is named by **playlist name**.

## Modifier

From each playlist it receives, the modifier makes a new playlist of songs Last.fm says are
similar.

- **songs to ask about** sets how many of the playlist's songs Last.fm is asked about. They're
  spread evenly through the playlist, so the same playlist asks about the same songs every run.
  Songs with no artist are passed over.
- **similar songs** caps how many songs the new playlist gets. The modifier takes the ones Last.fm
  rates most alike across all the songs asked about, leaving out any the playlist already holds.
- **playlist name** names each new playlist. `*` stands for the source playlist's name, so
  `* (similar)` makes `Gym (similar)` from `Gym`.
- Only the new playlists go on to the rest of the applet. Turn on **keep the playlist's own songs**
  to put the source playlist's songs first in the new one.
- A playlist whose name **playlist name** could have given, such as `Gym (similar)`, is left out,
  so running it twice doesn't make `Gym (similar) (similar)`. Only the name is checked, ignoring
  case, so a playlist of your own called `Gym (similar)` is left out too.
- No playlist is made when no song has an artist, Last.fm knows none of the songs asked about,
  every similar song is already in the playlist, or the run used up its 250 requests before asking
  about any song. The log says why.

Last.fm's answers are kept for seven days, for up to 5,000 songs, so running the modifier again over
the same playlists makes few requests.

## Limits

- **One request a second** at most. If Last.fm still says it's going too fast, the plugin waits and
  tries again. If that keeps happening, the run fails.
- **250 requests per modifier run**, across all its playlists. Past that, only songs with kept
  answers are used, and the log says how many went unasked. Last.fm's terms allow 50,000 requests a
  month: a run a day stays well inside that, but running the modifier every hour may not.
- **A username Last.fm doesn't know** fails the input's run.

## Coming from v1

An applet that used v1's `lastfm` input is imported with its selection, song limit, period or
window, and playlist title. v1 had one username for the whole install, and it's copied onto every
imported applet.

v1's key belonged to v1's sign-in service, which has shut down, so the import report asks you for
an API key of your own: follow [Connecting](#connecting). A setting v2 can't read, such as a song
limit that isn't a whole number, takes the default, and the report names it.
