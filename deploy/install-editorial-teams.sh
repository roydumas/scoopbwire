#!/usr/bin/env bash
# Deploy multiple editorial team tags from the reviewed release.
set -Eeuo pipefail
old=/opt/scoopbwire/releases/99e49a9a18d5591fe4137f89b2fa770936938035
revision=47f9a525a36ab9d47cf320370a0329341eafaefa
new="/opt/scoopbwire/releases/$revision"
config=/etc/systemd/system/scoopbwire.service.d/publisher-auth.conf
database=/var/lib/scoopbwire/publishers.sqlite3
if [[ $(id -un) != ubuntu ]] || [[ ! -r "$old/server.js" ]] || [[ ! -f "$config" ]] || [[ -e "$new" ]]; then echo 'Expected the active session-fix release and unused target release.' >&2; exit 1; fi
sudo -n true
if [[ $(git hash-object "$old/server.js") != c0f75a06c466410f1409d7612b3e8737154fb648 ]] ||
   [[ $(git hash-object "$old/publisher-auth.js") != dc394e06d843ead63f5d0f7ea2a68e64d5bc3b13 ]] ||
   [[ $(git hash-object "$old/editorial-store.js") != 9738015da5fb2611aaa0b3b99712e4ed184d1595 ]] ||
   [[ $(git hash-object "$old/editorial-pages.js") != d13ed85049c069ad127d30eea5a08c36afc7cd00 ]] ||
   [[ $(git hash-object "$old/publisher-public.js") != e07d9fec63d5cf07b161ed5c60e4f3d43957bc97 ]] ||
   [[ $(git hash-object "$old/public/editorial-review.css") != a3f5d297bf83f2f2d790171dc1e3ca8cf079a0bc ]] ||
   ! grep -Fxq "WorkingDirectory=$old" "$config" || ! grep -Fxq "ExecStart=/opt/node/bin/node $old/server.js" "$config" ||
   ! sudo test -f "$database"; then echo 'Release or configuration differs from expectations; no changes made.' >&2; exit 1; fi
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
base="https://raw.githubusercontent.com/roydumas/scoopbwire/$revision"
for file in server.js publisher-auth.js publisher-public.js editorial-store.js editorial-pages.js editorial-teams.js public/editorial-review.js public/editorial-review.css; do
  mkdir -p "$work/$(dirname "$file")"
  curl -fsSL --retry 2 "$base/$file" -o "$work/$file"
done
[[ $(git hash-object "$work/server.js") == ed0a6a5f3ad0b18a7761dc43fd53c78b052df1c6 ]]
[[ $(git hash-object "$work/publisher-auth.js") == c5ba125f67540ee37f013f09f371d658d3968c87 ]]
[[ $(git hash-object "$work/publisher-public.js") == e55f865dff4c92031d64d22f34911152e516f3ec ]]
[[ $(git hash-object "$work/editorial-store.js") == 62f859426864e4236c5963c4ad0964a538cd44c7 ]]
[[ $(git hash-object "$work/editorial-pages.js") == c88b40c2b2e18d23893bd14b86b331b6264bd6b2 ]]
[[ $(git hash-object "$work/editorial-teams.js") == c4af4951004653d78042c736fda225eb8fa246e7 ]]
[[ $(git hash-object "$work/public/editorial-review.js") == 4c1c677d15cae2f6b4030cf790f4a1cb238b1b18 ]]
[[ $(git hash-object "$work/public/editorial-review.css") == 9b590a8697d72cf4f22d088c187fd715d8a1c4ce ]]
for file in server.js publisher-auth.js publisher-public.js editorial-store.js editorial-pages.js editorial-teams.js public/editorial-review.js; do /opt/node/bin/node --check "$work/$file"; done
sudo install -d -o scoopbwire -g scoopbwire -m 0700 /var/lib/scoopbwire/backups
sudo -u scoopbwire python3 - "$database" <<'PY'
import os, sqlite3, sys, tempfile
fd, dest = tempfile.mkstemp(prefix='publishers-pre-team-tags-',suffix='.sqlite3',dir='/var/lib/scoopbwire/backups')
os.close(fd)
try:
    src=sqlite3.connect('file:'+sys.argv[1]+'?mode=ro',uri=True)
    out=sqlite3.connect(dest)
    try:
        src.backup(out)
        if out.execute('PRAGMA quick_check').fetchone()[0]!='ok': raise RuntimeError('Backup integrity check failed')
    finally: out.close(); src.close()
    os.chmod(dest,0o600)
    print('Publisher database backup:',dest)
except Exception:
    os.unlink(dest)
    raise
PY
cp "$config" "$work/previous.conf"
sed "s|$old|$new|g" "$config" > "$work/updated.conf"
sudo cp -a "$old" "$new"
for file in server.js publisher-auth.js publisher-public.js editorial-store.js editorial-pages.js editorial-teams.js public/editorial-review.js public/editorial-review.css; do sudo install -o root -g root -m 0644 "$work/$file" "$new/$file"; done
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
curl -fsS --retry 10 --retry-connrefused --retry-delay 2 --max-time 3 http://127.0.0.1:3000/health > /dev/null
curl -fsS --max-time 10 http://127.0.0.1:3000/ > /dev/null
curl -fsS --max-time 10 http://127.0.0.1:3000/editorial-review.js -o "$work/served.js"
[[ $(git hash-object "$work/served.js") == 4c1c677d15cae2f6b4030cf790f4a1cb238b1b18 ]]
trap - ERR
echo 'Editorial multiple-team selection installed.'
