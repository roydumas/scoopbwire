#!/usr/bin/env bash
# Install the reviewed email update in a separate release; keep account data in place.
set -Eeuo pipefail
old_revision=2d089e2fb36b40ad2390bad8603469371c03d65d
new_revision=8e10932f94f1da85b6860d49b6276c45508b65ef
old="/opt/scoopbwire/releases/$old_revision"
new="/opt/scoopbwire/releases/$new_revision"
config=/etc/systemd/system/scoopbwire.service.d/publisher-auth.conf
if [[ $(id -un) != ubuntu ]] || [[ ! -r "$old/server.js" ]] || [[ ! -f "$config" ]]; then
  echo 'Expected the active Scoop B Wire publisher release on the ubuntu server.' >&2; exit 1
fi
if [[ -e "$new" ]]; then echo 'The target release already exists. Stop and inspect before retrying.' >&2; exit 1; fi
if [[ $(git hash-object "$old/server.js") != 4e60cb465aecc77905b3649e341ac3b8ace8c466 ]] ||
   [[ $(git hash-object "$old/publisher-auth.js") != b7152b15750f745f4add2730346147fb3430499a ]] ||
   ! grep -Fxq "WorkingDirectory=$old" "$config" ||
   ! grep -Fxq "ExecStart=/opt/node/bin/node $old/server.js" "$config"; then
  echo 'Existing release or service configuration differs from the expected version. No changes made.' >&2; exit 1
fi
sudo -n true
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
base="https://raw.githubusercontent.com/roydumas/scoopbwire/$new_revision"
curl -fsSL --retry 2 "$base/server.js" -o "$work/server.js"
curl -fsSL --retry 2 "$base/publisher-auth.js" -o "$work/publisher-auth.js"
curl -fsSL --retry 2 "$base/public/assets/scoop-b-logo.png" -o "$work/logo.png"
if [[ $(git hash-object "$work/server.js") != 22d930441376751326b8ab649853e89873a852b9 ]] ||
   [[ $(git hash-object "$work/publisher-auth.js") != 010709959c8b9c0335af4f81fb8ed0f3bda3be2d ]] ||
   [[ $(git hash-object "$work/logo.png") != 690cbc9bddff7f5097af1cb2daf0eba3499875d2 ]]; then
  echo 'Downloaded files did not match the reviewed versions.' >&2; exit 1
fi
/opt/node/bin/node --check "$work/server.js"
/opt/node/bin/node --check "$work/publisher-auth.js"
cp "$config" "$work/previous.conf"
sed "s|$old|$new|g" "$config" > "$work/updated.conf"
sudo cp -a "$old" "$new"
sudo install -o root -g root -m 0644 "$work/server.js" "$new/server.js"
sudo install -o root -g root -m 0644 "$work/publisher-auth.js" "$new/publisher-auth.js"
sudo install -d -o root -g root -m 0755 "$new/public/assets"
sudo install -o root -g root -m 0644 "$work/logo.png" "$new/public/assets/scoop-b-logo.png"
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
curl -fs -D "$work/headers" -o "$work/logo-served.png" --max-time 10 http://127.0.0.1:3000/assets/scoop-b-logo.png
[[ $(git hash-object "$work/logo-served.png") == 690cbc9bddff7f5097af1cb2daf0eba3499875d2 ]]
grep -iq '^content-type: image/png' "$work/headers"
trap - ERR
echo 'Branded sign-in email is installed; the site and logo are responding.'
