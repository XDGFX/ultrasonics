# Tidal

Reads and writes playlists on your Tidal account. That covers your own and collaborative playlists,
playlists you choose by link, and your favourite tracks.

Before you can connect, you register a Tidal app of your own, which is free. Read Tidal's terms
first: see [Tidal's terms](#tidal-s-terms).

## Connecting

ultrasonics signs in to Tidal through an app that you register with Tidal yourself. Nobody else
holds a key to your account, and ultrasonics never asks for a client secret or your password.

### Tidal's terms

Tidal's Developer Guidelines prohibit "enabling the transfer of data to another service" without
Tidal's written approval, and its Developer Terms only allow non-commercial use. Syncing playlists
between Tidal and another service is that transfer. The app you register is yours, and you accept
Tidal's terms for it yourself. Read the
[Developer Guidelines](https://developer.tidal.com/documentation/guidelines/guidelines-developer-guidelines)
and the [Developer Terms](https://developer.tidal.com/documentation/guidelines/guidelines-developer-terms)
before you register one. The wizard shows the same notice above the client ID box.

For the same reason, Tidal is only offered on an install you run yourself.

### Register your app

1. In ultrasonics, open **settings** and choose `tidal` under **services:**. The wizard's first
   step, **register an app with tidal**, shows a redirect URI with a copy button. Copy it.
2. Sign in to [developer.tidal.com/dashboard](https://developer.tidal.com/dashboard) with your Tidal
   account and create an app. Add the redirect URI you copied, exactly as shown.
3. In the app's settings, tick these scopes: `playlists.read`, `playlists.write`,
   `collection.read`, `search.read` and `user.read`.
4. Copy the app's **Client ID**, paste it into **client id** in the wizard and save. Leave the
   client secret on Tidal's page, because ultrasonics signs in with PKCE, which doesn't use one.

### The redirect URI

The wizard picks the redirect URI from the address you opened ultrasonics at. If that's an HTTPS
address, such as one [behind a reverse proxy](/reverse-proxy), or `http://127.0.0.1` on the machine
running it, the redirect URI is that address followed by `/services/tidal`, and Tidal sends you
straight back when you approve.

At any other address, such as `http://192.168.1.50:5000`, the redirect URI is
`http://127.0.0.1:5000/services/tidal` instead. When you approve, Tidal sends your browser there
and the page won't load. That's expected. Copy the address from the browser's address bar, paste
it into the wizard's box, **paste the address you landed on:**, and press **finish connecting**.

The redirect URI registered on Tidal must match the one the wizard shows.

### Connect

Press **connect** in the wizard's second step, sign in to Tidal if asked, and approve. The
wizard then says **connected**. Tidal's sign-in lasts a day at a time, and ultrasonics renews
it for you.

### When it asks you to reconnect

A connection lasts until Tidal refuses it, for example when you remove ultrasonics' access from your
Tidal account. A run then fails with a reconnect action that takes you back to the wizard, and your
app stays registered. If **test** says Tidal refused the app, check which scopes are ticked on it.

## Input

Choose what to read under **source**:

- **all my playlists**: every playlist you created or collaborate on. **leave out** skips playlists
  by name, using [the name filter](/plugins/#name-filter).
- **playlists i choose**: only the playlists you paste, in the order you paste them. Paste links on
  `tidal.com` or `listen.tidal.com`, or a playlist's ID. Any playlist your account can open works,
  whether it's yours or not, and a playlist listed twice is read once.
- **favourite tracks**: your favourite tracks as one playlist, with the **playlist name** you give,
  newest first by when you added them.

Each playlist keeps its name, description and Tidal ID. Each song carries its title, artists, album,
release date, length, whether it's explicit, its ISRC and its Tidal ID. A track's version, such as
"Remastered" or "Live", is kept in brackets in its title.

A playlist you choose that can't be opened (deleted, or private to someone else) is skipped with a
warning that names it in the log. Inside a playlist, videos, unavailable tracks and tracks with no
title are skipped with a warning too, summed up once per playlist.

## Output

The output writes each playlist it receives to a playlist on your Tidal account. It only ever
writes to playlists you created or collaborate on, and for each source playlist it uses the first
of these that exists:

1. Its own Tidal playlist, if it was read from Tidal. It's written back to itself, whatever it's
   called now.
2. The Tidal playlist this applet wrote it to before, so renaming either one keeps it writing to the
   same playlist.
3. Your playlist with exactly its name, ignoring spaces at either end. If two or more have that
   name, the playlist is skipped, since the output can't tell which one is meant.
4. A new playlist with its name and description, unlisted or public according to **new
   playlists**.

Two source playlists with the same name, neither written before, get a Tidal playlist each,
and the log warns that two playlists now share the name. From then on, each one keeps to its
own.

**New playlists** are unlisted unless you choose public. Tidal can't create a private playlist, and
anyone who has an unlisted playlist's link can open it.

**Existing playlists:**

- **append**, the default, adds the matched tracks the playlist doesn't already hold to the end.
- **update** makes the playlist hold exactly the matched tracks, in the source's order, and removes
  the rest. It adds the new tracks before it removes any old ones, so if a run fails part-way, the
  playlist still has every track it had before. A playlist that hasn't changed isn't touched.

The output only sets a playlist's description and visibility when it creates the playlist, so
whatever you set on Tidal stays.

A song read from Tidal is written as the same track. A song from elsewhere that has an ISRC is
looked up by it, if Tidal lets your app do that. Any other song, or one its ISRC didn't find, is
searched for by its title and first artist, and then by its title without any part in brackets or
after a dash or colon. ultrasonics' matcher checks what was found, and prefers a track with the
song's ISRC. A song with no match is listed as unmatched in the run, and so is a track Tidal no
longer offers. If two songs in one playlist both match the same track, it's written once.

If a playlist has no matched songs, it's skipped and nothing is created for it.

## Limits

Tidal doesn't publish its rate limits. When it asks the plugin to slow down, the plugin waits as
long as Tidal says, or five seconds, and tries again, up to three times per request. If one run
spends more than 15 minutes waiting, it fails. Running it again later usually works.

Tidal reads about 20 items per request, so a large playlist takes a while to read.

Tidal may not let an app like yours look tracks up by ISRC. If it refuses, songs are found by search instead, with a single note in the log. Search takes one or two requests per song, so a large first
sync takes longer.

If Tidal refuses a write, only that playlist fails, and the output moves on to the next.
