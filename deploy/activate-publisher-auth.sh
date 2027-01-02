#!/usr/bin/env bash
# Accept one IAM access key pair from the user's terminal; never echo it.
set -Eeuo pipefail
revision=065f480c75fb352fa96931dc1fb9e77ebcbf2198
release="/opt/scoopbwire/releases/$revision"
envfile=/etc/scoopbwire/publisher-auth.env
dropin=/etc/systemd/system/scoopbwire.service.d/publisher-auth.conf
if [[ $(id -un) != ubuntu ]] || [[ ! -r "$release/server.js" ]] || [[ ! -f /etc/systemd/system/scoopbwire.service ]] || ! id scoopbwire >/dev/null 2>&1; then
  echo 'Prepare the release on the Scoop B Wire server first.' >&2; exit 1
fi
if sudo test -e "$envfile" || sudo test -e "$dropin"; then
  echo 'Publisher auth configuration already exists. Stop and inspect it before proceeding.' >&2; exit 1
fi
sudo -n true
printf 'Paste the copied SES key pair, then press Enter (input is hidden): '
IFS= read -rs pair </dev/tty
printf '\n'
access_id=${pair%%:*}; access_secret=${pair#*:}; unset pair
if [[ ! "$access_id" =~ ^AKIA[A-Z0-9]{16}$ ]] || [[ ! "$access_secret" =~ ^[A-Za-z0-9/+=]{40}$ ]]; then
  unset access_id access_secret
  echo 'The key pair format was not recognized. Nothing changed.' >&2; exit 1
fi
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
umask 077
printf 'AWS_ACCESS_KEY_ID=%s\nAWS_SECRET_ACCESS_KEY=%s\nAWS_REGION=us-west-2\nPUBLISHER_AUTH_ENABLED=1\nPUBLISHER_BASE_URL=https://scoopbwire.com\nPUBLISHER_DB_PATH=/var/lib/scoopbwire/publishers.sqlite3\nPUBLISHER_EMAIL_FROM=hello@scoopbwire.com\n' "$access_id" "$access_secret" > "$work/auth.env"
unset access_id access_secret
cat > "$work/publisher-auth.conf" <<CONFIG
[Service]
WorkingDirectory=$release
EnvironmentFile=$envfile
ExecStart=
ExecStart=/opt/node/bin/node $release/server.js
CONFIG
sudo install -d -o root -g root -m 0700 /etc/scoopbwire
sudo install -d -o root -g root -m 0755 /etc/systemd/system/scoopbwire.service.d
sudo install -o root -g root -m 0600 "$work/auth.env" "$envfile"
sudo install -o root -g root -m 0644 "$work/publisher-auth.conf" "$dropin"
rollback(){
  echo 'Activation failed; restoring the prior service configuration.' >&2
  sudo rm -f "$dropin" "$envfile"
  sudo systemctl daemon-reload
  sudo systemctl restart scoopbwire || true
  echo 'The IAM access key was not deleted; keep its ID and disable it in IAM if it is no longer needed.' >&2
}
trap 'rollback' ERR
sudo systemctl daemon-reload
sudo systemctl restart scoopbwire
curl -fs --retry 10 --retry-connrefused --retry-delay 2 --max-time 3 http://127.0.0.1:3000/health > "$work/health"
curl -fs --max-time 10 http://127.0.0.1:3000/publisher/register > "$work/signup"
grep -q 'action="/publisher/request-link"' "$work/signup"
trap - ERR
echo 'Publisher sign-in is enabled and the site is responding. Next, test an email to an address you control.'
