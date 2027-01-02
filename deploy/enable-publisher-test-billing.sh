#!/usr/bin/env bash
# Read a Stripe test key and webhook secret privately; never echo them.
set -Eeuo pipefail
revision=700eef0a8acee5822ded64329ecf1bd033fe205a
release="/opt/scoopbwire/releases/$revision"
config=/etc/systemd/system/scoopbwire.service.d/publisher-auth.conf
stripe_env=/etc/scoopbwire/stripe-test.env
if [[ $(id -un) != ubuntu ]] || [[ ! -r "$release/server.js" ]] || [[ ! -f "$config" ]] ||
   ! grep -Fxq "WorkingDirectory=$release" "$config" ||
   ! grep -Fxq "ExecStart=/opt/node/bin/node $release/server.js" "$config"; then
  echo 'Stage the reviewed billing release on the Scoop B Wire server first.' >&2; exit 1
fi
sudo -n true
if sudo test -e "$stripe_env" || grep -Fq "EnvironmentFile=$stripe_env" "$config"; then
  echo 'Test billing configuration already exists. Stop and inspect before proceeding.' >&2; exit 1
fi
printf 'Paste the Stripe TEST secret key, then press Enter (input is hidden): '
IFS= read -rs stripe_key </dev/tty
printf '\nPaste the Stripe TEST webhook signing secret, then press Enter (input is hidden): '
IFS= read -rs webhook_key </dev/tty
printf '\n'
if [[ ! "$stripe_key" =~ ^(sk|rk)_test_[A-Za-z0-9_]+$ ]] || [[ ! "$webhook_key" =~ ^whsec_[A-Za-z0-9_+-]+$ ]]; then
  unset stripe_key webhook_key
  echo 'The test key or webhook secret format was not recognized. Nothing changed.' >&2; exit 1
fi
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
umask 077
printf 'STRIPE_TEST_SECRET_KEY=%s\nSTRIPE_TEST_WEBHOOK_SECRET=%s\nPUBLISHER_STRIPE_TEST_ENABLED=1\nPUBLISHER_FEED_IMPORT_ENABLED=1\n' "$stripe_key" "$webhook_key" > "$work/stripe.env"
unset stripe_key webhook_key
cp "$config" "$work/previous.conf"
cp "$config" "$work/updated.conf"
printf '\nEnvironmentFile=%s\n' "$stripe_env" >> "$work/updated.conf"
sudo install -o root -g root -m 0600 "$work/stripe.env" "$stripe_env"
rollback(){
  echo 'Activation failed; restoring the prior service configuration.' >&2
  sudo install -o root -g root -m 0644 "$work/previous.conf" "$config"
  sudo rm -f "$stripe_env"
  sudo systemctl daemon-reload
  sudo systemctl restart scoopbwire || true
}
trap rollback ERR
sudo install -o root -g root -m 0644 "$work/updated.conf" "$config"
sudo systemctl daemon-reload
sudo systemctl restart scoopbwire
curl -fs --retry 10 --retry-connrefused --retry-delay 2 --max-time 3 http://127.0.0.1:3000/health > "$work/health"
curl -fs --max-time 10 http://127.0.0.1:3000/publisher/register > "$work/signup"
grep -q 'checkout is in test mode' "$work/signup"
status=$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' -d '{}' http://127.0.0.1:3000/publisher/webhook)
[[ "$status" == 400 ]]
trap - ERR
echo 'Stripe test billing and feed imports are enabled; the webhook rejects unsigned requests.'
echo 'A real test checkout, signed webhook, and sample feed still need verification.'
