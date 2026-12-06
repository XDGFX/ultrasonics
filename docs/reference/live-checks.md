# Live checks

Whether each plugin has been seen working against the real service, on the home-server install
(spec #241). One row per plugin and direction. A plugin is `live-checked` once a real run through
the UI did what its spec says; until then it is `not yet`, and a check that went wrong is `failed`
with a ticket under the plugin's spec. A live check never blocks a merge or a phase.

No host name, address, token or song data goes in this file.

| Plugin | Direction | Date | Commit | Outcome | Notes |
|---|---|---|---|---|---|
| `apple-music` | input | — | — | `not yet` | Built against pages saved on 2026-12-06 (spec #269). No run through the UI yet. |
