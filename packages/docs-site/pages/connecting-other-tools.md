# connecting other tools

A few outputs hand a run's playlists to another tool. These are the common cases.

The [webhook output](/plugins/webhook-output) isn't the applet's [webhook](/schedules-and-webhooks#webhooks). That one starts a run. This one sends what a run produced. Before you use it, connect it under **settings** with a **signing secret**, as [its page](/plugins/webhook-output#connecting) shows.

Outputs run top to bottom, so put the webhook output last.

## a car, a USB stick or a portable player

This copies music files you already have on your server. It can't download songs from a streaming service.

1. Have a folder to export into. In the app, any folder on your computer will do. In Docker, mount one, such as `/export`, once, when ultrasonics is installed: [the folder export's page](/plugins/folder-export#output) shows how.
2. In an applet, choose **+ input** and pick the playlists you want.
3. If they come from a streaming service, rather than your own music files, choose **+ modifier** and pick **local-music-database**. It finds each song's file in your music folder, once you've set its **music folder** as [its page](/plugins/local-music-database#modifier) shows.
4. Choose **+ output**, pick **folder-export**, and enter the folder as **export folder**.
5. Choose **save**, then **▶ run now**.
6. Copy the playlist folders from the export folder onto your stick.

Files are copied as they are. A player that can't play a format skips those songs: many car stereos can't play FLAC.

## a downloader's watch list

For a downloader that reads a list file from a folder it watches:

- In Docker, mount that folder into ultrasonics too. The app can use it as it is.
- Add a [**custom-file**](/plugins/custom-file) output, with **folder** set to that folder.
- Set **line pattern** to the line the downloader expects, such as `{artist} - {title}` or `{id.spotify}`.

For a downloader with an HTTP API:

- Run a small listener or automation tool that takes the webhook output's request and makes the downloader's own requests from it.
- Add [**webhook-output**](/plugins/webhook-output) as the last output, with **address** set to the listener.

## a tool you run from the command line

ultrasonics doesn't run commands itself ([here's why](/v1/dropped#system-command)). Instead:

1. On your server, run a small listener that runs a command when a request arrives.
2. Have it check each request's signature against your signing secret, and refuse any that doesn't match. [The webhook output's page](/plugins/webhook-output#checking-the-signature) has the check.
3. Have it answer straight away, then run your command with the request's body, which lists every playlist that has songs.
4. Add **webhook-output** as the applet's last output, with **address** set to the listener, such as `http://192.168.1.10:9000/hooks/ultrasonics`.

In Docker, use your server's network address, not `localhost`: inside the ultrasonics container, `localhost` is the container itself. In the app, `localhost` is your computer, so a listener on the same computer can use it.
