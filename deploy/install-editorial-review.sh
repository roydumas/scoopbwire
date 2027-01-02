#!/usr/bin/env bash
# Install the reviewed editorial release alongside the existing release.
set -Eeuo pipefail
old=/opt/scoopbwire/releases/3a22719b0a240e7b32d8f01eb82b54f82a1e07dd
revision=7f41698f1ee72c79db4c7f1d8f975e88daf4e110
new="/opt/scoopbwire/releases/$revision"
config=/etc/systemd/system/scoopbwire.service.d/publisher-auth.conf
auth_env=/etc/scoopbwire/publisher-auth.env
editorial_env=/etc/scoopbwire/editorial.env
database=/var/lib/scoopbwire/publishers.sqlite3
admins=${1:-}
if [[ ! "$admins" =~ ^[a-zA-Z0-9._%+@,-]+$ ]] || [[ "$admins" != *,* ]]; then
  echo 'Supply the comma-separated administrator email addresses as the first argument.' >&2; exit 1
fi
if [[ $(id -un) != ubuntu ]] || [[ ! -r "$old/server.js" ]] || [[ ! -f "$config" ]]; then
  echo 'Expected the active Scoop B Wire release on the ubuntu server.' >&2; exit 1
fi
sudo -n true
if [[ -e "$new" ]] || sudo test -e "$editorial_env"; then
  echo 'The target release or editorial configuration already exists. Stop and inspect before retrying.' >&2; exit 1
fi
if [[ $(git hash-object "$old/server.js") != 935a0d1a4e9ec714696cb4b249db46a3a638bd80 ]] ||
   [[ $(git hash-object "$old/publisher-auth.js") != 5901049cb492604c9f71e489b719e497b5245c37 ]] ||
   [[ $(git hash-object "$old/publisher-service.js") != f4e8dd1fe9734045e1173163c4c2fb0796bf4f2c ]] ||
   [[ $(git hash-object "$old/publisher-account.js") != 243526d2e00884047052f6385b40039462115110 ]] ||
   ! grep -Fxq "WorkingDirectory=$old" "$config" ||
   ! grep -Fxq "ExecStart=/opt/node/bin/node $old/server.js" "$config" ||
   ! sudo test -f "$database" || ! sudo grep -Fxq "PUBLISHER_DB_PATH=$database" "$auth_env"; then
  echo 'The current release or service configuration differs from expectations. No changes made.' >&2; exit 1
fi
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir "$work/app"
echo 'Downloading and testing the reviewed release...'
curl -fsSL --retry 2 "https://github.com/roydumas/scoopbwire/archive/$revision.tar.gz" -o "$work/release.tar.gz"
tar -xzf "$work/release.tar.gz" --strip-components=1 -C "$work/app"
(cd "$work/app" && export PATH="/opt/node/bin:$PATH" && npm ci --omit=dev && npm test)
sudo install -d -o scoopbwire -g scoopbwire -m 0700 /var/lib/scoopbwire/backups
sudo -u scoopbwire python3 - "$database" <<'PY'
import os, sqlite3, sys, tempfile
fd, dest = tempfile.mkstemp(prefix='publishers-pre-editorial-', suffix='.sqlite3', dir='/var/lib/scoopbwire/backups')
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
    print('Publisher database backup:', dest)
except Exception:
    os.unlink(dest)
    raise
PY
cp "$config" "$work/previous.conf"
sed "s|$old|$new|g" "$config" > "$work/updated.conf"
printf '\nEnvironmentFile=%s\n' "$editorial_env" >> "$work/updated.conf"
printf 'EDITORIAL_REVIEW_ENABLED=1\nEDITORIAL_ADMIN_EMAILS=%s\n' "$admins" > "$work/editorial.env"
sudo install -d -o root -g root -m 0755 "$new"
sudo cp -a "$work/app/." "$new/"
sudo chown -R root:root "$new"
sudo chmod -R go-w "$new"
rollback(){
  echo 'Update failed. Restoring the prior service configuration.' >&2
  sudo install -o root -g root -m 0644 "$work/previous.conf" "$config"
  sudo rm -f "$editorial_env"
  sudo systemctl daemon-reload
  sudo systemctl restart scoopbwire || true
}
trap rollback ERR
sudo install -o root -g root -m 0600 "$work/editorial.env" "$editorial_env"
sudo install -o root -g root -m 0644 "$work/updated.conf" "$config"
sudo systemctl daemon-reload
sudo systemctl restart scoopbwire
curl -fsS --retry 10 --retry-connrefused --retry-delay 2 --max-time 3 http://127.0.0.1:3000/health > /dev/null
curl -fsS --max-time 10 http://127.0.0.1:3000/ > /dev/null
curl -fsS --max-time 10 http://127.0.0.1:3000/editorial-review.css > /dev/null
status=$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' -d '{}' http://127.0.0.1:3000/publisher/webhook)
[[ "$status" == 400 ]]
trap - ERR
echo 'Editorial review is installed. Check the importer log and sign in to review stories.'
