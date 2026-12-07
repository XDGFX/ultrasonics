# install with docker compose

ultrasonics runs in Docker. You need Docker with Compose, on a machine on a network you trust, such as your home network.

Running version 1? Follow [upgrading from v1](/v1/upgrading) instead.

## install

1. Make a directory for ultrasonics and go into it:

   ```sh
   mkdir ultrasonics
   cd ultrasonics
   ```

2. Make a file called `compose.yaml` in it with a text editor, such as `nano compose.yaml`, and paste in this:

   <<< @/../../../compose.yaml

   If port 5000 is already in use on your machine, change the number on the left of `"5000:5000"` under `ports:`. For port 8080, write `"8080:5000"`, and open port 8080 below instead of 5000.

3. If you want the local plugins to read or write files on your machine, mount those folders now: do steps 1 to 3 of [your music and playlist folders](#your-music-and-playlist-folders), then come back here. You can also do it later.

4. Start it:

   ```sh
   docker compose up -d
   ```

   Compose pulls the image, makes a `config` directory beside `compose.yaml`, and starts ultrasonics.

5. Open `http://<your machine>:5000` in a browser, using the port you chose. `<your machine>` is the name or IP address of the machine running Docker, or `localhost` on that machine itself. [First run](/first-run) picks up from there.

If the page doesn't open, read the log:

```sh
docker compose logs ultrasonics
```

- **`ultrasonics is listening on http://localhost:5000/`** means it started. That's the address inside the container: open your machine's address and port, as in step 5.
- **`ultrasonics cannot start until these are fixed:`** means the container stopped. The lines after it say which setting to fix: see [the container exits, naming a setting](/troubleshooting#the-container-exits-naming-a-setting).

Whenever you change `compose.yaml`, run `docker compose up -d` again for the change to take effect.

## the two settings it needs

ultrasonics won't start without these. The example compose file sets both.

- **`ENCRYPTION_KEY`** encrypts the passwords, tokens and keys you give ultrasonics for your services.
  - `auto` makes a key the first time ultrasonics starts and keeps it in `config/ultrasonics.key`. A backup of `config` then holds the key too.
  - Or set it to 64 hex characters, which `openssl rand -hex 32` makes. Store the key somewhere safe, apart from your backups.

  Without the key, ultrasonics can't read your saved connections, and you'd connect each service again.

- **`AUTH_SOURCE`** says who may use ultrasonics.
  - `bootstrapped`: there's no login, and whoever can reach the port is the owner. Use this on a network you trust. [First run](/first-run#why-there-is-no-login) says more.
  - `proxy`: a reverse proxy in front of ultrasonics logs people in. See [behind a reverse proxy](/reverse-proxy).

## the config directory

`./config` on your machine is `/config` in the container. It holds:

- `ultrasonics-v2.db`, the database: your applets, runs, schedules and connections;
- `ultrasonics.key`, the key, if `ENCRYPTION_KEY` is `auto`;
- the copies of the database kept before each update (see [updating](#updating));
- `accounts`, where some plugins keep their own files.

To back it up, stop ultrasonics and copy the whole directory:

```sh
docker compose stop
cp -a config config-backup
docker compose start
```

If you set your own `ENCRYPTION_KEY`, keep a copy of the key too. A backup is no use without it.

## your music and playlist folders

The local plugins can only see folders you mount into the container:

- [local playlists](/plugins/local-playlists) reads and writes playlist files;
- [local music database](/plugins/local-music-database) reads your music files;
- [iTunes library](/plugins/itunes-library) reads a library you exported from Music or iTunes;
- [custom file](/plugins/custom-file) and [folder export](/plugins/folder-export) write into a folder.

ultrasonics runs as the user `PUID` and the group `PGID`, both `1000` unless you set them. That user needs to be able to read the folders, and write to the ones a plugin writes to.

To mount a folder:

1. Find who owns it, giving its full path:

   ```sh
   ls -nd /path/to/music
   ```

   The third and fourth columns are its user and group, such as `1000 1000`. On a Mac, they're your own user and group, such as `501 20`. Use them the same way.

2. Under `volumes:` in `compose.yaml`, remove the `#` and the space after it from each line you need, so it lines up with `- ./config:/config`, and change the path on the left to the folder's full path on your machine, starting with `/`. For example:

   ```yaml
       volumes:
         - ./config:/config
         - /path/to/music:/music
   ```

3. If the user and group aren't `1000 1000`, remove the `#` and the space after it from the `PUID` and `PGID` lines under `environment:`, and set them to the two numbers:

   ```yaml
         PUID: "1001"
         PGID: "1001"
   ```

4. Run `docker compose up -d`.
5. In the plugin's settings, use the path on the right, such as `/music`.

`PUID: "0"` runs ultrasonics as root, which can read and write anything you mount. ultrasonics makes `config` belong to `PUID` and `PGID` each time it starts, so you don't need to change that yourself.

## the memory limit

`mem_limit: 1g` caps the container at 1 GB of memory, so one plugin can't take all of your machine's memory. A run that needs more makes the container restart, and that run shows as **interrupted**. If one applet's runs keep being interrupted, raise it, such as to `2g`, and run `docker compose up -d`.

## updating

```sh
docker compose pull
docker compose up -d
```

If the new version changes how the database is stored, ultrasonics first copies the database beside it, such as `config/ultrasonics-v2.db.pre-0000_initial`, then makes the change. These copies are never deleted for you. Once the new version has worked for a while, you can delete them.

To go back to the version you had:

1. `docker compose down`.
2. In `config`, rename the newest copy back to `ultrasonics-v2.db`, replacing the one there. Anything you changed since the update is lost.
3. In `compose.yaml`, change `:beta` in `image:` to the version you had, such as `:2.0.0-beta.1`. The first line of the log says which version was running.
4. `docker compose up -d`.

## every setting

Set these under `environment:` in `compose.yaml`, then run `docker compose up -d`. Leave out any you don't need.

| setting | what it does | when not set |
|---|---|---|
| `ENCRYPTION_KEY` | Encrypts your saved connections. `auto`, or 64 hex characters. See [the two settings](#the-two-settings-it-needs). | won't start |
| `AUTH_SOURCE` | Who may use ultrasonics: `bootstrapped` or `proxy`. See [the two settings](#the-two-settings-it-needs). | won't start |
| `TRUSTED_PROXIES` | The address of your reverse proxy. Needed with `AUTH_SOURCE: proxy`. See [behind a reverse proxy](/reverse-proxy#the-settings). | no proxy is trusted |
| `PROXY_USER_HEADER` | The header your reverse proxy puts the logged-in user's name in. | `Remote-User` |
| `PUID` | The user ultrasonics runs as. See [your music and playlist folders](#your-music-and-playlist-folders). | `1000` |
| `PGID` | The group ultrasonics runs as. | `1000` |
| `UPDATE_CHECK` | `off` stops ultrasonics asking GitHub, about once a day, whether a newer version is out. | `on` |
| `LOG_LEVEL` | `debug` writes more detail to the log. | the usual detail |
| `TZ` | The time zone schedules imported from version 1 keep to, such as `Europe/London`. Schedules you add take your browser's time zone. | `UTC` |
| `V1_DATABASE` | Where version 1's database is, to import it. See [upgrading from v1](/v1/upgrading#a-v1-install-outside-docker). | `/config/ultrasonics.db` |
| `DATA_DIR` | Where ultrasonics keeps its data inside the container. Leave it as it is. | `/config` |
| `PORT` | The port ultrasonics listens on inside the container. To change the port you open, change `ports:` instead. | `5000` |
