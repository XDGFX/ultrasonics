# Spotify

Reads and writes playlists on your Spotify account: your own and collaborative playlists, playlists
you choose by link, and your Liked Songs.

To connect, you first register a Spotify app of your own, which is free. The app's owner needs
**Spotify Premium**, and the app can serve at most five Spotify accounts. See
[Connecting](#connecting).

## Connecting

ultrasonics signs in to Spotify through an app you register yourself. Nobody else holds a key to
your account, and ultrasonics never asks for a client secret or your password.

### Register your app

1. In ultrasonics, open **settings** and choose `spotify` under **services:**. The wizard's first
   step, **register an app with spotify**, shows a redirect URI. Copy it.
2. Sign in to [developer.spotify.com/dashboard](https://developer.spotify.com/dashboard) with the
   Spotify account that has Premium, and create an app. Give it any name and description, and add
   the redirect URI exactly as shown.
3. Open the app's settings and copy its **Client ID** (32 characters of `0`–`9` and `a`–`f`).
4. Back in the wizard, paste it into **client id** and save. You don't need the client secret.

### The redirect URI

Spotify only accepts a redirect URI that uses HTTPS or points at the computer you're on
(`http://127.0.0.1` or `http://[::1]`). It refuses `localhost` and LAN addresses such as
`http://192.168.1.50:5200`.

So the wizard picks the redirect URI from the address you opened ultrasonics at:

- **An HTTPS address**, such as one [behind a reverse proxy](/reverse-proxy), or
  `http://127.0.0.1` on the machine running it: the redirect URI is that address followed by
  `/services/spotify`. Spotify sends you straight back when you approve.
- **Any other address**, such as `http://192.168.1.50:5200`: the redirect URI is
  `http://127.0.0.1:5200/services/spotify` instead. When you approve, Spotify sends your browser
  there and the page may not load. That's expected either way: copy the address from the address
  bar, paste it into **paste the address you landed on:** in the wizard, and press
  **finish connecting**.

The redirect URI on your Spotify app must match the one the wizard shows. If you later open
ultrasonics at a different kind of address, add the new redirect URI to your app too.

### Connect

Once the app is saved, the wizard's step is **connect**. Press **connect**, sign in to Spotify if
asked, and approve. The wizard then says **connected**.

### Development mode

Every app you register runs in Spotify's development mode, which Spotify only lifts for
organisations with at least 250,000 monthly users. Development mode means:

- **The app's owner needs Spotify Premium.**
- **At most five Spotify accounts** can use the app. Add each one by hand under **User Management**
  in the app's settings on the dashboard; your own account counts as one. An account that isn't on
  the list is refused when it connects, with "This Spotify account isn't on your app's user list".
- **Only playlists you own or collaborate on can be read.** Not playlists you only follow, and not
  Spotify's own playlists, such as Discover Weekly.

### When it asks you to reconnect

A run fails and offers to reconnect when Spotify stops accepting the connection:

- you removed ultrasonics' access from your Spotify account;
- a new version of the plugin needs a permission your connection didn't give.

Reconnecting takes you back to the wizard. Your app stays registered.

## Input

Choose what to read under **source**:

- **all my playlists**: every playlist you own or collaborate on. **leave out** skips playlists by
  name, using [the name filter](/plugins/#name-filter).
- **playlists i choose**: only the playlists you paste, in that order. In Spotify, choose
  **Share**, then **Copy link to playlist**. A `spotify:playlist:…` URI or a bare playlist ID works
  too.
- **liked songs**: your Liked Songs as one playlist, called whatever you put in **playlist name**,
  newest first.

Each playlist keeps its name, description and Spotify ID; liked songs has only its name. Each song
carries its title, artists, album, release date, length, whether it's explicit, its ISRC and its
Spotify ID.

These are skipped with a warning:

- a playlist you chose that can't be read (deleted, private to someone else, or one you only
  follow);
- removed or unavailable tracks, podcast episodes and tracks with no title.

A local file in a Spotify playlist is kept, without a Spotify ID, so an output can still match it.

## Output

Only playlists you own or collaborate on are written to. For each playlist it receives, the output
writes to the first of these that exists:

1. the Spotify playlist it was read from, whatever it's called now;
2. the Spotify playlist this applet wrote it to last time, even if you've renamed either since;
3. your playlist with the same name (if there's more than one, the playlist is skipped);
4. a new playlist with its name and description, private or public as **new playlists** says.

**existing playlists**:

- **append** (the default) adds the matched tracks the playlist doesn't already have, at the end.
- **update** makes the playlist hold exactly the matched tracks, in the source's order. If it fails
  part-way, the playlist holds the first part of the tracks, never nothing.

The description is only set when the output creates a playlist, so your edits on Spotify stay.

**Matching.** A song read from Spotify is written as the same track. Any other song is searched for
by its ISRC, then by its title and first artist, then by its title cut before any bracket, dash or
colon. The first search that finds anything decides: ultrasonics' matcher picks the best of its
results, if any, and the later searches aren't tried. A search Spotify rejects ends the song's
searching. Songs with no match are listed as unmatched in the run. A track the playlist repeats is
written once, and the repeats are listed as unmatched. A playlist with no matches is skipped, and
nothing is created for it.

## Limits

- **Development mode** limits apply: see [Development mode](#development-mode).
- **Rate limits.** When Spotify asks ultrasonics to slow down, it waits and tries again. If that
  waiting passes two minutes in one run of the input, or 15 minutes of the output, the run fails.
  Running it again later usually works.
- **One failure per playlist.** If Spotify refuses a write, only that playlist fails and the output
  moves on. A refused connection or a rate limit is different: it stops the whole output.

## Coming from v1

v1 signed in to Spotify through its own sign-in service, which has shut down, so its connection
can't be carried over. The import report lists Spotify to reconnect: [register your app](#register-your-app)
and connect, then enable the applets.

- **An input reading all playlists** becomes **all my playlists**.
- **An input with a name filter** becomes **playlists i choose** with no playlists chosen, since v2
  picks Spotify playlists by link. The import report quotes your v1 filter: paste the links of the
  playlists it picked before enabling the applet.
- **A saved-songs input** becomes **liked songs**, with its playlist title, or
  `Spotify Saved Songs` if it had none. v1 sent only the songs saved since its last run; v2 reads
  all your liked songs every run. With **append** the result is the same. With **update**, the
  output playlist now mirrors all your liked songs.
- **An output** keeps its append or update choice. v1's public or private setting for new playlists
  is copied onto every output.
- v1's fuzzy ratio is dropped, since v2 has no match thresholds.
- v1's mixer plugin isn't imported. The [Last.fm](/plugins/lastfm) similar-songs modifier may do
  instead.
