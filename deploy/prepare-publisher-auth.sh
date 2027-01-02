#!/usr/bin/env bash
# Stage the reviewed application release without changing the running service.
set -Eeuo pipefail
revision=065f480c75fb352fa96931dc1fb9e77ebcbf2198
release="/opt/scoopbwire/releases/$revision"
if [[ $(id -un) != ubuntu ]] || ! id scoopbwire >/dev/null 2>&1 || [[ ! -f /etc/systemd/system/scoopbwire.service ]] || [[ ! -x /opt/node/bin/node ]]; then
  echo 'Expected the Scoop B Wire Lightsail server and ubuntu login. Nothing changed.' >&2; exit 1
fi
if [[ -e "$release" ]]; then echo 'Release directory already exists. Stop and inspect it before continuing.' >&2; exit 1; fi
sudo -n true
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
curl -fLsS --retry 2 "https://github.com/roydumas/scoopbwire/archive/$revision.tar.gz" -o "$work/release.tar.gz"
mkdir "$work/app"
tar -xzf "$work/release.tar.gz" -C "$work/app" --strip-components=1
cd "$work/app"
export PATH="/opt/node/bin:$PATH"
echo 'Installing dependencies and testing the release...'
npm ci --omit=dev
npm test
sudo install -d -m 0755 /opt/scoopbwire/releases "$release"
sudo cp -a "$work/app/." "$release/"
sudo chown -R root:root "$release"
sudo chmod -R go-w "$release"
sudo -u scoopbwire test -r "$release/server.js"
sudo -u scoopbwire test -w /var/lib/scoopbwire
echo 'Release prepared. The running service has not been changed.'
