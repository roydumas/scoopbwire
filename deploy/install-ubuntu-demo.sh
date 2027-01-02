#!/usr/bin/env bash
# Fresh, separate Ubuntu 24.04 Lightsail instance only.
# Run as the ubuntu login user; sudo is required. No Stripe secrets are used.
set -Eeuo pipefail
trap 'printf "\nSetup stopped at line %s. Share the error output; do not rerun blindly.\n" "$LINENO" >&2' ERR

if [[ $(id -un) != ubuntu ]] || [[ $(uname -m) != x86_64 ]]; then
  echo 'Expected the ubuntu account on an x86_64 Ubuntu instance.' >&2; exit 1
fi
. /etc/os-release
if [[ ${ID:-} != ubuntu || ${VERSION_ID:-} != 24.04 ]]; then
  echo 'This script is for Ubuntu 24.04 only.' >&2; exit 1
fi
if [[ -e /opt/scoopbwire/app || -e /opt/node || -e /etc/caddy/Caddyfile ]] || command -v caddy >/dev/null 2>&1; then
  echo 'Existing application, Node installation, or Caddy config detected. Stop and inspect before proceeding.' >&2; exit 1
fi
sudo -n true
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

echo 'Installing system prerequisites...'
sudo apt-get update
sudo DEBIAN_FRONTEND=noninteractive apt-get install -y ca-certificates curl git xz-utils gnupg debian-keyring debian-archive-keyring apt-transport-https python3

echo 'Installing official Node.js 24 binary...'
curl -fsSL --retry 2 https://nodejs.org/dist/latest-v24.x/SHASUMS256.txt -o "$work/SHASUMS256.txt"
archive=$(awk '$2 ~ /^node-v24\.[0-9]+\.[0-9]+-linux-x64\.tar\.xz$/ {print $2; exit}' "$work/SHASUMS256.txt")
if [[ -z "$archive" ]]; then echo 'Could not identify the Node 24 x64 archive.' >&2; exit 1; fi
curl -fsSL --retry 2 "https://nodejs.org/dist/latest-v24.x/$archive" -o "$work/$archive"
(cd "$work" && grep -F "  $archive" SHASUMS256.txt | sha256sum --check -)
sudo install -d -m 0755 /opt/node
sudo tar -xJf "$work/$archive" -C /opt/node --strip-components=1
export PATH="/opt/node/bin:$PATH"
node --version
npm --version

echo 'Preparing Scoop B Wire...'
sudo install -d -o ubuntu -g ubuntu -m 0755 /opt/scoopbwire
git clone --branch feature/aws-lightsail-demo --single-branch https://github.com/roydumas/scoopbwire.git /opt/scoopbwire/app
cd /opt/scoopbwire/app
if ! cmp -s "$0" deploy/install-ubuntu-demo.sh; then
  echo 'The deployment branch changed after this script was downloaded. Stop and obtain the matching version.' >&2; exit 1
fi
npm ci --omit=dev

echo 'Importing the public Scoop B archive. This can take several minutes...'
python3 scripts/import_scoop.py
python3 - <<'PY'
import sqlite3
p='data/scoopb_articles.sqlite3'
c=sqlite3.connect(f'file:{p}?mode=ro',uri=True)
count=c.execute('SELECT COUNT(*) FROM articles').fetchone()[0]
result=c.execute('PRAGMA integrity_check').fetchone()[0]
if count == 0 or result != 'ok': raise SystemExit('Article database did not pass validation')
print(f'Validated {count} articles; SQLite integrity: {result}')
c.close()
PY
if ! id scoopbwire >/dev/null 2>&1; then sudo useradd --system --home-dir /var/lib/scoopbwire --shell /usr/sbin/nologin scoopbwire; fi
sudo install -d -o scoopbwire -g scoopbwire -m 0750 /var/lib/scoopbwire
sudo install -o scoopbwire -g scoopbwire -m 0640 data/scoopb_articles.sqlite3 /var/lib/scoopbwire/scoopb_articles.sqlite3
sudo install -m 0644 deploy/scoopbwire.service /etc/systemd/system/scoopbwire.service
sudo systemctl daemon-reload
sudo systemctl enable --now scoopbwire
curl -fsS --retry 10 --retry-delay 2 --retry-connrefused --max-time 3 http://127.0.0.1:3000/health
printf '\n'

echo 'Installing Caddy from the official Caddy repository...'
curl -1fsSL 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' -o "$work/caddy.key"
gpg --dearmor --output "$work/caddy.gpg" "$work/caddy.key"
sudo install -m 0644 "$work/caddy.gpg" /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1fsSL 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' -o "$work/caddy.list"
sudo install -m 0644 "$work/caddy.list" /etc/apt/sources.list.d/caddy-stable.list
sudo apt-get update
sudo DEBIAN_FRONTEND=noninteractive apt-get install -y caddy
sudo caddy validate --config /opt/scoopbwire/app/deploy/Caddyfile --adapter caddyfile
sudo install -m 0644 deploy/Caddyfile /etc/caddy/Caddyfile
sudo systemctl enable --now caddy
sudo systemctl reload caddy

echo 'Setup complete. Caddy is requesting HTTPS certificates; DNS and certificate issuance can take a few minutes.'
echo 'Check: sudo systemctl status scoopbwire caddy --no-pager'
echo 'Then visit: https://scoopbwire.com and https://www.scoopbwire.com'
echo 'Publisher registration is a design demo; real accounts and payment are disabled.'
