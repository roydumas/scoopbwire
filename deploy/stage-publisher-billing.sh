#!/usr/bin/env bash
# Stage the reviewed release with billing and feed imports still disabled.
set -Eeuo pipefail
old_revision=e03761eb20cdb0c90b74d990ed7c569f4dcc9896
new_revision=700eef0a8acee5822ded64329ecf1bd033fe205a
old="/opt/scoopbwire/releases/$old_revision"
new="/opt/scoopbwire/releases/$new_revision"
config=/etc/systemd/system/scoopbwire.service.d/publisher-auth.conf
auth_env=/etc/scoopbwire/publisher-auth.env
database=/var/lib/scoopbwire/publishers.sqlite3
if [[ $(id -un) != ubuntu ]] || [[ ! -r "$old/server.js" ]] || [[ ! -f "$config" ]]; then
  echo 'Expected the active publisher account release and database on the Scoop B Wire server.' >&2; exit 1
fi
if [[ -e "$new" ]]; then echo 'The target release already exists. Stop and inspect before retrying.' >&2; exit 1; fi
if [[ $(git hash-object "$old/server.js") != a4b20c93f4153787f0c28f96fff36dda62f8e7fb ]] ||
   [[ $(git hash-object "$old/publisher-auth.js") != a479e24303c1d8c7a5743757a0e6befb15793b0c ]] ||
   ! grep -Fxq "WorkingDirectory=$old" "$config" ||
   ! grep -Fxq "ExecStart=/opt/node/bin/node $old/server.js" "$config"; then
  echo 'Existing release or service configuration differs from the expected version. No changes made.' >&2; exit 1
fi
sudo -n true
if ! sudo test -f "$database"; then echo 'Publisher database not found. No changes made.' >&2; exit 1; fi
if ! sudo grep -Fxq "PUBLISHER_DB_PATH=$database" "$auth_env" || sudo grep -Eq '^PUBLISHER_(STRIPE_TEST|FEED_IMPORT)_ENABLED=1$' "$auth_env"; then
  echo 'Publisher database or existing billing configuration differs from expectations. No changes made.' >&2; exit 1
fi
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
base="https://raw.githubusercontent.com/roydumas/scoopbwire/$new_revision"
for file in server.js publisher-auth.js publisher-service.js publisher-feed-worker.js publisher-account.js; do curl -fsSL --retry 2 "$base/$file" -o "$work/$file"; done
curl -fsSL --retry 2 "$base/public/publisher-account.css" -o "$work/publisher-account.css"
if [[ $(git hash-object "$work/server.js") != 935a0d1a4e9ec714696cb4b249db46a3a638bd80 ]] ||
   [[ $(git hash-object "$work/publisher-auth.js") != 5901049cb492604c9f71e489b719e497b5245c37 ]] ||
   [[ $(git hash-object "$work/publisher-service.js") != ed5df53a2f38f07ec15a558e5850b73f3a35c986 ]] ||
   [[ $(git hash-object "$work/publisher-feed-worker.js") != cb8707cdd5318c369124efd3f7c61a1c4baf9215 ]] ||
   [[ $(git hash-object "$work/publisher-account.js") != 28debdf6dff57bd462914358b6c7b19e378249fe ]] ||
   [[ $(git hash-object "$work/publisher-account.css") != 52fcc8e62fc6aa18c0ffc5cd6d369f576d1a76d6 ]]; then
  echo 'Downloaded files did not match the reviewed versions.' >&2; exit 1
fi
for file in server.js publisher-auth.js publisher-service.js publisher-feed-worker.js publisher-account.js; do /opt/node/bin/node --check "$work/$file"; done
sudo install -d -o scoopbwire -g scoopbwire -m 0700 /var/lib/scoopbwire/backups
echo 'Creating a consistent publisher database backup...'
sudo -u scoopbwire python3 - "$database" <<'PY'
import os, sqlite3, sys, tempfile
source=sys.argv[1]
fd,dest=tempfile.mkstemp(prefix='publishers-pre-billing-',suffix='.sqlite3',dir='/var/lib/scoopbwire/backups')
os.close(fd)
try:
    src=sqlite3.connect('file:'+source+'?mode=ro',uri=True)
    target=sqlite3.connect(dest)
    try: src.backup(target)
    finally: target.close();src.close()
    os.chmod(dest,0o600)
    print('Backup created:',dest)
except Exception:
    os.unlink(dest)
    raise
PY
cp "$config" "$work/previous.conf"
sed "s|$old|$new|g" "$config" > "$work/updated.conf"
sudo cp -a "$old" "$new"
for file in server.js publisher-auth.js publisher-service.js publisher-feed-worker.js publisher-account.js; do sudo install -o root -g root -m 0644 "$work/$file" "$new/$file"; done
sudo install -o root -g root -m 0644 "$work/publisher-account.css" "$new/public/publisher-account.css"
rollback(){
  echo 'Update failed. Restoring the prior service configuration.' >&2
  sudo install -o root -g root -m 0644 "$work/previous.conf" "$config"
  sudo systemctl daemon-reload
  sudo systemctl restart scoopbwire || true
}
trap rollback ERR
sudo install -o root -g root -m 0644 "$work/updated.conf" "$config"
sudo systemctl daemon-reload
sudo systemctl restart scoopbwire
curl -fs --retry 10 --retry-connrefused --retry-delay 2 --max-time 3 http://127.0.0.1:3000/health > "$work/health"
curl -fs -D "$work/headers" -o "$work/signup" --max-time 10 http://127.0.0.1:3000/publisher/register
grep -iq '^referrer-policy: same-origin' "$work/headers"
grep -q 'action="/publisher/request-link"' "$work/signup"
trap - ERR
echo 'Billing release staged; sign-in is healthy. Test billing and feed imports remain disabled.'
