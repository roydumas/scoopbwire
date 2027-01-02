#!/usr/bin/env bash
# Resume only after the Scoop B Wire import and service installation.
set -Eeuo pipefail
trap 'printf "\nHTTPS setup stopped at line %s. Share the error output; do not rerun blindly.\n" "$LINENO" >&2' ERR
if [[ $(id -un) != ubuntu ]] || [[ $(uname -m) != x86_64 ]]; then echo 'Expected the ubuntu account on x86_64.' >&2; exit 1; fi
. /etc/os-release
if [[ ${ID:-} != ubuntu || ${VERSION_ID:-} != 24.04 ]]; then echo 'Expected Ubuntu 24.04.' >&2; exit 1; fi
sudo -n true
if [[ -e /etc/caddy/Caddyfile ]] || command -v caddy >/dev/null 2>&1; then echo 'Caddy already exists. Stop and inspect its configuration before proceeding.' >&2; exit 1; fi
if [[ ! -r /opt/scoopbwire/app/deploy/Caddyfile ]]; then echo 'The Scoop B Wire Caddyfile is missing.' >&2; exit 1; fi

echo 'Checking the Scoop B Wire service...'
if ! curl -fsS --retry 10 --retry-delay 2 --retry-connrefused --max-time 3 http://127.0.0.1:3000/health; then
  printf '\nThe service is not responding. Recent service status and logs follow:\n' >&2
  sudo systemctl status scoopbwire --no-pager -l || true
  sudo journalctl -u scoopbwire -n 60 --no-pager || true
  exit 1
fi
printf '\nApplication is responding. Installing Caddy...\n'
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
curl -1fsSL 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' -o "$work/caddy.key"
gpg --dearmor --output "$work/caddy.gpg" "$work/caddy.key"
sudo install -m 0644 "$work/caddy.gpg" /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1fsSL 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' -o "$work/caddy.list"
sudo install -m 0644 "$work/caddy.list" /etc/apt/sources.list.d/caddy-stable.list
sudo apt-get update
sudo DEBIAN_FRONTEND=noninteractive apt-get install -y caddy
sudo caddy validate --config /opt/scoopbwire/app/deploy/Caddyfile --adapter caddyfile
sudo install -m 0644 /opt/scoopbwire/app/deploy/Caddyfile /etc/caddy/Caddyfile
sudo systemctl enable --now caddy
sudo systemctl reload caddy
printf '\nCaddy is configured. HTTPS certificate issuance may take a few minutes.\n'
sudo systemctl is-active scoopbwire caddy
echo 'Check https://scoopbwire.com and https://www.scoopbwire.com.'
