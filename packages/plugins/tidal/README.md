# Tidal

Reads playlists from your Tidal account: your own and collaborative playlists, playlists you choose
by link, and your favourite tracks.

Before you can connect, you register a Tidal app of your own, which is free. Read Tidal's terms
first: see [Tidal's terms](#tidal-s-terms).

## Connecting

ultrasonics signs in to Tidal through an app that you register with Tidal yourself. Nobody else
holds a key to your account, and ultrasonics never asks for a client secret or your password.

### Tidal's terms

Tidal's Developer Guidelines prohibit "enabling the transfer of data to another service" without
Tidal's written approval, and its Developer Terms allow non-commercial use only. Syncing playlists
between Tidal and another service is that transfer. The app you register is yours, and you accept
Tidal's terms for it yourself. Read the
[Developer Guidelines](https://developer.tidal.com/documentation/guidelines/guidelines-developer-guidelines)
and the [Developer Terms](https://developer.tidal.com/documentation/guidelines/guidelines-developer-terms)
before you register one. The wizard shows the same notice above the client ID box.

For the same reason, Tidal is offered only on an install you run yourself.

### Register your app

1. In ultrasonics, open **settings** and choose `tidal` under **services:**. The wizard's first
   step, **register an app with tidal**, shows a redirect URI with a copy button. Copy it.
2. Sign in to [developer.tidal.com/dashboard](https://developer.tidal.com/dashboard) with your Tidal
   account and create an app. Add the redirect URI you copied, exactly as shown.
3. In the app's settings, tick these scopes: `playlists.read`, `playlists.write`,
   `collection.read`, `search.read` and `user.read`.
4. Copy the app's **Client ID**, paste it into **client id** in the wizard and save. Leave the
   client secret on Tidal's page: ultrasonics signs in with PKCE, which doesn't use one.

### The redirect URI

The wizard picks the redirect URI from the address you opened ultrasonics at:

- **At an HTTPS address**, such as one [behind a reverse proxy](/reverse-proxy), or at
  `http://127.0.0.1` on the machine running it, the redirect URI is that address followed by
  `/services/tidal`. Tidal sends you straight back when you approve.
- **At any other address**, such as `http://192.168.1.50:5000`, the redirect URI is
  `http://127.0.0.1:5000/services/tidal` instead. When you approve, Tidal sends your browser there,
  which won't load: that's expected. Copy the address from the browser's address bar, paste it into
  the wizard's box, **paste the address you landed on:**, and press **finish connecting**.

The redirect URI registered on Tidal must match the one the wizard shows.

### Connect

Press **connect** in the wizard's second step, sign in to Tidal if asked, and approve. The wizard
then says **connected**. Tidal's sign-in lasts a day at a time, and ultrasonics renews it for you.

### When it asks you to reconnect

A connection lasts until Tidal refuses it, for example when you remove ultrasonics' access from your
Tidal account. A run then fails with a reconnect action that leads back to the wizard; your app
stays registered. If **test** says Tidal refused the app, check the scopes ticked on it.

## Input

Choose what to read under **source**:

- **all my playlists**: every playlist you created or collaborate on. **leave out** skips playlists
  by name, using [the name filter](/plugins/#name-filter).
- **playlists i choose**: only the playlists you paste, in the order you paste them: links on
  `tidal.com` or `listen.tidal.com`, or a playlist's ID. Any playlist your account can open works,
  yours or not. A playlist listed twice is read once.
- **favourite tracks**: your favourite tracks as one playlist, with the **playlist name** you give,
  newest first by when you added them.

Each playlist keeps its name, description and Tidal ID. Each song carries its title, artists, album,
release date, length, whether it is explicit, its ISRC and its Tidal ID. A track's version, such as
"Remastered" or "Live", is kept in its title in brackets.

**Skipped, with a warning:** a playlist you choose that can't be opened (deleted, or private to
someone else), named in the log; and, within a playlist, videos, unavailable tracks and tracks with
no title, summed up once per playlist.

## Limits

- **Rate limits.** Tidal doesn't publish its rate limits. When Tidal asks the plugin to slow down,
  it waits as long as Tidal says, or five seconds, and tries again, up to three times a request.
  Past 15 minutes of waiting in one run, the run fails; running it again later usually works.
- Tidal reads about 20 items a request, so a large playlist takes a while to read.
