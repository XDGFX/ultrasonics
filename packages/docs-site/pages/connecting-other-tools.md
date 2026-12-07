# connecting other tools

Two outputs hand a run's playlists to something else:

- [**folder-export**](/plugins/folder-export) copies the music files into a folder, ready for a USB stick.
- [**webhook-output**](/plugins/webhook-output) sends the playlists to an address you choose, as signed JSON. Connect it once under **settings** with a **signing secret**, as [its page](/plugins/webhook-output#connecting) shows.

The webhook output isn't the applet's [webhook](/schedules-and-webhooks#webhooks). That one starts a run. This one sends what a run produced.

Outputs run top to bottom, so put the webhook output last. Everything above it has finished by the time its request arrives.

## a car, a USB stick or a portable player

1. Have a folder mounted to export into, such as `/export`. It's set up once, when ultrasonics is installed: [the folder export's page](/plugins/folder-export#output) shows how.
2. In an applet, choose **+ input** and pick the playlists you want.
3. If they come from a service such as Spotify, rather than your own music files, choose **+ modifier** and pick **local-music-database**. It finds each song's file in your music folder.
4. Choose **+ output**, pick **folder-export**, and enter the folder as **export folder**.
5. Choose **save**, then **▶ run now**.
6. Copy the playlist folders from the export folder onto your stick.

Each playlist gets a folder of its own, with its songs numbered in order and a playlist file.

Files are copied as they are. A player that can't play a format skips those songs: many car stereos can't play FLAC.

## a downloader's watch list

For a downloader that reads a list file from a folder it watches:

- Mount that folder into ultrasonics too.
- Add a [**custom-file**](/plugins/custom-file) output, with **folder** set to that folder.
- Set **line pattern** to the line the downloader expects, such as `{artist} - {title}` or `{id.spotify}`.

For a downloader with an HTTP API:

- Run a small listener or automation tool that takes the webhook output's request and makes the downloader's own requests from it.
- Add **webhook-output** as the last output, with **address** set to the listener.

## a tool you run from the command line

ultrasonics won't run a command itself: on a default install there's no login, so anyone who could reach it could run any command. See [what was dropped from v1](/v1/dropped#system-command). Instead:

1. On your server, run a small listener that runs a command when a request arrives.
2. Have it check each request's signature against your signing secret, and refuse any that doesn't match. [The webhook output's page](/plugins/webhook-output#checking-the-signature) has the check.
3. Have it answer straight away, then run your command with the request's body, which lists every playlist and its songs.
4. Add **webhook-output** as the applet's last output, with **address** set to the listener, such as `http://192.168.1.10:9000/hooks/ultrasonics`.

Use your server's network address, not `localhost`. Inside the ultrasonics container, `localhost` is the container itself.
