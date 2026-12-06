# troubleshooting

Find what you're seeing below. Each entry quotes the message or status as ultrasonics shows it, says what it means, and links to the page that covers the fix.

## where the logs are

ultrasonics writes its log to the container's output. With the example compose file:

```sh
docker compose logs ultrasonics
```

Add `-f` to follow it as it goes. Set `LOG_LEVEL: debug` in the compose file's `environment:` for more detail; any other value, or none, leaves it as it is.

Each run also keeps its own log, at the foot of the run's page: see [the log](/applets#the-log).

## the container exits, naming a setting

The container stops straight away, and its log says:

```
ultrasonics cannot start until these are fixed:
```

followed by each setting it couldn't accept and what to do about it. ultrasonics lists every problem at once, so one restart after fixing them is enough. On a first install it is usually these two:

```
ENCRYPTION_KEY
  ENCRYPTION_KEY is not set. It encrypts your service credentials at rest. Set it to this freshly generated key:
  ENCRYPTION_KEY=…
or to "auto" to keep a key file beside the database, which a backup of the data directory then carries with it.

AUTH_SOURCE
  AUTH_SOURCE is not set. Set AUTH_SOURCE to one of:
  bootstrapped  no login: whoever reaches the app is its owner. For a trusted network.
  proxy         a reverse proxy in front (Authelia, Authentik) logs people in; set TRUSTED_PROXIES too.
```

Both are in the example compose file: see [install with docker compose](/install). Others you may see:

