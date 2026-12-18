#!/usr/bin/env bash
# One-off sandbox for code we do not trust (Linux runner, root needed to create it):
#   - new network namespace with loopback only: no egress (5.2)
#   - empty environment: no tokens or cloud keys (5.1)
#   - unprivileged user tfrunner: cannot read control files outside the workspace, e.g. the holdout (4.2, 5.2)
# Usage: sudo bash tests/factory/sandbox.sh <workspace> <command...>
set -u
ws="$(cd "${1:?workspace}" && pwd)"; shift
id -u tfrunner >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin tfrunner
here="$(cd "$(dirname "$0")" && pwd -P)"; ws="$(cd "$ws" && pwd -P)"
# The launcher and lo-up.py run as root inside the namespace: they must stay outside the workspace tfrunner owns.
case "$here/" in "$ws"/*) echo "sandbox: launcher $here is inside workspace $ws; refusing"; exit 2;; esac
case "$ws/" in "$here"/*) echo "sandbox: workspace $ws is inside launcher dir $here; refusing"; exit 2;; esac
[ "$(stat -c %U "$here" "$here/lo-up.py" "$here/sandbox.sh" | sort -u)" != tfrunner ] || { echo "sandbox: launcher owned by tfrunner; refusing"; exit 2; }
chown -R tfrunner "$ws"
exec unshare --net -- bash -c '
  python3 "$0/lo-up.py" || exit 2
  cd "$1" && shift
  exec setpriv --reuid=tfrunner --regid=nogroup --init-groups --reset-env -- env -i PATH=/usr/local/bin:/usr/bin:/bin:'"$(dirname "$(command -v node)")"':'"$(dirname "$(command -v bun 2>/dev/null || echo /usr/bin/bun)")"' HOME="$PWD/.home" LANG=C.UTF-8 "$@"
' "$here" "$ws" "$@"
