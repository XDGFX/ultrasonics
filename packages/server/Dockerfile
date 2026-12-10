# The v2 server and its built UI (spec #276). Build from the repo root:
#   docker build -f packages/server/Dockerfile -t ultrasonics:dev .
# A release adds `--build-arg VERSION=<its version>`; without it the server reports 0.0.0-dev.

# Equals the `packageManager` pin in package.json (docs/build-process.md, "Upgrading Bun").
ARG BUN_VERSION=1.4.2

FROM oven/bun:${BUN_VERSION} AS build

WORKDIR /app
COPY package.json bun.lock tsconfig.base.json tsconfig.json ./
COPY packages ./packages
RUN bun install --frozen-lockfile && bun run --cwd packages/web build
# Cuts /app down to what the server runs from: the source, the built UI and production dependencies.
# The UI's own dependencies are already bundled into its `dist`, so its workspace installs none.
RUN find . -name node_modules -prune -exec rm -rf {} + \
	&& find packages/web -mindepth 1 -maxdepth 1 ! -name dist ! -name package.json -exec rm -rf {} + \
	&& bun install --frozen-lockfile --production --filter '!@ultrasonics/web'

# Slim is Debian with glibc, as CI and the worker pre-flight ran on, with a shell and `setpriv`.
FROM oven/bun:${BUN_VERSION}-slim

LABEL org.opencontainers.image.title="ultrasonics" \
	org.opencontainers.image.description="Sync music playlists between services." \
	org.opencontainers.image.source="https://github.com/XDGFX/ultrasonics" \
	org.opencontainers.image.url="https://github.com/XDGFX/ultrasonics" \
	org.opencontainers.image.licenses="GPL-3.0-only"

WORKDIR /app
COPY --from=build /app ./

# Holds `ultrasonics-v2.db`, its pre-migration copies, the `auto` key file and plugin config dirs,
# beside any v1 `ultrasonics.db`, which v2 never changes.
ENV DATA_DIR=/config
VOLUME ["/config"]
# Not the server's 5200: v1 installs map 5000, and a tag-only upgrade must keep working (ADR-0043).
ENV PORT=5000
EXPOSE 5000

# Passes on any answer below 500, so it needs no route outside the session middleware.
HEALTHCHECK --interval=60s --timeout=5s --start-period=60s --retries=3 \
	CMD ["bun", "packages/server/src/healthcheck.ts"]

ARG VERSION=0.0.0-dev
ENV ULTRASONICS_VERSION=${VERSION}
# It updates by pulling a new image, so its update notice shows the pull line (ADR-0047 §4).
ENV ULTRASONICS_INSTALL=docker
# Else the image carries the base image's label, which is Bun's version.
LABEL org.opencontainers.image.version="${VERSION}"

# The container starts as root, and the entrypoint runs the server as the user `PUID` and `PGID`
# name, 1000 by default, once the data directory is theirs: a bind mount Docker created and a volume
# v1 wrote are both root-owned (ADR-0036).
ENTRYPOINT ["/app/packages/server/docker-entrypoint.sh"]
CMD ["bun", "packages/server/src/main.ts"]
