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

   If port 5200 is already in use on your machine, change the number on the left of `"5200:5000"` under `ports:`. For port 8080, write `"8080:5000"`, and open port 8080 below instead of 5200. Leave the `5000` on the right as it is: that's the port inside the container.

3. If you want the local plugins to read or write files on your machine, mount those folders now: do steps 1 to 3 of [your music and playlist folders](#your-music-and-playlist-folders), then come back here. You can also do it later.

4. Start it:

   ```sh
   docker compose up -d
   ```

   Compose pulls the image, makes a `config` directory beside `compose.yaml`, and starts ultrasonics.

5. Open `http://<your machine>:5200` in a browser, using the port you chose. `<your machine>` is the name or IP address of the machine running Docker, or `localhost` on that machine itself. [First run](/first-run) picks up from there.

If the page doesn't open, read the log:

```sh
docker compose logs ultrasonics
```

- **`ultrasonics is listening on http://localhost:5000/ (auth source bootstrapped)`** means it started. That's the address inside the container: open your machine's address and port, as in step 5.
- **`ultrasonics cannot start until these are fixed:`** means the container stopped. The lines after it say which setting to fix: see [the container exits, naming a setting](/troubleshooting#the-container-exits-naming-a-setting).

Whenever you change `compose.yaml`, run `docker compose up -d` again for the change to take effect.

## the encryption key

ultrasonics encrypts the passwords, tokens and keys you give it for your services. It makes a key the first time it starts and keeps it in `config/ultrasonics.key`, so a backup of `config` holds the key too.

Without the key, ultrasonics can't read your saved connections. If the key file is missing while the database holds connections, ultrasonics doesn't start: see [the container exits, naming a setting](/troubleshooting#the-container-exits-naming-a-setting).

To keep the key apart from your backups:

1. In `compose.yaml`, remove the `#` and the space after it from `environment:` and from the `ENCRYPTION_KEY` line, if they have one.
2. Replace everything after `ENCRYPTION_KEY: ` on that line with 64 hex characters:
   - on a new install, the output of `openssl rand -hex 32`, run on any machine;
   - on an install with connections, the key in `config/ultrasonics.key`, or you'd connect each service again.
3. Run `docker compose up -d`.
4. Store the key somewhere safe, such as a password manager.
5. Once the log shows ultrasonics has started, delete the key file, if it's there:

   ```sh
   rm config/ultrasonics.key
   ```

   If that's refused, run it as `sudo rm config/ultrasonics.key`.

Once you set it, keep the line: it's the only copy of the key ultrasonics has.

## who can use it

There's no login: whoever can reach the port is the owner. Keep ultrasonics on a network you trust. [First run](/first-run#why-there-is-no-login) says more.

To put a login in front, set up a reverse proxy, then switch **auth source** to `proxy` in **settings**. See [behind a reverse proxy](/reverse-proxy).

`AUTH_SOURCE` in `compose.yaml` sets the auth source instead:

- it wins, and **settings** shows it as `set by AUTH_SOURCE`;
- `AUTH_SOURCE: bootstrapped` is the way back in if a change locks you out: see [a 401 behind a proxy](/troubleshooting#a-401-behind-a-proxy).

An older `compose.yaml` sets `AUTH_SOURCE: bootstrapped` and `ENCRYPTION_KEY: auto`. Both still work. To choose the auth source in **settings**, delete the `AUTH_SOURCE` line and run `docker compose up -d`.

## the config directory

`./config` on your machine is `/config` in the container. It holds:

- `ultrasonics-v2.db`, the database: your applets, runs, schedules and connections;
- `ultrasonics.key`, the encryption key, unless you set `ENCRYPTION_KEY` yourself;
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

3. If the user and group aren't `1000 1000`, remove the `#` and the space after it from the `environment:` line and the `PUID` and `PGID` lines under it, and set them to the two numbers:

   ```yaml
       environment:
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

Set these under `environment:` in `compose.yaml`, removing the `#` and the space after it from `environment:` if it has one, then run `docker compose up -d`. Leave out any you don't need.

`AUTH_SOURCE`, `TRUSTED_PROXIES` and `PROXY_USER_HEADER` set here can't be changed in **settings**, which says so, such as `set by AUTH_SOURCE in your configuration.`

| setting | what it does | when not set |
|---|---|---|
| `ENCRYPTION_KEY` | Encrypts your saved connections: 64 hex characters. `auto` is the same as leaving it out. See [the encryption key](#the-encryption-key). | makes a key and keeps it in `config/ultrasonics.key` |
| `AUTH_SOURCE` | Who may use ultrasonics: `bootstrapped` or `proxy`. See [who can use it](#who-can-use-it). | what you choose in settings, `bootstrapped` until you do |
| `TRUSTED_PROXIES` | The address of your reverse proxy. See [behind a reverse proxy](/reverse-proxy#the-settings). | the addresses in settings |
| `PROXY_USER_HEADER` | The header your reverse proxy puts the logged-in user's name in. | the header in settings, `Remote-User` until you change it |
| `PUID` | The user ultrasonics runs as. See [your music and playlist folders](#your-music-and-playlist-folders). | `1000` |
| `PGID` | The group ultrasonics runs as. | `1000` |
| `UPDATE_CHECK` | `off` stops ultrasonics asking GitHub, about once a day, whether a newer version is out. | `on` |
| `LOG_LEVEL` | `debug` writes more detail to the log. | the usual detail |
| `TZ` | The time zone schedules imported from version 1 keep to, such as `Europe/London`. Schedules you add take your browser's time zone. | `UTC` |
| `V1_DATABASE` | Where version 1's database is, to import it. See [upgrading from v1](/v1/upgrading#a-v1-install-outside-docker). | `/config/ultrasonics.db` |
| `DATA_DIR` | Where ultrasonics keeps its data inside the container. Leave it as it is. | `/config` |
| `PORT` | The port ultrasonics listens on inside the container. To change the port you open, change `ports:` instead. | `5000` |
