#!/usr/bin/env bash
# Prepare a separate release and switch only the service's application path.
set -Eeuo pipefail
old_revision=065f480c75fb352fa96931dc1fb9e77ebcbf2198
new_revision=2d089e2fb36b40ad2390bad8603469371c03d65d
old="/opt/scoopbwire/releases/$old_revision"
new="/opt/scoopbwire/releases/$new_revision"
config=/etc/systemd/system/scoopbwire.service.d/publisher-auth.conf
if [[ $(id -un) != ubuntu ]] || [[ ! -r "$old/publisher-auth.js" ]] || [[ ! -f "$config" ]]; then
  echo 'Expected the active Scoop B Wire publisher release on the ubuntu server.' >&2; exit 1
fi
if [[ -e "$new" ]]; then echo 'The target release already exists. Stop and inspect before retrying.' >&2; exit 1; fi
if [[ $(git hash-object "$old/publisher-auth.js") != 9fad561dcc0fc566a7dadcc9e5c2964b8e1ba0e3 ]] ||
   ! grep -Fxq "WorkingDirectory=$old" "$config" ||
   ! grep -Fxq "ExecStart=/opt/node/bin/node $old/server.js" "$config"; then
  echo 'Existing release or service configuration differs from the expected version. No changes made.' >&2; exit 1
fi
sudo -n true
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
curl -fsSL --retry 2 "https://raw.githubusercontent.com/roydumas/scoopbwire/$new_revision/publisher-auth.js" -o "$work/publisher-auth.js"
if [[ $(git hash-object "$work/publisher-auth.js") != b7152b15750f745f4add2730346147fb3430499a ]]; then echo 'Downloaded file did not match the reviewed version.' >&2; exit 1; fi
/opt/node/bin/node --check "$work/publisher-auth.js"
cp "$config" "$work/previous.conf"
sed "s|$old|$new|g" "$config" > "$work/updated.conf"
sudo cp -a "$old" "$new"
sudo install -o root -g root -m 0644 "$work/publisher-auth.js" "$new/publisher-auth.js"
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
curl -fs -D "$work/headers" -o "$work/page" --max-time 10 http://127.0.0.1:3000/publisher/register
grep -iq '^referrer-policy: same-origin' "$work/headers"
status=$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'Origin: https://invalid.example' -d 'email=test@example.com' http://127.0.0.1:3000/publisher/request-link)
[[ "$status" == 403 ]]
trap - ERR
echo 'Publisher form policy updated; site is healthy and cross-site requests are still rejected.'
