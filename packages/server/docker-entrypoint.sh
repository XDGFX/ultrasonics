#!/bin/sh
# The image's ENTRYPOINT (ADR-0036): runs the command as the user PUID and PGID name, after making
# the data directory theirs. It ends in `exec`, so the server is PID 1 and receives SIGTERM.
set -eu

# Started with `user:`, so there is nothing to drop and no right to change ownership.
if [ "$(id -u)" -ne 0 ]; then
	exec "$@"
fi

# Blank counts as unset: v1's compose example passes `PUID=${PUID}`, which Compose makes empty.
PUID="${PUID:-1000}"
PGID="${PGID:-1000}"
for id in "PUID=$PUID" "PGID=$PGID"; do
	case "${id#*=}" in
		*[!0-9]*)
			echo "ultrasonics: $id is not a user or group id. Set it to a whole number such as 1000, or leave it unset." >&2
			exit 1
			;;
	esac
done

data_dir="${DATA_DIR:-/config}"
# Made here, since the server's user may have no right to make it where `DATA_DIR` points.
mkdir -p "$data_dir" 2>/dev/null || true
# Looked for first, so a start on a large directory that is already theirs writes nothing.
if [ ! -d "$data_dir" ] ||
	[ -n "$(find "$data_dir" \( ! -user "$PUID" -o ! -group "$PGID" \) -print -quit 2>/dev/null)" ]; then
	chown -hR "$PUID:$PGID" "$data_dir" 2>/dev/null ||
		echo "ultrasonics: could not make $data_dir owned by PUID=$PUID and PGID=$PGID, so the server may be unable to write to it. Set PUID and PGID to its owner, or start the container with user: instead." >&2
fi

exec setpriv --reuid "$PUID" --regid "$PGID" --clear-groups "$@"
