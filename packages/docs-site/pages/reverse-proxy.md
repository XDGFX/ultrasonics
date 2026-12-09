# behind a reverse proxy

ultrasonics has no login screen. If you want one, put a reverse proxy that logs people in, such as Authelia, Authentik or Caddy, in front of it, and tell ultrasonics to trust that proxy.

## the settings

Three settings decide who gets in. They're under **auth source** in **settings**, and each has a name you can set in `compose.yaml` instead. One set there wins: **settings** shows it as set by your configuration, and you change it in `compose.yaml`.

- **auth source** (`AUTH_SOURCE`): `proxy` lets a request in only when the proxy says someone logged in.
- **trusted addresses** (`TRUSTED_PROXIES`): the address your proxy connects to ultrasonics from. ultrasonics trusts the login header only from this address, and `proxy` needs one. If the auth source is `proxy` with no trusted address, such as `AUTH_SOURCE: proxy` in `compose.yaml` with none set anywhere, ultrasonics refuses to start:

  ```
  TRUSTED_PROXIES
    AUTH_SOURCE=proxy needs TRUSTED_PROXIES: your reverse proxy's own address, such as 172.30.0.2 in compose.proxy.yaml. Name that one address, not its subnet, and publish no port of ultrasonics' own: anything else that can reach the port from a trusted address is let in as the owner.
  ```

- **login header** (`PROXY_USER_HEADER`): the header your proxy puts the logged-in user's name in. It's `Remote-User`, which Authelia and Authentik send, until you change it.

## switching in settings

1. Set up your reverse proxy in front of ultrasonics, as [the one rule](#the-one-rule-one-address-no-published-port) below says.
2. Open ultrasonics through the proxy, and log in.
3. Open **settings**, and choose **✎** beside **auth source:**.
4. Choose `proxy`, enter your proxy's address under **trusted addresses**, and choose **save**.

ultrasonics refuses the save if it would lock you out. From an address that isn't trusted, such as when you opened ultrasonics on its own port:

```
This request came from 192.168.1.20, which isn't a trusted address. Open ultrasonics through your reverse proxy and save from there, or you'd lock yourself out.
```

From a trusted address, when the proxy hasn't logged you in:

```
This request has no Remote-User header, so your reverse proxy isn't logging you in. Save from a page your proxy has logged you in to, or you'd lock yourself out.
```

The same check applies when you change the trusted addresses or the login header while on `proxy`.

## the one rule: one address, no published port

Anything that connects from a trusted address can send its own `Remote-User` header and get in. So:

- **Trust only your proxy's one address**, such as `172.30.0.2`, not its subnet. The trusted addresses take a comma-separated list of addresses and ranges, but a range such as `172.30.0.0/24` also covers every other container on that network. It also covers Docker's gateway, which traffic to a published port, or from the host, can appear to come from.
- **Publish no port of ultrasonics' own.** Leave out its `ports:`, so only the proxy, on the same Docker network, can reach it.
- **Give the proxy a fixed address**, so the trusted address stays right when the containers are recreated.

## who gets in

With the auth source `proxy`, every request to ultrasonics' API is one of three cases:

| the request comes from | it carries the header | ultrasonics |
|---|---|---|
| a trusted address | with a name in it | lets it in |
| a trusted address | missing or empty | answers `401` |
| any other address | whatever it carries | answers `401` |

The `401` says:

```json
{"message":"Sign in through the reverse proxy in front of ultrasonics; this request did not come through it"}
```

There's no fallback: a proxy set up wrongly locks everyone out rather than letting everyone in. In a browser, the page stays blank. [A 401 behind a proxy](/troubleshooting#a-401-behind-a-proxy) says how to get back in.

The one exception is the [webhook](/schedules-and-webhooks#behind-a-reverse-proxy), which needs no login: its token is enough.

Webhook addresses and the Spotify redirect URI use the address you opened ultrasonics at through the proxy. ultrasonics reads `X-Forwarded-Proto` and `X-Forwarded-Host` for this, from a trusted proxy only.

## one install, one account

The proxy decides who gets in. Whatever name the header carries, ultrasonics uses the install's one account. It logs the name with each request, such as `proxy user "me": GET /api/applets`, but never stores it.

So everyone your proxy lets in shares the same applets and connections. If two people need their own, run two installs, each with its own config directory.

Switching between `bootstrapped` and `proxy` keeps your applets, connections and runs.

## https

ultrasonics serves plain HTTP. HTTPS is your proxy's job: give it a domain name and a certificate, and it serves HTTPS to the browser while it talks to ultrasonics over the Docker network.

HTTPS also makes connecting Spotify simpler. Spotify only sends you back to an HTTPS address or to the machine you're on, so over HTTPS the wizard needs no pasting: see [the redirect URI](/plugins/spotify#the-redirect-uri).

## a worked example: compose.proxy.yaml

`compose.proxy.yaml`, beside `compose.yaml` in the repository, runs ultrasonics behind Caddy with a basic-auth login. Caddy stands in for your own proxy. The parts that matter for ultrasonics are its `environment:`, its fixed address on the `proxied` network, and that it has no `ports:`. It sets `AUTH_SOURCE` and `TRUSTED_PROXIES` in the file, so ultrasonics is behind the login from its first request.

<<< @/../../../compose.proxy.yaml

To try it:

1. Make a password hash for the login. It asks for a password twice and prints a hash that starts with `$2a$`:

   ```sh
   docker run --rm -it caddy:2.10 caddy hash-password
   ```

2. Beside `compose.proxy.yaml`, make a file called `.env` with the user name and the hash. Put the hash in single quotes, so its `$`s stay as they are:

   ```sh
   PROXY_USER=me
   PROXY_PASSWORD_HASH='$2a$14$…'
   ```

3. Start it:

   ```sh
   docker compose -f compose.proxy.yaml up -d
   ```

4. Open `http://<your machine>:8080`, and log in with that user name and password.

As it is, Caddy serves plain HTTP on port 8080, so the password crosses your network unencrypted. Replace `:80` in the Caddyfile with your domain name and Caddy serves HTTPS instead. Caddy's own documentation says what it needs to get a certificate.

To use your own proxy instead:

- keep the `ultrasonics` service as it is;
- put your proxy on the `proxied` network at `172.30.0.2`;
- have it send the logged-in user's name in `Remote-User`, replacing any `Remote-User` a browser sends, as Caddy's `header_up` does here.

## a subpath isn't supported

ultrasonics has to be served from the root of an address, such as `https://ultrasonics.example.com/` or `http://192.168.1.50:8080/`, not a subpath such as `https://example.com/ultrasonics/`. Give it its own host name or port.
