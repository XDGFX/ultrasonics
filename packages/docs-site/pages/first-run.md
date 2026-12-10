# first run

This page picks up once ultrasonics is running (see [install](/install)).

## what opens

The app opens ultrasonics in your browser by itself. With Docker Compose, open `http://<your machine>:5200` in a browser, or the port you chose. Until you've saved an applet, ultrasonics opens on **welcome**, which has one button: **make your first applet**. You don't connect anything first: the builder asks for a service when a plugin you pick needs one.

Once you've saved an applet, ultrasonics opens on **applets**, the list of your applets, instead.

## why there is no login

ultrasonics starts with no login. This means whoever can reach port 5200 is the owner of this install, and nobody is asked to log in. An install has one account, created the first time it starts.

That's fine on a network you trust, such as your home network. If anyone you don't trust can reach the port, put a reverse proxy with a login in front of ultrasonics and switch the auth source to `proxy` in settings: see [behind a reverse proxy](/reverse-proxy). Your applets and connections are kept when you switch.

## the exposure banner

While the auth source is `bootstrapped`, a request from a public address is still let in, but ultrasonics writes a warning to the container's log and shows a banner on every screen until you press **dismiss**:

> ⚠ this instance was reached from the public address `203.0.113.7` at today 09:14, while it asked nobody to log in. anyone who could reach it could use it.

It means someone reached ultrasonics from outside your private network, and could have used it just as you can. If you didn't expect that, stop publishing the port to the internet, or put ultrasonics [behind a reverse proxy](/reverse-proxy) with a login.

The banner is a warning, not a block, and it can be wrong both ways:

- **No banner doesn't mean the install is private.** A request through a reverse proxy comes from the proxy's private address, and Docker can make requests to a published port appear to come from its own gateway. Either way, a request from the internet can raise no banner.
- **A banner doesn't always mean the internet.** Private addresses are loopback, the ranges home routers use (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`), link-local, IPv6 unique local addresses (`fc00::/7`), and `100.64.0.0/10`, which Tailscale uses. A device on your own network that connects over a global IPv6 address counts as public.

## connecting a service

A service is something a plugin signs in to, such as Spotify or your Plex server. You connect each one once, and every applet that uses it shares the connection.

The builder asks when you need to: a plugin whose service isn't connected shows **⚠ not connected**, and its panel has a **connect** link. Once connected, the wizard offers **back to** your applet, which comes back as you left it, unsaved changes included.

You can also connect ahead of time. Open **settings**. **services:** lists each service, whether it's connected, and which plugins use it. Choose **connect** beside one to open its wizard:

- **Spotify** needs an app you register with Spotify yourself. The wizard shows the redirect URI to give that app and asks for its client ID, then sends you to Spotify to approve. [Spotify's page](/plugins/spotify#connecting) has every step.
- **Plex, Last.fm and Subsonic** need details you type in, such as a server address and a token or key. **test and save** tries them against the service, and keeps nothing if they don't work. Each plugin's page says where to find them: [Plex](/plugins/plex#connecting), [Last.fm](/plugins/lastfm#connecting), [Subsonic](/plugins/subsonic#connecting).

When it works, the wizard says **✓ connected.** When it doesn't, it gives the service's reason. Some plugins, such as Deezer's input and the local plugins, need no service at all.

What you type is encrypted with your key before it's stored. Passwords, tokens and keys are never shown again.

## your first applet

1. On **welcome**, choose **make your first applet** (or, once you have applets, **new applet** on the applets list).
2. Replace `new applet` in the **name:** box at the top with a name of your own.
3. In the **inputs:** column, choose **+ input** and pick a plugin from the panel on the right. Fill in its settings there.
4. In the **outputs:** column, choose **+ output** and do the same.
5. Choose **save**. The sentence above the columns now reads something like `take local-playlists, and put it in plex, manual only`.
6. Choose **▶ run now**. ultrasonics opens the run and shows it as it happens.

[Building an applet](/applets) explains each column, how to read a run, and how a run can end. To run the applet automatically, add a schedule or a webhook: see [schedules and webhooks](/schedules-and-webhooks).
