#!/usr/bin/env bash
# Update only the reviewed test Checkout service in a separate release.
set -Eeuo pipefail
old_revision=700eef0a8acee5822ded64329ecf1bd033fe205a
new_revision=69d8bf05201a2fad37db58375983c0583f249287
old="/opt/scoopbwire/releases/$old_revision"
new="/opt/scoopbwire/releases/$new_revision"
config=/etc/systemd/system/scoopbwire.service.d/publisher-auth.conf
auth_env=/etc/scoopbwire/publisher-auth.env
stripe_env=/etc/scoopbwire/stripe-test.env
database=/var/lib/scoopbwire/publishers.sqlite3
if [[ $(id -un) != ubuntu ]] || [[ ! -r "$old/publisher-service.js" ]] || [[ ! -f "$config" ]]; then
  echo 'Expected the active Scoop B Wire test billing release on the ubuntu server.' >&2; exit 1
fi
if [[ -e "$new" ]]; then echo 'The target release already exists. Stop and inspect before retrying.' >&2; exit 1; fi
if [[ $(git hash-object "$old/publisher-service.js") != ed5df53a2f38f07ec15a558e5850b73f3a35c986 ]] ||
   [[ $(git hash-object "$old/publisher-auth.js") != 5901049cb492604c9f71e489b719e497b5245c37 ]] ||
   ! grep -Fxq "WorkingDirectory=$old" "$config" ||
   ! grep -Fxq "ExecStart=/opt/node/bin/node $old/server.js" "$config" ||
   ! grep -Fxq "EnvironmentFile=$stripe_env" "$config"; then
  echo 'Existing release or service configuration differs from the expected version. No changes made.' >&2; exit 1
fi
sudo -n true
if ! sudo test -f "$database" || ! sudo test -f "$stripe_env" || ! sudo grep -Fxq "PUBLISHER_DB_PATH=$database" "$auth_env"; then
  echo 'Publisher database or test billing configuration was not found. No changes made.' >&2; exit 1
fi
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
curl -fsSL --retry 2 "https://raw.githubusercontent.com/roydumas/scoopbwire/$new_revision/publisher-service.js" -o "$work/publisher-service.js"
if [[ $(git hash-object "$work/publisher-service.js") != f4e8dd1fe9734045e1173163c4c2fb0796bf4f2c ]]; then
  echo 'Downloaded file did not match the reviewed version.' >&2; exit 1
fi
/opt/node/bin/node --check "$work/publisher-service.js"
sudo install -d -o scoopbwire -g scoopbwire -m 0700 /var/lib/scoopbwire/backups
echo 'Creating a consistent publisher database backup...'
sudo -u scoopbwire python3 - "$database" <<'PY'
import os, sqlite3, sys, tempfile
source=sys.argv[1]
fd,dest=tempfile.mkstemp(prefix='publishers-pre-checkout-fix-',suffix='.sqlite3',dir='/var/lib/scoopbwire/backups')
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
sudo install -o root -g root -m 0644 "$work/publisher-service.js" "$new/publisher-service.js"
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
curl -fs --max-time 10 http://127.0.0.1:3000/publisher/register > "$work/signup"
grep -q 'checkout is in test mode' "$work/signup"
status=$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' -d '{}' http://127.0.0.1:3000/publisher/webhook)
[[ "$status" == 400 ]]
trap - ERR
echo 'Test Checkout fix installed; site is healthy and unsigned webhooks are rejected.'
