#!/usr/bin/env bash
# Deploy responsive publisher tables/charts and unobtrusive infinite scroll.
set -Eeuo pipefail
old=/opt/scoopbwire/releases/47f9a525a36ab9d47cf320370a0329341eafaefa
revision=0e5c5bb3c0e46ecffdb2440df16efc489c9a4dbd
new="/opt/scoopbwire/releases/$revision"
config=/etc/systemd/system/scoopbwire.service.d/publisher-auth.conf
database=/var/lib/scoopbwire/publishers.sqlite3
if [[ $(id -un) != ubuntu ]] || [[ ! -r "$old/editorial-store.js" ]] || [[ ! -f "$config" ]] || [[ -e "$new" ]]; then echo 'Expected the active editorial teams release and an unused target release.' >&2; exit 1; fi
sudo -n true
if [[ $(git hash-object "$old/editorial-content.js") != 926c582c42166da7a9bdad9ad8dbe26626a4c955 ]] ||
   [[ $(git hash-object "$old/editorial-store.js") != 62f859426864e4236c5963c4ad0964a538cd44c7 ]] ||
   [[ $(git hash-object "$old/public/feed.js") != 6aa713dbe382e0bd4399e991f488a86530a9ca66 ]] ||
   [[ $(git hash-object "$old/public/style.css") != 01618573d66c1a95bc6ccbcdee9713f87595af00 ]] ||
   [[ $(git hash-object "$old/public/editorial-review.css") != 9b590a8697d72cf4f22d088c187fd715d8a1c4ce ]] ||
   ! grep -Fxq "WorkingDirectory=$old" "$config" || ! grep -Fxq "ExecStart=/opt/node/bin/node $old/server.js" "$config" || ! sudo test -f "$database"; then
  echo 'Release or configuration differs from expectations; no changes made.' >&2; exit 1
fi
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
base="https://raw.githubusercontent.com/roydumas/scoopbwire/$revision"
for file in editorial-content.js editorial-store.js public/feed.js public/style.css public/editorial-review.css; do
  mkdir -p "$work/$(dirname "$file")"
  curl -fsSL --retry 2 "$base/$file" -o "$work/$file"
done
[[ $(git hash-object "$work/editorial-content.js") == 26c1e534b7cf33827174016cf45c82bd37e1e1d7 ]]
[[ $(git hash-object "$work/editorial-store.js") == 4ff6f5b8bb24b752a5c2d69e02a3679899ac3071 ]]
[[ $(git hash-object "$work/public/feed.js") == 5656512454b778071721d1d9225461024c4ca708 ]]
[[ $(git hash-object "$work/public/style.css") == 4e705427089804b8634aaa445e8f5fddfb62f560 ]]
[[ $(git hash-object "$work/public/editorial-review.css") == d7f1bc5f56c9d27d7bcc14dd36cc882aa7633203 ]]
for file in editorial-content.js editorial-store.js public/feed.js; do /opt/node/bin/node --check "$work/$file"; done
sudo install -d -o scoopbwire -g scoopbwire -m 0700 /var/lib/scoopbwire/backups
sudo -u scoopbwire python3 - "$database" <<'PY'
import os,sqlite3,sys,tempfile
fd,dest=tempfile.mkstemp(prefix='publishers-pre-presentation-',suffix='.sqlite3',dir='/var/lib/scoopbwire/backups')
os.close(fd)
try:
    src=sqlite3.connect('file:'+sys.argv[1]+'?mode=ro',uri=True)
    out=sqlite3.connect(dest)
    try:
        src.backup(out)
        if out.execute('PRAGMA quick_check').fetchone()[0]!='ok': raise RuntimeError('Backup integrity check failed')
    finally: out.close();src.close()
    os.chmod(dest,0o600)
    print('Publisher database backup:',dest)
except Exception:
    os.unlink(dest)
    raise
PY
cp "$config" "$work/previous.conf"
sed "s|$old|$new|g" "$config" > "$work/updated.conf"
sudo cp -a "$old" "$new"
for file in editorial-content.js editorial-store.js public/feed.js public/style.css public/editorial-review.css; do sudo install -o root -g root -m 0644 "$work/$file" "$new/$file"; done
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
curl -fsS --max-time 10 http://127.0.0.1:3000/feed.js -o "$work/served.js"
[[ $(git hash-object "$work/served.js") == 5656512454b778071721d1d9225461024c4ca708 ]]
trap - ERR
echo 'Publisher article presentation and infinite-scroll update installed.'
