# behind a reverse proxy

ultrasonics has no login screen. If you want one, put a reverse proxy that logs people in, such as Authelia, Authentik or Caddy, in front of it, and tell ultrasonics to believe that proxy. This page shows you how, along with the one rule that keeps it safe.

## the settings

Three environment settings make ultrasonics believe a proxy:

- `AUTH_SOURCE=proxy` lets a request in only when the proxy says someone logged in.
- `TRUSTED_PROXIES` is the address your proxy connects to ultrasonics from, and the only address ultrasonics believes the login header from. Without it, `AUTH_SOURCE=proxy` refuses to start:

  ```
  TRUSTED_PROXIES
    AUTH_SOURCE=proxy needs TRUSTED_PROXIES: your reverse proxy's own address, such as 172.30.0.2 in compose.proxy.yaml. Name that one address, not its subnet, and publish no port of ultrasonics' own: anything else that can reach the port from a trusted address is let in as the owner.
  ```

- `PROXY_USER_HEADER` is the header your proxy puts the logged-in user's name in. It defaults to `Remote-User`, which Authelia and Authentik send, so you only need to set it for a proxy that uses a different header.

## the one rule: one address, no published port

ultrasonics can't tell your proxy's request from anyone else's except by where it comes from. Anything that can connect to ultrasonics from an address in `TRUSTED_PROXIES` can send its own `Remote-User` header and be let in. So:

- **Give `TRUSTED_PROXIES` your proxy's one address**, such as `172.30.0.2`, not the subnet it is on. `TRUSTED_PROXIES` accepts a comma-separated list of addresses and ranges, but a range such as `172.30.0.0/24` also holds Docker's gateway, where requests to a published port and from the host itself can appear to come from, and every other container on that network.
- **Publish no port of ultrasonics' own.** Leave out its `ports:` so that only the proxy, on the same Docker network, can reach it.
- **Give the proxy a fixed address**, so the one in `TRUSTED_PROXIES` stays right when the containers are recreated.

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

Nothing falls back to letting a request in without the proxy. If your proxy is set up wrongly, it locks everyone out, and it never lets everyone in. In a browser, the page then stays blank.

ultrasonics reads `X-Forwarded-Proto` and `X-Forwarded-Host` only from a trusted proxy, so the webhook addresses and Spotify redirect URI it shows use the address you opened it at through the proxy.

The one exception is the [webhook](/schedules-and-webhooks#behind-a-reverse-proxy), which needs no login because its token is its credential.

## one install, one account

The proxy decides who may come in, and all ultrasonics learns is that somebody did. Whatever name the header carries, the request uses the install's one account. ultrasonics writes the name to its log with each request, such as `proxy user "me": GET /api/applets`, and never stores it.

So everyone your proxy lets in shares the same applets and connections. If two people need their own, run two installs, each with its own config directory.

Switching an install from `bootstrapped` to `proxy`, or back, keeps your applets, connections and runs as they are.

## https

ultrasonics serves plain HTTP, and HTTPS is your proxy's job. Give it a domain name and a certificate, and it serves HTTPS to the browser while it talks to ultrasonics over the Docker network.

HTTPS also makes connecting Spotify simpler. Spotify only sends you back to an HTTPS address or to the machine you're on, so over HTTPS the wizard needs no pasting (see [the redirect URI](/plugins/spotify#the-redirect-uri)).

## a worked example: compose.proxy.yaml

`compose.proxy.yaml`, beside `compose.yaml` in the repository, runs ultrasonics behind Caddy with a basic-auth login. Caddy stands in for your own proxy here. The parts that matter for ultrasonics are its `environment:`, its fixed address on the `proxied` network, and the fact it has no `ports:`.

<<< @/../../../compose.proxy.yaml

To try it:

1. Make a password hash for the login:

   ```sh
   docker run --rm -it caddy:2.10 caddy hash-password
   ```

   It asks for a password twice and prints a hash that starts with `$2a$`. `-it` lets it read what you type.

2. Beside `compose.proxy.yaml`, make a file called `.env` with the user name and the hash. Put the hash in single quotes, so its `$`s stay as they are:

   ```sh
   PROXY_USER=me
   PROXY_PASSWORD_HASH='$2a$14$…'
   ```

3. Start it:

   ```sh
   docker compose -f compose.proxy.yaml up -d
   ```

4. Open `http://<your machine>:8080`. Your browser asks for the user name and password, and then shows ultrasonics.

As it is, Caddy serves plain HTTP on port 8080, so the password crosses your network unencrypted. Replace `:80` in the Caddyfile with your domain name and Caddy serves HTTPS instead. Caddy's own documentation says what it needs to get a certificate.

To use your own proxy instead, keep the `ultrasonics` service as it is, put your proxy on the `proxied` network at `172.30.0.2`, and have it send the logged-in user's name in `Remote-User`. Make sure it replaces any `Remote-User` a browser sends, as Caddy's `header_up` does here.

## a subpath isn't supported

ultrasonics has to be served from the root of an address, such as `https://ultrasonics.example.com/` or `http://192.168.1.50:8080/`. A subpath such as `https://example.com/ultrasonics/` doesn't work, so give it its own host name or port.
