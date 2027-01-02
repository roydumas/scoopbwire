#!/usr/bin/env bash
# Install self-hosted Font Awesome profile icons in a separate release.
set -Eeuo pipefail
old_revision=69d8bf05201a2fad37db58375983c0583f249287
new_revision=3a22719b0a240e7b32d8f01eb82b54f82a1e07dd
old="/opt/scoopbwire/releases/$old_revision"
new="/opt/scoopbwire/releases/$new_revision"
config=/etc/systemd/system/scoopbwire.service.d/publisher-auth.conf
if [[ $(id -un) != ubuntu ]] || [[ ! -r "$old/publisher-account.js" ]] || [[ ! -f "$config" ]]; then
  echo 'Expected the active Scoop B Wire publisher release on the ubuntu server.' >&2; exit 1
fi
if [[ -e "$new" ]]; then echo 'The target release already exists. Stop and inspect before retrying.' >&2; exit 1; fi
if [[ $(git hash-object "$old/publisher-account.js") != 28debdf6dff57bd462914358b6c7b19e378249fe ]] ||
   [[ $(git hash-object "$old/public/publisher-account.css") != 52fcc8e62fc6aa18c0ffc5cd6d369f576d1a76d6 ]] ||
   [[ $(git hash-object "$old/publisher-service.js") != f4e8dd1fe9734045e1173163c4c2fb0796bf4f2c ]] ||
   ! grep -Fxq "WorkingDirectory=$old" "$config" ||
   ! grep -Fxq "ExecStart=/opt/node/bin/node $old/server.js" "$config"; then
  echo 'Existing release or service configuration differs from the expected version. No changes made.' >&2; exit 1
fi
sudo -n true
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
base="https://raw.githubusercontent.com/roydumas/scoopbwire/$new_revision"
for file in publisher-account.js publisher-social-icons.js; do curl -fsSL --retry 2 "$base/$file" -o "$work/$file"; done
curl -fsSL --retry 2 "$base/public/publisher-account.css" -o "$work/publisher-account.css"
if [[ $(git hash-object "$work/publisher-account.js") != 243526d2e00884047052f6385b40039462115110 ]] ||
   [[ $(git hash-object "$work/publisher-social-icons.js") != 0620e94d2f2b949be8d4ed21f11bf5021c5ec13e ]] ||
   [[ $(git hash-object "$work/publisher-account.css") != 77cf23db9ec4f16a28d0d955c9c875d74da4b7b6 ]]; then
  echo 'Downloaded files did not match the reviewed versions.' >&2; exit 1
fi
for file in publisher-account.js publisher-social-icons.js; do /opt/node/bin/node --check "$work/$file"; done
cp "$config" "$work/previous.conf"
sed "s|$old|$new|g" "$config" > "$work/updated.conf"
sudo cp -a "$old" "$new"
for file in publisher-account.js publisher-social-icons.js; do sudo install -o root -g root -m 0644 "$work/$file" "$new/$file"; done
sudo install -o root -g root -m 0644 "$work/publisher-account.css" "$new/public/publisher-account.css"
/opt/node/bin/node --input-type=module - "$new" <<'JS'
import {pathToFileURL} from 'node:url';
const {publisherAccountPage}=await import(pathToFileURL(process.argv[2]+'/publisher-account.js'));
const page=publisherAccountPage({user:{email:'test@example.com',csrf:'test'},account:{display_name:'Test',avatar_url:'',socials_json:'{}',feeds_json:'[]'}});
if(!page.includes('<svg class="social-icon"') || !page.includes('Font Awesome'))throw Error('Publisher icon rendering check failed');
JS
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
curl -fs -o "$work/account.css" --max-time 10 http://127.0.0.1:3000/publisher-account.css
[[ $(git hash-object "$work/account.css") == 77cf23db9ec4f16a28d0d955c9c875d74da4b7b6 ]]
status=$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' -d '{}' http://127.0.0.1:3000/publisher/webhook)
[[ "$status" == 400 ]]
trap - ERR
echo 'Font Awesome icons are installed; the site is healthy and unsigned webhooks are rejected.'
