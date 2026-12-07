# behind a reverse proxy

ultrasonics has no login screen. If you want one, put a reverse proxy that logs people in, such as Authelia, Authentik or Caddy, in front of it, and tell ultrasonics to trust that proxy.

## the settings

- **`AUTH_SOURCE=proxy`**: a request gets in only when the proxy says someone logged in.
- **`TRUSTED_PROXIES`**: the address your proxy connects to ultrasonics from. ultrasonics trusts the login header only from this address. Without it, `AUTH_SOURCE=proxy` refuses to start:

  ```
  TRUSTED_PROXIES
    AUTH_SOURCE=proxy needs TRUSTED_PROXIES: your reverse proxy's own address, such as 172.30.0.2 in compose.proxy.yaml. Name that one address, not its subnet, and publish no port of ultrasonics' own: anything else that can reach the port from a trusted address is let in as the owner.
  ```

- **`PROXY_USER_HEADER`**: the header your proxy puts the logged-in user's name in. It defaults to `Remote-User`, which Authelia and Authentik send.

## the one rule: one address, no published port

Anything that connects from an address in `TRUSTED_PROXIES` can send its own `Remote-User` header and get in. So:

- **Set `TRUSTED_PROXIES` to your proxy's one address**, such as `172.30.0.2`, not its subnet. It accepts a comma-separated list of addresses and ranges, but a range such as `172.30.0.0/24` also covers every other container on that network. It also covers Docker's gateway, which traffic to a published port, or from the host, can appear to come from.
- **Publish no port of ultrasonics' own.** Leave out its `ports:`, so only the proxy, on the same Docker network, can reach it.
- **Give the proxy a fixed address**, so `TRUSTED_PROXIES` stays right when the containers are recreated.

## who gets in

With `AUTH_SOURCE=proxy`, every request to ultrasonics' API is one of three cases:

| the request comes from | it carries the header | ultrasonics |
|---|---|---|
| an address in `TRUSTED_PROXIES` | with a name in it | lets it in |
| an address in `TRUSTED_PROXIES` | missing or empty | answers `401` |
| any other address | whatever it carries | answers `401` |

The `401` says:

```json
{"message":"Sign in through the reverse proxy in front of ultrasonics; this request did not come through it"}
```

There's no fallback: a proxy set up wrongly locks everyone out rather than letting everyone in. In a browser, the page stays blank.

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

`compose.proxy.yaml`, beside `compose.yaml` in the repository, runs ultrasonics behind Caddy with a basic-auth login. Caddy stands in for your own proxy. The parts that matter for ultrasonics are its `environment:`, its fixed address on the `proxied` network, and that it has no `ports:`.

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
