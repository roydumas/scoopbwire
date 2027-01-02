#!/usr/bin/env bash
# Install the reviewed publisher layout in a separate release.
set -Eeuo pipefail
old_revision=8e10932f94f1da85b6860d49b6276c45508b65ef
new_revision=e03761eb20cdb0c90b74d990ed7c569f4dcc9896
old="/opt/scoopbwire/releases/$old_revision"
new="/opt/scoopbwire/releases/$new_revision"
config=/etc/systemd/system/scoopbwire.service.d/publisher-auth.conf
if [[ $(id -un) != ubuntu ]] || [[ ! -r "$old/server.js" ]] || [[ ! -f "$config" ]]; then
  echo 'Expected the active Scoop B Wire publisher release on the ubuntu server.' >&2; exit 1
fi
if [[ -e "$new" ]]; then echo 'The target release already exists. Stop and inspect before retrying.' >&2; exit 1; fi
if [[ $(git hash-object "$old/server.js") != 22d930441376751326b8ab649853e89873a852b9 ]] ||
   [[ $(git hash-object "$old/publisher-auth.js") != 010709959c8b9c0335af4f81fb8ed0f3bda3be2d ]] ||
   ! grep -Fxq "WorkingDirectory=$old" "$config" ||
   ! grep -Fxq "ExecStart=/opt/node/bin/node $old/server.js" "$config"; then
  echo 'Existing release or service configuration differs from the expected version. No changes made.' >&2; exit 1
fi
sudo -n true
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
base="https://raw.githubusercontent.com/roydumas/scoopbwire/$new_revision"
for file in server.js publisher-auth.js publisher-account.js; do curl -fsSL --retry 2 "$base/$file" -o "$work/$file"; done
curl -fsSL --retry 2 "$base/public/publisher-account.css" -o "$work/publisher-account.css"
if [[ $(git hash-object "$work/server.js") != a4b20c93f4153787f0c28f96fff36dda62f8e7fb ]] ||
   [[ $(git hash-object "$work/publisher-auth.js") != a479e24303c1d8c7a5743757a0e6befb15793b0c ]] ||
   [[ $(git hash-object "$work/publisher-account.js") != 2261926072b944b72d78053aff58762dfc380e4e ]] ||
   [[ $(git hash-object "$work/publisher-account.css") != 568d40a6d59069597a4cd8632faaec82f7b7aaef ]]; then
  echo 'Downloaded files did not match the reviewed versions.' >&2; exit 1
fi
for file in server.js publisher-auth.js publisher-account.js; do /opt/node/bin/node --check "$work/$file"; done
cp "$config" "$work/previous.conf"
sed "s|$old|$new|g" "$config" > "$work/updated.conf"
sudo cp -a "$old" "$new"
for file in server.js publisher-auth.js publisher-account.js; do sudo install -o root -g root -m 0644 "$work/$file" "$new/$file"; done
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
curl -fs -D "$work/headers" -o "$work/account.css" --max-time 10 http://127.0.0.1:3000/publisher-account.css
[[ $(git hash-object "$work/account.css") == 568d40a6d59069597a4cd8632faaec82f7b7aaef ]]
grep -iq '^content-type: text/css' "$work/headers"
trap - ERR
echo 'Publisher account layout is installed and the site is responding.'
