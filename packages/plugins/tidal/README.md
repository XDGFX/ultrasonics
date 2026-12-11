# Tidal

Reads and writes playlists on your Tidal account: your own and collaborative playlists, playlists
you choose by link, and your favourite tracks.

To connect, you first register a Tidal app of your own, which is free. Read
[Tidal's terms](#tidal-s-terms) first.

## Connecting

ultrasonics signs in to Tidal through an app you register yourself. Nobody else holds a key to your
account, and ultrasonics never asks for a client secret or your password.

### Tidal's terms

- Tidal's Developer Guidelines prohibit "enabling the transfer of data to another service" without
  Tidal's written approval. Syncing playlists between Tidal and another service is that transfer.
- Its Developer Terms allow non-commercial use only.

The app you register is yours, and you accept Tidal's terms for it yourself. Read the
[Developer Guidelines](https://developer.tidal.com/documentation/guidelines/guidelines-developer-guidelines)
and the [Developer Terms](https://developer.tidal.com/documentation/guidelines/guidelines-developer-terms)
before you register one. For the same reason, Tidal is only offered on an install you run yourself.

### Register your app

1. In ultrasonics, open **settings** and choose `tidal` under **services:**. The wizard's first
   step, **register an app with tidal**, shows a redirect URI. Copy it.
2. Sign in to [developer.tidal.com/dashboard](https://developer.tidal.com/dashboard) with your Tidal
   account and create an app. Add the redirect URI exactly as shown.
3. In the app's settings, tick these scopes: `playlists.read`, `playlists.write`,
   `collection.read`, `search.read` and `user.read`.
4. Copy the app's **Client ID**, paste it into **client id** in the wizard and save. You don't need
   the client secret.

### The redirect URI

The wizard picks the redirect URI from the address you opened ultrasonics at:

- **An HTTPS address**, such as one [behind a reverse proxy](/reverse-proxy), or
  `http://127.0.0.1` on the machine running it: the redirect URI is that address followed by
  `/services/tidal`. Tidal sends you straight back when you approve.
- **Any other address**, such as `http://192.168.1.50:5200`: the redirect URI is
  `http://127.0.0.1:5200/services/tidal` instead. When you approve, Tidal sends your browser there
  and the page may not load. That's expected either way: copy the address from the address bar,
  paste it into **paste the address you landed on:** in the wizard, and press
  **finish connecting**.

The redirect URI on your Tidal app must match the one the wizard shows.

### Connect

Once the app is saved, the wizard's step is **connect**. Press **connect**, sign in to Tidal if
asked, and approve. The wizard then says **connected**. ultrasonics keeps the sign-in renewed for
you.

### When it asks you to reconnect

A run fails and offers to reconnect when Tidal stops accepting the connection, such as when you
remove ultrasonics' access from your Tidal account. Reconnecting takes you back to the wizard. Your
app stays registered.

Connecting checks the connection. If the wizard says **✗ couldn't connect** because Tidal refused
the app, check the scopes ticked on it.

## Input

Choose what to read under **source**:

- **all my playlists**: every playlist you created or collaborate on. **leave out** skips playlists
  by name, using [the name filter](/plugins/#name-filter).
- **playlists i choose**: only the playlists you paste, in that order: links on `tidal.com` or
  `listen.tidal.com`, or a playlist's ID. Any playlist your account can open works, yours or not.
- **favourite tracks**: your favourite tracks as one playlist, called whatever you put in
  **playlist name**, newest first.

Each playlist keeps its name, description and Tidal ID; favourite tracks has only its name. Each
song carries its title, artists, album, release date, length, whether it's explicit, its ISRC and
its Tidal ID. A track's version, such as "Remastered" or "Live", is kept in brackets in its title.

These are skipped with a warning:

- a playlist you chose that can't be opened (deleted, or private to someone else);
- videos, unavailable tracks and tracks with no title.

## Output

Only playlists you created or collaborate on are written to. For each playlist it receives, the
output writes to the first of these that exists:

1. the Tidal playlist it was read from, whatever it's called now;
2. the Tidal playlist this applet wrote it to last time, even if you've renamed either since;
3. your playlist with the same name (if there's more than one, the playlist is skipped);
4. a new playlist with its name and description, unlisted or public as **new playlists** says.

**new playlists** are unlisted unless you choose public. Tidal can't make a private playlist, so
anyone with an unlisted playlist's link can open it.

**existing playlists**:

- **append** (the default) adds the matched tracks the playlist doesn't already have, at the end.
- **update** makes the playlist hold exactly the matched tracks, in the source's order. It adds the
  new tracks before removing old ones, so if a run fails part-way the playlist still has every
  track it had.

The description and visibility are only set when the output creates a playlist, so your changes
on Tidal stay.

**Matching.** A song read from Tidal is written as the same track. A song from elsewhere is looked
up by its ISRC, if it has one and Tidal lets your app do so. If that finds tracks, ultrasonics'
matcher picks from them and nothing is searched for. Otherwise it's searched for by its title and
first artist, then by its title cut at the first bracket, dash or colon, until the matcher accepts
a result. A search Tidal rejects ends the song's searching. Songs with no match, and tracks Tidal no
longer offers, are listed as unmatched in the run. A track the playlist repeats is written once,
and the repeats are listed as unmatched. A playlist with no matches is skipped, and nothing is
created for it.

## Limits

- **Rate limits.** When Tidal asks ultrasonics to slow down, it waits and tries again, at most three
  times for each request. If a request is still refused, or the waiting passes 15 minutes in one
  run of the input or of the output, the run fails. Running it again later usually works.
- **Large playlists are slow to read.** Tidal returns about 20 items per request.
- **Looking up by ISRC** may not be allowed for your app. If Tidal refuses, the log says so once
  and songs are found by search instead, which makes a large first sync slower.
- **One failure per playlist.** If Tidal refuses a write, only that playlist fails and the output
  moves on. A refused connection or a rate limit is different: it stops the whole output.
