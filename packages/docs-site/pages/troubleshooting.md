# troubleshooting

Find what you're seeing below. Each entry quotes the message or status as ultrasonics shows it, says what it means, and links to the page that covers the fix.

## where the logs are

The app writes its log to `logs/ultrasonics.log` in [its data folder](/install#where-it-keeps-your-data).

In Docker, ultrasonics writes its log to the container's output. With the example compose file:

```sh
docker compose logs ultrasonics
```

Add `-f` to follow it. For more detail, set `LOG_LEVEL: debug` under `environment:` in the compose file, removing the `#` and the space after it from `environment:` if it has one.

Each run also keeps its own log, at the foot of the run's page: see [the log](/applets#the-log).

## the container exits, naming a setting

ultrasonics exits as soon as it starts, Docker restarts it, and the log repeats:

```
ultrasonics cannot start until these are fixed:
```

followed by each setting it couldn't accept and what to do about it. Every problem is listed at once, so fix them all and restart.

The key file is missing while the database holds connections, such as after restoring a backup without it:

```
ENCRYPTION_KEY
  The database holds encrypted connections, but there's no key file at /config/ultrasonics.key and ENCRYPTION_KEY doesn't give a key. A new key couldn't read them, so ultrasonics won't make one. Put ultrasonics.key back from your backup of /config, or set ENCRYPTION_KEY to the key you used before. If the key is lost for good, set ENCRYPTION_KEY to a new one from openssl rand -hex 32 and connect each service again.
```

`ENCRYPTION_KEY` is set, but not to a key:

```
ENCRYPTION_KEY
  ENCRYPTION_KEY must be 64 hex characters, such as the output of openssl rand -hex 32. Or leave it unset, and ultrasonics keeps a key it makes in /config/ultrasonics.key.
```

See [the encryption key](/install#the-encryption-key).

The auth source chosen in **settings** can't be read back from the database:

```
AUTH_SOURCE
  The auth source stored in the database can't be read. Set AUTH_SOURCE to bootstrapped or proxy to choose one.
```

Set `AUTH_SOURCE: bootstrapped` in `compose.yaml`, as in step 1 of [getting back in](#a-401-behind-a-proxy). Once it starts, undo that edit and run `docker compose up -d` again: ultrasonics keeps the choice, and you can choose again in **settings**.

Others you may see:

- **`TRUSTED_PROXIES`**, with the auth source `proxy`: see [behind a reverse proxy](/reverse-proxy#the-settings).
- **`UPDATE_CHECK must be on or off, not "false"`**: `UPDATE_CHECK` takes only `on` or `off`. Leave it out to use the switch on the settings screen.
- **`PORT must be a port number, not "…"`**: `PORT` is a whole number up to 65535.

If instead the log's only line is:

```
ultrasonics: PUID=abc is not a user or group id. Set it to a whole number such as 1000, or leave it unset.
```

then `PUID` or `PGID` isn't a number. They set the user ultrasonics runs as inside the container, and default to `1000`.

## the app doesn't start or open

When the app can't start, it shows **ultrasonics can't start** with the reason, or prints the reason in its terminal on Linux, and stops. The message ends with where the log is:

- **Windows:** `%LOCALAPPDATA%\ultrasonics\logs\ultrasonics.log`
- **Mac:** `~/Library/Application Support/ultrasonics/logs/ultrasonics.log`
- **Linux:** `~/.local/share/ultrasonics/logs/ultrasonics.log`

If it says:

```
Port 5200 is in use by another program, so ultrasonics can't start. Close that program, or set PORT to a free port.
```

then another program has the port ultrasonics uses. Close that program and open ultrasonics again. Or start ultrasonics from a terminal with another port, such as 5300:

- **Windows,** in PowerShell, in the folder the file is in: `$env:PORT = "5300"; .\ultrasonics-windows-x64.exe`
- **Mac,** in Terminal: `PORT=5300 /Applications/ultrasonics.app/Contents/MacOS/ultrasonics`
- **Linux:** `PORT=5300 ./ultrasonics-linux-x64`

If it says `ultrasonics cannot start until these are fixed:`, the lines after it name each setting, as in [the container exits, naming a setting](#the-container-exits-naming-a-setting).

If nothing seems to happen, look for its icon, as in [open it again and stop it](/install#open-it-again-and-stop-it): it may already be running. Opening the app while it runs opens your browser on it, rather than starting it twice.

## "is a v1 ultrasonics database"

The container exits, and its log says:

```
DATA_DIR
  /config/ultrasonics-v2.db is a v1 ultrasonics database, so v2 will not migrate it. …
```

Version 1's database has been copied or renamed to `ultrasonics-v2.db`, the name version 2 uses for its own. Rename it back to `ultrasonics.db`, in the same directory, and start the container. Version 2 then creates `ultrasonics-v2.db` beside it and imports from it. See [upgrading from v1](/v1/upgrading).

## a 401 behind a proxy

With the auth source `proxy`, the page is blank, and a request to ultrasonics answers `401` with:

```json
{"message":"Sign in through the reverse proxy in front of ultrasonics; this request did not come through it"}
```

The request didn't come from a trusted address, or came without the login header. Check that:

- the trusted address is the address your proxy connects to ultrasonics from, on the Docker network between them;
- your proxy sends the logged-in user's name in the login header (`Remote-User` unless you changed it);
- you opened ultrasonics through the proxy, not on a port of its own.

See [who gets in](/reverse-proxy#who-gets-in).

If `compose.yaml` sets `AUTH_SOURCE`, `TRUSTED_PROXIES` or `PROXY_USER_HEADER`, fix them there. Otherwise they're in **settings**, which you can't reach. To get back in:

1. In `compose.yaml`, set `AUTH_SOURCE: bootstrapped` under `environment:`. In the example file, remove the `#` and the space after it from `environment:` and from `AUTH_SOURCE: bootstrapped`. Run `docker compose up -d`. You're in, with no login.
2. Undo that edit, and run `docker compose up -d` again. ultrasonics stays `bootstrapped`.
3. Fix your proxy, then switch to `proxy` in **settings** from a page you opened through it. See [switching in settings](/reverse-proxy#switching-in-settings).

## the exposure banner

Every screen shows:

> ⚠ this instance was reached from the public address … at …, while it asked nobody to log in. anyone who could reach it could use it.

A request reached ultrasonics from a public address while the auth source is `bootstrapped`, so nobody was asked to log in. [The exposure banner](/first-run#the-exposure-banner) says what it does and doesn't mean, and what to do.

## a run was interrupted

A run shows **interrupted**, and the applets list shows **↯**. ultrasonics stopped during the run: the container was stopped, updated or restarted.

The example compose file limits the container to `1g` of memory with `mem_limit`. A run that needs more makes the container restart, and the run shows as interrupted. After a restart like that, the next start logs `Marked 1 run left running by the last process as interrupted`. If one applet's runs keep being interrupted with nothing else restarting the container, raise `mem_limit`.

An interrupted run isn't run again by itself. Use **▶ run again**, or wait for its next trigger. See [how a run ends](/applets#how-a-run-ends).

## a service needs reconnecting

A run's stage fails with `reconnect:` and a message, and has a button such as **reconnect spotify**. Under **settings**, the service shows **✗** with the service's reason, and **reconnect** beside it.

The service stopped accepting ultrasonics' connection, because:

- you removed its access from your account;
- a token expired or was revoked; or
- a new version of the plugin needs a permission the connection didn't give.

Choose **reconnect** and go through the service's wizard again. Your applets keep their settings. For Spotify, see [when it asks you to reconnect](/plugins/spotify#when-it-asks-you-to-reconnect).

A stage that fails with `not-connected:` means the service was never connected: connect it from **settings**.

## spotify answers 403

Spotify's wizard says:

```
✗ couldn't connect: This Spotify account isn't on your app's user list. Development mode allows five users, added under User Management.
```

The Spotify account you approved with isn't on your app's list of users, so ultrasonics didn't keep the connection. Add it under **User Management** in the app's settings on Spotify's dashboard, then connect again.

If Spotify connected earlier but now answers 403:

- **A run's Spotify stage fails with `Spotify answered GET /me with HTTP 403`**: the account was taken off the app's user list after it connected. Add it back.
- **The run's log says a playlist was skipped because `Spotify answered HTTP 403`**: you can't read that playlist. Spotify only lets your app read playlists you own or collaborate on.

See [development mode](/plugins/spotify#development-mode).

## songs are unmatched

A written playlist's row lists songs under **unmatched**, and **matched** says fewer than all, such as `118 of 120`.

The output couldn't find those songs on its service, or the service refused them. The rest of the playlist was written, and the run still succeeded. Why a song ends up unmatched depends on the output: see its plugin page, such as [Spotify's output](/plugins/spotify#output) or [Plex's output](/plugins/plex#output), and [unmatched songs](/applets#unmatched-songs).

## an applet didn't run on schedule

Check, in this order:

- **Is it enabled?** Open it, and check that **enabled** is on and saved. The applets list shows a **next** time even for a disabled applet, but it won't run then.
- **When is it next due?** The applets list shows **next**. A schedule takes your browser's time zone when you set it, so a browser in another zone shifts its time.
- **Was it disabled when it was due?** Enabling it again doesn't catch up on runs it missed.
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
