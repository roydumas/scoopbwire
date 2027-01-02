#!/usr/bin/env bash
# Install a separate scheduled Scoop B archive refresh, preserving the web release.
set -Eeuo pipefail
revision=580a484e45272cedc1dc7894dfc599e3502959fa
base="https://raw.githubusercontent.com/roydumas/scoopbwire/$revision"
job=/opt/scoopbwire/jobs/scoop-refresh
db=/var/lib/scoopbwire/scoopb_articles.sqlite3
if [[ $(id -un) != ubuntu ]]; then echo 'Run this on the Scoop B Wire server as ubuntu.' >&2; exit 1; fi
sudo -n true
if [[ -e "$job" ]] || sudo test -e /etc/systemd/system/scoopbwire-scoop-refresh.timer || sudo test -e /etc/systemd/system/scoopbwire-scoop-refresh.service; then
  echo 'A Scoop B refresh job already exists. Inspect it before retrying.' >&2; exit 1
fi
if ! sudo -u scoopbwire test -w "$db" || ! sudo -u scoopbwire test -w /var/lib/scoopbwire; then
  echo 'The service account cannot write the existing archive. No changes made.' >&2; exit 1
fi
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
for file in scripts/refresh_scoop.py scripts/import_scoop.py deploy/scoopbwire-scoop-refresh.service deploy/scoopbwire-scoop-refresh.timer; do
  curl -fsSL --retry 2 "$base/$file" -o "$work/$(basename "$file")"
done
[[ $(git hash-object "$work/refresh_scoop.py") == a224fd8a72fad6684dfa35c5f8d49ce11ef3bebe ]]
[[ $(git hash-object "$work/import_scoop.py") == 00fa86f77a0d69d78d84bde33f9150ae67464fae ]]
[[ $(git hash-object "$work/scoopbwire-scoop-refresh.service") == 9faa8ea5a151aef5fc36a60c4193312a5595cafe ]]
[[ $(git hash-object "$work/scoopbwire-scoop-refresh.timer") == 73c2f66f21a142e82a1653092f19a1a95cd6d728 ]]
python3 -m py_compile "$work/refresh_scoop.py" "$work/import_scoop.py"
sudo install -d -o scoopbwire -g scoopbwire -m 0700 /var/lib/scoopbwire/backups
sudo -u scoopbwire python3 - "$db" <<'PY'
import os, sqlite3, sys, tempfile
fd, dest = tempfile.mkstemp(prefix='scoop-archive-pre-refresh-', suffix='.sqlite3', dir='/var/lib/scoopbwire/backups')
os.close(fd)
try:
    src = sqlite3.connect('file:' + sys.argv[1] + '?mode=ro', uri=True)
    out = sqlite3.connect(dest)
    try:
        src.backup(out)
        if out.execute('PRAGMA quick_check').fetchone()[0] != 'ok':
            raise RuntimeError('Backup integrity check failed')
    finally:
        out.close(); src.close()
    os.chmod(dest, 0o600)
    print('Archive backup:', dest)
except Exception:
    os.unlink(dest)
    raise
PY
sudo install -d -o root -g root -m 0755 "$job"
for file in refresh_scoop.py import_scoop.py; do sudo install -o root -g root -m 0644 "$work/$file" "$job/$file"; done
for file in scoopbwire-scoop-refresh.service scoopbwire-scoop-refresh.timer; do sudo install -o root -g root -m 0644 "$work/$file" "/etc/systemd/system/$file"; done
sudo systemctl daemon-reload
sudo systemctl enable --now scoopbwire-scoop-refresh.timer
echo 'Running the initial refresh. If it fails, inspect the service journal; the daily timer remains enabled.'
sudo systemctl start scoopbwire-scoop-refresh.service
sudo journalctl -u scoopbwire-scoop-refresh.service -n 8 --no-pager
systemctl list-timers scoopbwire-scoop-refresh.timer --no-pager
echo 'Scoop B daily refresh installed.'
