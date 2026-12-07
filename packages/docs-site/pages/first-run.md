# first run

This page picks up once the container is running (see [install with docker compose](/install)). It walks through what you see when you first open ultrasonics, why it doesn't ask you to log in, and how to get from there to a first run of your first applet.

## what opens

Open `http://<your machine>:5000` in a browser. Until you've saved an applet, ultrasonics opens on **welcome**, which says:

> welcome. this ultrasonics is yours — nothing to log in to.

Below that is a numbered list of steps. There's one **connect** step for each service a plugin needs, such as `connect spotify · for spotify`, and then **make an applet**. Each step links to where you do it. A service you've connected is ticked, and the first step you haven't done yet is marked. You don't have to connect every service, only the ones your applets will use.

Once you've saved an applet, ultrasonics opens on **applets** instead, which is the list of your applets.

## why there is no login

Your compose file sets `AUTH_SOURCE: bootstrapped`. With that setting, whoever can reach port 5000 is the owner of this install, and nobody is asked to log in. ultrasonics has no login screen of its own, and an install holds one account, which it creates the first time it starts.

`bootstrapped` is the right choice on a network you trust, like your home network. If anyone you don't trust can reach the port, put a reverse proxy with a login in front of ultrasonics and set `AUTH_SOURCE` to `proxy`. [Behind a reverse proxy](/reverse-proxy) shows how. When you switch, your applets and connections stay as they are.

## the exposure banner

While `AUTH_SOURCE` is `bootstrapped`, ultrasonics looks at the address each request comes from. If one comes from a public address, it lets the request in, writes a warning to the container's log, and shows a banner at the top of every screen:

> ⚠ this instance was reached from the public address `203.0.113.7` at today 09:14, while it asked nobody to log in. anyone who could reach it could use it.

The banner keeps the first public address it saw and when, and it stays until you press **dismiss**. The log warns once for each public address while the container runs.

If you see the banner, someone reached ultrasonics from outside your private network and could have used it just as you can. If you didn't expect that, stop publishing the port to the internet, or put ultrasonics [behind a reverse proxy](/reverse-proxy) with a login.

The banner only warns. It doesn't block anything, and it can be wrong in either direction.

**No banner doesn't mean the install is private.** A request through a reverse proxy comes from the proxy's own address, which is private, and Docker can make requests to a published port look as if they come from its own gateway. Either way, a request from the internet can arrive from a private address and raise no banner.

**A banner doesn't always mean the internet.** Private addresses are loopback, the ranges home routers use (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`), link-local, IPv6 unique local addresses (`fc00::/7`), and `100.64.0.0/10`, which Tailscale uses. A device on your own network that connects over a global IPv6 address counts as public.

## connecting a service

A service is something a plugin signs in to, such as Spotify or your Plex server. You connect each one once, and every applet that uses it shares that connection.

Open **settings**. Under **services:** you'll find each service, whether it's connected, and which plugins use it. Choose **connect** beside one to open its wizard. What the wizard asks for depends on the service.

Spotify needs an app you register with Spotify yourself. The wizard's first step, **register an app with spotify**, shows the redirect URI to give that app and then asks for its client ID. Its second step, **connect**, sends you off to Spotify to approve. [Spotify's page](/plugins/spotify#connecting) has every step.

Plex, Last.fm and Subsonic need details you type in, such as a server address and a token or key. For these the wizard's step is **enter your … details**, and **test and save** tries them against the service before it keeps them. Each plugin's page says where to find those details: [Plex](/plugins/plex#connecting), [Last.fm](/plugins/lastfm#connecting), [Subsonic](/plugins/subsonic#connecting).

If signing in at the service works, the wizard says **✓ connected.**, and if it doesn't, you get **✗ couldn't connect:** with the reason. If **test and save** fails, the wizard shows the service's reason above the form and keeps nothing. Some plugins, such as Deezer's input and the local plugins, don't need a service at all.

What you type is encrypted with your `ENCRYPTION_KEY` before it's stored, and a password, token or key is never shown again.

## your first applet

1. On **welcome**, choose **new applet** (or, once you have applets, **new applet** on the applets list).
2. Give it a name in the **name:** box at the top.
3. In the **inputs:** column, choose **+ input** and pick a plugin from the panel on the right. Fill in its settings there.
4. In the **outputs:** column, choose **+ output** and do the same.
5. Choose **save**. The sentence above the columns now reads something like `manual only: take local-playlists, and put it in plex`.
6. Choose **▶ run now**. ultrasonics opens the run and shows it as it happens.

[Building an applet](/applets) explains each column, how to read the run, and what each way a run can end means. If you want the applet to run without you pressing anything, add a schedule or a webhook, as described in [schedules and webhooks](/schedules-and-webhooks).