- **`TRUSTED_PROXIES`**, with `AUTH_SOURCE=proxy`: see [behind a reverse proxy](/reverse-proxy#the-settings).
- **`UPDATE_CHECK must be on or off, not "false"`**: `UPDATE_CHECK` takes only `on` or `off`, and leaving it out is `on`.
- **`PORT must be a port number, not "…"`**: `PORT` is a whole number up to 65535.

If instead the log's only line is:

```
ultrasonics: PUID=abc is not a user or group id. Set it to a whole number such as 1000, or leave it unset.
```

then `PUID` or `PGID` holds something other than a number. They set the user ultrasonics runs as inside the container, and default to `1000`.

## "This looks like an upgrade from ultrasonics 1"

The container exits, and its log starts:

```
This looks like an upgrade from ultrasonics 1. Version 2 needs two settings that version 1 did not
have, ENCRYPTION_KEY and AUTH_SOURCE, and starts once everything listed below is fixed. Nothing has
been imported, and the version 1 database has not been changed.
```

You started version 2 on version 1's config directory without the two settings version 2 needs. Nothing has been changed yet. Follow [upgrading from v1](/v1/upgrading), or go back to the image tag `:1` to stay on version 1.

<!-- #293: today v2 refuses to boot on a v1 volume without ENCRYPTION_KEY and AUTH_SOURCE. Whether it should start on defaults instead is still open; update this entry if that changes. -->

## "is a v1 ultrasonics database"

The container exits, and its log says:

```
DATA_DIR
  /config/ultrasonics-v2.db is a v1 ultrasonics database, so v2 will not migrate it. …
```

Version 1's database has been copied or renamed to `ultrasonics-v2.db`, the name version 2 keeps its own database under. Version 2 never changes version 1's database. Name it `ultrasonics.db` again, in the same directory, and start the container: version 2 creates `ultrasonics-v2.db` beside it and imports from it. See [upgrading from v1](/v1/upgrading).

## a 401 behind a proxy

With `AUTH_SOURCE=proxy`, the page is blank, and a request to ultrasonics answers `401` with:

```json
{"message":"Sign in through the reverse proxy in front of ultrasonics; this request did not come through it"}
```

Either the request didn't come from an address in `TRUSTED_PROXIES`, or it came without the login header. Check that:

- `TRUSTED_PROXIES` is the address your proxy connects to ultrasonics from, on the Docker network between them;
- your proxy sends the logged-in user's name in the header `PROXY_USER_HEADER` names, `Remote-User` unless you set it;
- you opened ultrasonics through the proxy, not on a port of its own.

See [who gets in](/reverse-proxy#who-gets-in).

## the exposure banner

Every screen shows:

> ⚠ this instance was reached from the public address … at …, while it asked nobody to log in. anyone who could reach it could use it.

A request reached ultrasonics from a public address while `AUTH_SOURCE` is `bootstrapped`, so nobody was asked to log in. [The exposure banner](/first-run#the-exposure-banner) says what it does and doesn't mean, and what to do.

## a run was interrupted

A run shows **interrupted**, and the applets list shows **↯**. ultrasonics stopped during the run: the container was stopped, updated or restarted.

When the container is stopped, ultrasonics waits a few seconds for running runs, then logs `Interrupting 1 run(s) still going at shutdown`. When it is killed without that chance, as at its memory limit, the next start logs:

```
Marked 1 run left running by the last process as interrupted
```

The example compose file limits the container to `1g` of memory with `mem_limit`. A run that needs more makes the container restart at the limit, and the run shows as interrupted. If one applet's runs are interrupted again and again with nothing else restarting the container, raise `mem_limit`.

An interrupted run isn't run again by itself. Run it again with **▶ run again**, or wait for its next trigger. See [how a run ends](/applets#how-a-run-ends).

## a service needs reconnecting

A run's stage fails with `reconnect:` and a message, and has a button such as **reconnect spotify**. Under **settings**, the service shows **✗** with the service's reason, and **reconnect** beside it.

The service stopped accepting ultrasonics' connection: you removed its access from your account, a token expired or was revoked, or a new version of the plugin needs a permission the connection didn't give. Choose **reconnect** and go through the service's wizard again. Your applets keep their settings. For Spotify, see [when it asks you to reconnect](/plugins/spotify#when-it-asks-you-to-reconnect).

A stage that fails with `not-connected:` means the service was never connected: connect it from **settings**.

## spotify answers 403

Spotify's wizard says:

```
✗ couldn't connect: This Spotify account isn't on your app's user list. Development mode allows five users, added under User Management.
```

The Spotify account you approved with isn't on your app's list of users, so ultrasonics didn't keep the connection. Add it under **User Management** in the app's settings on Spotify's dashboard, then connect again.

Spotify connected earlier, but a run's Spotify stage fails with `Spotify answered GET /me with HTTP 403`, or the run's log says a playlist was skipped because `Spotify answered HTTP 403`.

The first means the account was taken off the app's user list after it connected: add it back. The second means you can't read that playlist: Spotify only lets your app read playlists you own or collaborate on. See [development mode](/plugins/spotify#development-mode).

## songs are unmatched

A written playlist's row lists songs under **unmatched**, and **matched** says fewer than all, such as `118 of 120`.

The output couldn't find those songs on its service, or the service refused them. The rest of the playlist was written, and the run still counts as succeeded. Why a song ends up unmatched depends on the output: see its plugin page, such as [Spotify's output](/plugins/spotify#output) or [Plex's output](/plugins/plex#output), and [unmatched songs](/applets#unmatched-songs).

## an applet didn't run on schedule

Check, in this order:

- **Is it enabled?** Open it, and check that **enabled** is on and saved. The applets list shows a **next** time even for a disabled applet, but it won't run then.
- **When is it next due?** The applets list shows **next**. A schedule takes your browser's time zone when you set it, so a browser in another zone shifts its time.
- **Was it disabled when it was due?** A time that passes while the applet is disabled passes without a run, and enabling it again doesn't catch up.
- **Was ultrasonics stopped?** A run missed while ultrasonics was down runs once when it starts again, not once for each one missed.
- **Was it already running?** It then shows **queued**, and runs when the current run ends.
- **Did it run, and fail?** The glyph beside the applet opens its last run.

A run starts up to a minute after its time. See [schedules](/schedules-and-webhooks#schedules).

## a webhook answers 404 or 409

```json
{"message":"No applet has that webhook"}
```

`404`: no applet has the token in the address. It was mistyped, the webhook was regenerated or removed, or the applet was deleted. Choose **regenerate** on the applet's webhook for a new address, and give it to whatever calls it.

```json
{"message":"That applet is disabled, so its webhook does not run it"}
```

`409`: the applet is disabled, so nothing ran. Enable it and save.

Behind a login proxy, a `401` from the proxy means the call didn't get past the proxy's login. See [what it answers](/schedules-and-webhooks#what-it-answers) and [behind a reverse proxy](/schedules-and-webhooks#behind-a-reverse-proxy).
