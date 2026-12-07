# upgrading from v1

Version 2 runs on version 1's config directory. The first time it starts, it imports your version 1 applets from `ultrasonics.db`. It only reads that file and never changes it, so you can go back to version 1 at any time.

This page is for version 1 in Docker. If you ran it outside Docker, start at [a v1 install outside Docker](#a-v1-install-outside-docker).

## what will happen

Every applet is imported under its version 1 name, **disabled**, so nothing runs until you've checked it. A report lists what needs your attention.

| in version 1 | in version 2 |
|---|---|
| your applets | imported under the same names, disabled |
| a time trigger | a schedule with the same interval, rounded to whole hours, days or weeks, in the time zone `TZ` names, or UTC |
| a webhook trigger | dropped: add a new webhook to the applet |
| Plex, either plugin | connected, with nothing to retype. [More](/plugins/plex#coming-from-v1) |
| Spotify | listed to reconnect, with an app you register yourself. [More](/plugins/spotify#coming-from-v1) |
| Last.fm | listed to connect, with an API key of your own. Last.fm's terms ask for a Pro subscription on that account. [More](/plugins/lastfm#coming-from-v1) |
| local playlists | imported. Check its folders. [More](/plugins/local-playlists#coming-from-v1) |
| local music database | imported. Check its music folder. [More](/plugins/local-music-database#coming-from-v1) |
| custom file | imported. [More](/plugins/custom-file#coming-from-v1) |
| log tracks | imported. [More](/plugins/log-tracks#coming-from-v1) |
| playlist merger | imported. [More](/plugins/playlist-merger#coming-from-v1) |
| Deezer | applet skipped, with the reason. [More](/plugins/deezer#coming-from-v1) |
| spotify mixer, system command | applet skipped, with the reason. [More](/v1/dropped) |
| a filter written as a regular expression | converted to a [name filter](/plugins/#name-filter) where it can be, or listed for you to edit |

A skipped applet isn't imported at all. The report shows its version 1 settings, so you can build it again.

## 1. back up your config directory

In the directory with your compose file, stop version 1 and copy its config directory. Use the path on the left of `:/config` under `volumes:`:

```sh
docker compose down
cp -a /path/to/config /path/to/config-v1-backup
```

Version 2 doesn't change `ultrasonics.db`, but it adds its own files beside it. The copy is your way back if anything else goes wrong.

## 2. change the compose file

Version 1's compose file looks like this:

```yaml
version: "3.7"
services:
  ultrasonics:
    image: ghcr.io/xdgfx/ultrasonics
    container_name: ultrasonics
    restart: unless-stopped

    ports:
      - 5000:5000

    volumes:
      - /path/to/config:/config
      - /path/to/plugins:/plugins  # Used for third-party plugins

    environment:
      - PUID=${PUID}
      - PGID=${PGID}
```

Change it to this, keeping your own paths, port, container name and any lines of your own, such as other volumes:

```yaml
services:
  ultrasonics:
    image: ghcr.io/xdgfx/ultrasonics:beta
    container_name: ultrasonics
    restart: unless-stopped
    mem_limit: 1g

    ports:
      - 5000:5000

    volumes:
      - /path/to/config:/config

    environment:
      - ENCRYPTION_KEY=auto
      - AUTH_SOURCE=bootstrapped
      - PUID=1000
      - PGID=1000
```

What changed:

- **`image:`** ends in `:beta`, version 2's tag until 2.0.0 is out.
- **`ENCRYPTION_KEY`** and **`AUTH_SOURCE`** are new, and version 2 won't start without them. [The two settings it needs](/install#the-two-settings-it-needs) says what each value means.
- **`PUID` and `PGID`** now do something. Version 1 ignored them and ran as root. Version 2 runs as this user and group, `1000` if they're blank or not set. See below for what to set them to.
- **The `/plugins` volume** is gone. Version 2 doesn't load plugins from a folder. You can delete that line.
- **`mem_limit`** is new: see [the memory limit](/install#the-memory-limit).
- **`version:`** is no longer used by Compose. You can delete that line.

If you mounted music or playlist folders for version 1, keep those lines as they are. Imported applets use the same paths inside the container. Version 2 needs to be able to read them, and write to the ones an output writes to, so set `PUID` and `PGID` to their owner. To find it, run this for each folder on the left of a `volumes:` line, other than the config and plugins directories:

```sh
ls -nd /path/to/music
```

The third and fourth columns are its user and group, such as `1000 1000`, or on a Mac your own, such as `501 20`. Put them in the same form as the other lines:

```yaml
      - PUID=501
      - PGID=20
```

If your folders have different owners, or you'd rather run as root as version 1 did, set both to `0`. If you mount no folders, leave them at `1000`.

You don't need to change the config directory's owner: version 2 makes it belong to `PUID` and `PGID` each time it starts. This changes only who owns the files, not what's in them. Version 1 can still read them if you go back.

If your version 1 compose file sets `TZ`, keep it: imported schedules keep to that time zone. Without it they use UTC, as version 1 did.

### if you change only the tag

If you change `image:` and nothing else, the container stops straight away, restarts, and stops again. Its log says:

```
ultrasonics 2.0.0-beta.1
This looks like an upgrade from ultrasonics 1. Version 2 needs two settings that version 1 did not
have, ENCRYPTION_KEY and AUTH_SOURCE, and starts once everything listed below is fixed. Nothing has
been imported, and the version 1 database has not been changed. The steps are at:
  https://xdgfx.github.io/ultrasonics/v1/upgrading
To stay on version 1, use the image tag :1 instead.

ultrasonics cannot start until these are fixed:

ENCRYPTION_KEY
  ENCRYPTION_KEY is not set. It encrypts your service credentials at rest. Set it to this freshly generated key:
  ENCRYPTION_KEY=…
or to "auto" to keep a key file beside the database, which a backup of the data directory then carries with it.

AUTH_SOURCE
  AUTH_SOURCE is not set. Set AUTH_SOURCE to one of:
  bootstrapped  no login: whoever reaches the app is its owner. For a trusted network.
  proxy         a reverse proxy in front (Authelia, Authentik) logs people in; set TRUSTED_PROXIES too.
```

The log repeats this each time the container restarts, with a new key each time. You don't need the key: `auto` makes one for you.

At this point nothing has been imported, and `ultrasonics.db` hasn't been changed. Make the rest of the changes above and start it again.

## 3. start it and find the import

```sh
docker compose pull
docker compose up -d
docker compose logs ultrasonics
```

The log says how many applets were imported and skipped, such as:

```
Imported 6 applets from v1, disabled, and skipped 3. The report is at /config/v1-import-report.md.
```

Open `http://<your machine>:5000`. The applets list shows a banner until you dismiss it:

> v1 import: imported 6 applets from ultrasonics v1, disabled until you check them, and skipped 3. the report says what needs your attention.

Choose **report** to read the report. It's also in your config directory as `v1-import-report.md`, and at `http://<your machine>:5000/v1-import`.

## 4. work through the report

The report has a section for each kind of thing to do. Only the sections that apply to you are there.

- **Services to reconnect**: open **settings**, and under **services:** choose **connect** beside each service the report lists. Spotify needs an app of your own: [Spotify's page](/plugins/spotify#connecting) has every step.
- **API keys to supply**: the same, for Last.fm. [Last.fm's page](/plugins/lastfm#connecting) says how to get a key.
- **Webhooks dropped**: open each applet listed, choose **+ webhook** in the **when:** column, and give the new address to whatever called the old one. See [webhooks](/schedules-and-webhooks#webhooks).
- **Schedules**: how many time triggers became schedules, and any whose interval changed, such as every 1.5 hours becoming every 2 hours. Version 2 runs whole hours, days or weeks. A trigger that had no start time counts from the moment of the import.
- **Filters that need a manual edit**: open each applet listed, choose its input, and rewrite the filter as a [name filter](/plugins/#name-filter), with each alternative as its own pattern. For example:
  - `^(Chill|Focus) Mix 20\d\d$` becomes `Chill Mix 20??, Focus Mix 20??`, with a `?` for each `\d`.
  - `^Road ?trip$` becomes `Road trip, Roadtrip`, since in version 1 a `?` made the character before it optional.
  - `^(Chill ?out|Focus) 20\d\d$` combines both: `Chill out 20??, Chillout 20??, Focus 20??`.
- **Plugin settings**: settings that came across with a note, such as a folder path to check. To change one, open **settings**, and choose **✎** beside the plugin under **plugins:**.
- **Settings that failed their plugin's checks**: fix each setting the report names. An applet's settings are in the applet. A plugin's own settings are under **settings**, with **✎** beside the plugin under **plugins:**.
- **Skipped applets**: each one's reason and version 1 settings. Build a new applet if you still want it. [What was dropped from v1](/v1/dropped) says what to use instead.

Each imported applet may also have notes under **Imported applets**, such as a Spotify input that needs playlist links. Spotify's own playlists, such as Discover Weekly, can't be read: see [Spotify's development mode](/plugins/spotify#development-mode).

Plex isn't under **Services to reconnect**, because its connection came across. **settings** shows it with **✓**. Its form doesn't show the saved server address or token, so leave it as it is. If you used both of version 1's Plex plugins with different servers, version 2 keeps one of the two servers, and every Plex applet uses it. The report's **Plugin settings** says which, and which applets moved to it.

## 5. check each applet, then enable it

For each applet:

1. Open it with **✎** beside it on **applets**. An input or output whose service isn't connected yet shows `⚠` and the service's name, such as `⚠ spotify not connected`: connect it first.
2. Choose **▶ run now**, and read the run as it happens. [Reading a run](/applets#reading-a-run) says what each part means.
3. If it did what you expected, turn **enabled** on, beside the name, and choose **save**. Its schedule and webhook now run it.

## going back to v1

`ultrasonics.db` is never changed by version 2, so version 1 starts with your applets as you left them.

1. `docker compose down`.
2. In the compose file, change `image:` to `ghcr.io/xdgfx/ultrasonics:1`. If you had third-party plugins, put back the `/plugins` line under `volumes:`.
3. `docker compose up -d`.

Version 1 runs any applet whose time trigger is due as soon as it starts.

The other lines you added for version 2 don't affect version 1. Version 2's files stay in the config directory. If you upgrade again later, version 2 keeps what it imported the first time, and doesn't import again.

## importing again

Version 2 imports only once, on its first start, and keeps a note that it did. To import again, such as after going back to version 1 and changing your applets there, start version 2 without its database:

```sh
docker compose down
mv /path/to/config/ultrasonics-v2.db /path/to/config/ultrasonics-v2.db.old
docker compose up -d
```

This loses everything you did in version 2: connected services, changes to imported applets, new applets, schedules, webhooks and runs. Delete `ultrasonics-v2.db.old` once you're sure you don't need it.

## a v1 install outside Docker

Version 1 kept its database in `config/ultrasonics.db` in the directory you installed it in, such as `/opt/ultrasonics/config/ultrasonics.db`.

1. Stop version 1.
2. [Install version 2](/install), but don't start it yet.
3. Copy the database into version 2's config directory:

   ```sh
   mkdir -p config
   cp /opt/ultrasonics/config/ultrasonics.db config/
   ```

4. `docker compose up -d`, then carry on from [3. start it and find the import](#_3-start-it-and-find-the-import).

Or mount version 1's config directory into the container and set `V1_DATABASE` to the database's path inside it:

```yaml
    volumes:
      - ./config:/config
      - /opt/ultrasonics/config:/v1
    environment:
      V1_DATABASE: /v1/ultrasonics.db
```

Version 1's folder paths, such as a playlist folder, were paths on your machine. After the import, mount those folders and change each applet's paths to the paths inside the container.

## latest under an auto-updater

Until 2.0.0, the `latest` tag is version 1. When 2.0.0 is out, `latest` becomes version 2.

If an auto-updater such as Watchtower pulls `latest` for you, it will move you to version 2 that day without asking. The container then stops, as in [if you change only the tag](#if-you-change-only-the-tag), with nothing imported and nothing changed. To choose when you move:

- to stay on version 1, set `image:` to `ghcr.io/xdgfx/ultrasonics:1`;
- to move to version 2, follow this page.
