#!/usr/bin/env bash
set -Eeuo pipefail
old=/opt/scoopbwire/releases/7f41698f1ee72c79db4c7f1d8f975e88daf4e110
revision=99e49a9a18d5591fe4137f89b2fa770936938035
new="/opt/scoopbwire/releases/$revision"
config=/etc/systemd/system/scoopbwire.service.d/publisher-auth.conf
if [[ $(id -un) != ubuntu ]] || [[ ! -r "$old/publisher-auth.js" ]] || [[ ! -f "$config" ]] || [[ -e "$new" ]]; then
  echo 'Expected the active editorial release and an unused target release.' >&2; exit 1
fi
sudo -n true
if [[ $(git hash-object "$old/publisher-auth.js") != 65af6d99017856b6544af0267510ac77954ea944 ]] ||
   ! grep -Fxq "WorkingDirectory=$old" "$config" ||
   ! grep -Fxq "ExecStart=/opt/node/bin/node $old/server.js" "$config"; then
  echo 'Release or service configuration changed; no changes made.' >&2; exit 1
fi
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
curl -fsSL --retry 2 "https://raw.githubusercontent.com/roydumas/scoopbwire/$revision/publisher-auth.js" -o "$work/publisher-auth.js"
[[ $(git hash-object "$work/publisher-auth.js") == dc394e06d843ead63f5d0f7ea2a68e64d5bc3b13 ]]
/opt/node/bin/node --check "$work/publisher-auth.js"
cp "$config" "$work/previous.conf"
sed "s|$old|$new|g" "$config" > "$work/updated.conf"
sudo cp -a "$old" "$new"
sudo install -o root -g root -m 0644 "$work/publisher-auth.js" "$new/publisher-auth.js"
rollback(){
  echo 'Update failed. Restoring previous service configuration.' >&2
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
curl -fsS --max-time 10 http://127.0.0.1:3000/publisher/register > /dev/null
trap - ERR
echo 'Publisher return-session fix installed.'
