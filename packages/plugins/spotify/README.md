# Spotify

Reads and writes playlists on your Spotify account: your own and collaborative playlists, playlists
you choose by link, and your Liked Songs.

Before you can connect, you register a Spotify app of your own, which is free. Spotify only lets
the app's owner do this with **Spotify Premium**, and the app can then serve at most five Spotify
accounts. See [Connecting](#connecting).

## Connecting

ultrasonics signs in to Spotify through an app that you register with Spotify yourself. Nobody else
holds a key to your account, and ultrasonics never asks for a client secret or your password.

### Register your app

1. In ultrasonics, open **settings** and choose `spotify` under **services:**. The wizard's first
   step, **register an app with spotify**, shows a redirect URI with a copy button. Copy it.
2. Sign in to [developer.spotify.com/dashboard](https://developer.spotify.com/dashboard) with the
   Spotify account that has Premium, and create an app. Give it any name and description, and add
   the redirect URI you copied, exactly as shown.
3. Open the app's settings and copy its **Client ID**: 32 characters of `0`–`9` and `a`–`f`.
4. Back in the wizard, paste it into **client id** and save. Leave the client secret on Spotify's
   page: ultrasonics signs in with PKCE, which doesn't use one.

### The redirect URI

Spotify only accepts a redirect URI that uses HTTPS, or that points at the computer you are on:
`http://127.0.0.1` or `http://[::1]`. `localhost` is refused, and so is a LAN address such as
`http://192.168.1.50:5000`.

So the wizard picks the redirect URI from the address you opened ultrasonics at:

- **At an HTTPS address**, such as one [behind a reverse proxy](/reverse-proxy), or at
  `http://127.0.0.1` on the machine running it, the redirect URI is that address followed by
  `/services/spotify`. Spotify sends you straight back when you approve.
- **At any other address**, such as `http://192.168.1.50:5000`, the redirect URI is
  `http://127.0.0.1:5000/services/spotify` instead. When you approve, Spotify sends your browser
  there, which won't load: that's expected. Copy the address from the browser's address bar, paste
  it into the wizard's box, **paste the address you landed on:**, and press **finish connecting**.

The redirect URI registered on Spotify must match the one the wizard shows. If you later open
ultrasonics at a different kind of address, add the new redirect URI to your app too.

### Connect

Press **connect** in the wizard's second step, sign in to Spotify if asked, and approve. The wizard
then says **connected**.

### Development mode

Every app a self-hoster registers runs in Spotify's development mode, since Spotify only lifts it
for organisations with at least 250,000 monthly users. Development mode means:

- **The app's owner needs Spotify Premium.**
- **At most five Spotify accounts** can use the app, and each must be added by hand under **User
  Management** in the app's settings on the dashboard. Your own account counts as one. An account
  that isn't on the list is refused when it connects, with "This Spotify account isn't on your
  app's user list".
- **Only playlists you own or collaborate on can be read.** A playlist you only follow can't, and
  neither can Spotify's own playlists, such as Discover Weekly.

### When it asks you to reconnect

A connection lasts until Spotify refuses it: when you remove ultrasonics' access from your Spotify
account, or when a new version of the plugin needs a permission your connection didn't give. A run
then fails with a reconnect action that leads back to the wizard; your app stays registered.

## Input

Choose what to read under **source**:

- **all my playlists**: every playlist you own or collaborate on. **leave out** skips playlists by
  name, using [the name filter](/plugins/#name-filter). The log says how many followed playlists
  were left out.
- **playlists i choose**: only the playlists you paste, in the order you paste them. In Spotify,
  choose **Share**, then **Copy link to playlist**. A `spotify:playlist:…` URI or a bare playlist
  ID works too. A playlist listed twice is read once.
- **liked songs**: your Liked Songs as one playlist, with the **playlist name** you give, newest
  first by when you liked them. The whole list is read every run.

Each playlist keeps its name, description and Spotify ID. Each song carries its title, artists,
album, release date, length, whether it is explicit, its ISRC and its Spotify ID.

**Skipped, with a warning:** a playlist you choose that can't be read (deleted, private to someone
else, or only followed), named in the log; and, within a playlist, removed or unavailable tracks,
podcast episodes and tracks with no title, summed up once per playlist. A local file in a Spotify
playlist is kept, with its title and artists but no Spotify ID, so an output can still match it.

## Output

The output writes each playlist it receives to a playlist on your Spotify account.

**Which Spotify playlist.** Only playlists you own or collaborate on are ever written to. For each
source playlist, the first of these that exists:

1. its own Spotify playlist, when it was read from Spotify: it is written back to itself, whatever
   it is called now;
2. the Spotify playlist this applet wrote it to before, so renaming either one keeps writing to the
   same playlist;
3. your playlist with exactly its name, spaces at either end aside. Two or more with that name and
   the playlist is skipped, since the output can't tell which is meant;
4. a new playlist with its name and description, private or public as **new playlists** says.

Two source playlists with the same name, neither written before, get one Spotify playlist each,
and the log warns that two playlists now share the name. From then on each keeps to its own.

**Existing playlists:**

- **append**, the default, adds the matched tracks the playlist doesn't already hold, at the end.
- **update** makes the playlist hold exactly the matched tracks, in the source's order, removing
  the rest. If it fails part-way, the playlist holds the first part of the tracks, never nothing.

A playlist's description is set only when the output creates it, so one you edit on Spotify stays.

**Matching.** A song read from Spotify is written as the same track. Any other song is searched
for by its ISRC, then by its title and first artist, then by its title cut before any bracket,
dash or colon. ultrasonics' matcher picks the best result or none. A song with no match is listed
as unmatched in the run, and a track two songs of one playlist both match is written once.

A playlist with no matched songs is skipped, and nothing is created for it.

## Limits

- **Development mode** limits apply: see [Development mode](#development-mode).
- **Rate limits.** When Spotify asks the plugin to slow down, it waits as long as Spotify says and
  tries again, up to three times a request. Past two minutes of waiting in one run of the input,
  or 15 minutes of the output, the run fails; running it again later usually works.
- A write Spotify refuses fails that playlist only; the output moves on to the next.

## Coming from v1

v1 signed in to Spotify through its own sign-in service, which has shut down, so its connection
can't be carried over. The import report lists Spotify to reconnect: [register your app](#register-your-app)
and connect, then enable the applets.

- **An input reading all playlists** is imported as **all my playlists**.
- **An input with a name filter** is imported as **playlists i choose** with no playlists chosen,
  since v2 picks Spotify playlists by link. The import report quotes your v1 filter: paste the
  links of the playlists it picked before enabling the applet.
- **A saved-songs input** is imported as **liked songs**, with its playlist title, or
  `Spotify Saved Songs` if it had none. v1 sent only the songs saved since its last run; v2 reads
  all your liked songs every run. With **append** the result is the same. With **update**, the
  output playlist now mirrors all your liked songs.
- **An output** keeps its append or update choice. v1's one setting for whether new playlists were
  public or private is copied onto every output.
- v1's fuzzy ratio is dropped, since v2 has no match thresholds.
- v1's mixer plugin is not imported; the [Last.fm](/plugins/lastfm) similar-songs modifier may
  serve instead.
