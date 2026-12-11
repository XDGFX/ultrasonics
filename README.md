<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/logo-dark.svg">
    <img alt="ultrasonics" src="docs/assets/logo-light.svg" width="930">
  </picture>
</p>

ultrasonics syncs music playlists between services by chaining plugins into an applet, which runs on
a schedule, on an inbound webhook or as a manual run.

On your own Windows PC, Mac or Linux computer, download the app from the newest 2.x release on the
[releases page](https://github.com/XDGFX/ultrasonics/releases) and open it. It opens ultrasonics in
your browser. [Install](https://xdgfx.github.io/ultrasonics/install#as-an-app) says which file to
pick and how to open it the first time, since the app isn't signed. Its schedules run while the app
is running, with or without its browser tab, but not while your computer is asleep or off.

To keep them running on a home server that's always on, use Docker Compose:

```yaml
services:
  ultrasonics:
    image: ghcr.io/xdgfx/ultrasonics:beta
    restart: unless-stopped
    mem_limit: 1g
    ports:
      - "5200:5000"
    volumes:
      - ./config:/config
```

Save that as `compose.yaml`, run `docker compose up -d`, and open `http://<your server>:5200`.
There's no login, so keep port 5200 on a network you trust.
Everything else is in the docs: **https://xdgfx.github.io/ultrasonics/**

> [!IMPORTANT]
> **Running v1?** 2.0 is in beta, under the `beta` tag. `latest` stays v1 until 2.0.0 is
> released. Changing the tag alone works: 2.0 starts, imports your applets disabled, and leaves
> v1's database unchanged. Read [upgrading from v1](https://xdgfx.github.io/ultrasonics/v1/upgrading)
> before you pull. To stay on v1, keep the tag you run now. v1's code is
> on the [`v1` branch](https://github.com/XDGFX/ultrasonics/tree/v1) and gets no further fixes,
> security fixes included.

## How it works

An **applet** is a saved sync. It has one or more **inputs**, which read playlists from a service; zero
or more **modifiers**, which change those playlists on the way through; and one or more **outputs**,
which write them to a service. Each part is a plugin, and every plugin passes playlists to the
next as a song dict, the one shape every plugin reads and writes.

An applet's **triggers** decide when it runs: a schedule (every N hours, days or weeks), an
inbound webhook with its own secret, or both. You can also start a manual run. Each run has a view
that shows every stage, what each output wrote, its unmatched songs, and the log.

![The run view of a fake run: a Spotify input, a playlist-merger modifier and a Plex output, with each playlist's matched and unmatched songs](docs/assets/run-view.png)

## Plugins

| Plugin | Input reads | Modifier changes | Output writes |
|---|---|---|---|
| [apple-music](https://xdgfx.github.io/ultrasonics/plugins/apple-music) | Shared Apple Music playlists, by link | | |
| [custom-file](https://xdgfx.github.io/ultrasonics/plugins/custom-file) | | | Text files, one line per song in a pattern you set |
| [deezer](https://xdgfx.github.io/ultrasonics/plugins/deezer) | Public Deezer playlists, by link | | |
| [folder-export](https://xdgfx.github.io/ultrasonics/plugins/folder-export) | | | A folder per playlist of its music files and an `.m3u`, for a USB stick or a car |
| [itunes-library](https://xdgfx.github.io/ultrasonics/plugins/itunes-library) | Playlists from a library exported from Music or iTunes as XML | | |
| [lastfm](https://xdgfx.github.io/ultrasonics/plugins/lastfm) | Loved, top or recent tracks from a Last.fm profile | Adds songs similar to each playlist's | |
| [local-music-database](https://xdgfx.github.io/ultrasonics/plugins/local-music-database) | | Finds each song's file in your music folder | |
| [local-playlists](https://xdgfx.github.io/ultrasonics/plugins/local-playlists) | `.m3u` and `.m3u8` files in a folder | | `.m3u` and `.m3u8` files in a folder |
| [log-tracks](https://xdgfx.github.io/ultrasonics/plugins/log-tracks) | | | Nothing. It logs each playlist's songs, for a dry run |
| [playlist-merger](https://xdgfx.github.io/ultrasonics/plugins/playlist-merger) | | Combines playlists that share a name | |
| [plex](https://xdgfx.github.io/ultrasonics/plugins/plex) | Playlists on a Plex Media Server | | Playlists on a Plex Media Server |
| [spotify](https://xdgfx.github.io/ultrasonics/plugins/spotify) | Your playlists, playlists you link, or your Liked Songs | | Playlists on your account |
| [subsonic](https://xdgfx.github.io/ultrasonics/plugins/subsonic) | Playlists on a Subsonic-compatible server, such as Navidrome | | Playlists on that server |
| [tidal](https://xdgfx.github.io/ultrasonics/plugins/tidal) | Your playlists, playlists you link, or your favourite tracks | | Playlists on your account |
| [webhook-output](https://xdgfx.github.io/ultrasonics/plugins/webhook-output) | | | Each run's playlists, as signed JSON sent to an address you choose |
| [youtube](https://xdgfx.github.io/ultrasonics/plugins/youtube) | Your playlists, playlists you link, or your Liked videos | | Playlists on your account |

## Upgrading from v1

Keep your v1 `/config` volume and change the image tag. On first start 2.0 imports your
applets once, disabled, and never changes v1's database, so going back to v1 is a tag change.
Spotify now needs your own Spotify app, and Last.fm your own API key.
The [migration guide](https://xdgfx.github.io/ultrasonics/v1/upgrading) has every step.

## Getting help

Open an [issue](https://github.com/XDGFX/ultrasonics/issues/new). Say which version you run, as the
settings screen shows it, which plugins the applet uses, what you expected and what happened, and
paste the log from the run view. Read what you paste first, and never paste a token, an API key,
a webhook address or your server's address.

## Development

ultrasonics is TypeScript on [Bun](https://bun.sh), with a Vue front end. With Bun installed:

```sh
bun install
bun run test
bun run check
```

Read [`AGENTS.md`](AGENTS.md) for the rules every change follows, and [`docs/`](docs/) for the
decisions and plans behind them.

## Licence

GPL-3.0. See [`LICENSE`](LICENSE).
