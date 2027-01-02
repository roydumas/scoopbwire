# Scoop B Wire — separate Lightsail demo

This is a deployment preparation for the public article feed and publisher signup **design demo**. Passwordless messaging, publisher login, subscriptions, automated partner feeds and editorial publishing are not production-ready and must not be exposed. The demo does not send messages or create accounts. The SQLite article snapshot is not committed to Git; do not upload it to the public repository.

The fresh-server script `deploy/install-ubuntu-demo.sh` implements the steps below for the confirmed Ubuntu 24.04 x86_64 Lightsail instance. Review it before running. It stops if it detects an existing app, Node directory or Caddy configuration; if a step fails, inspect the error before retrying.

## Infrastructure

- Separate Ubuntu 24.04 Lightsail instance with 1 GB RAM and public IPv4 in `us-west-2`, subject to checking the AWS console's current price and availability.
- Attach a Lightsail static IP in the same region. Allow TCP 80 and 443; restrict SSH to trusted addresses where practical. Do not open application port 3000 to the internet.
- Use the existing Route 53 hosted zone for `scoopbwire.com`. After the instance and IP are known, review existing A, AAAA and CNAME records; point the apex A record to the static IP and use an appropriate `www` record. Do not change existing SES DKIM, MX, DMARC or other email records. Verify public DNS before enabling HTTPS.
- Install Caddy using its official instructions at https://caddyserver.com/docs/install. Caddy obtains certificates after both hostnames resolve to the instance and ports 80 and 443 are reachable. The supplied `Caddyfile` forwards requests to loopback port 3000. Review any existing configuration before replacing it.

## Application

- Install a supported Node 24 release, including npm, using an official/trusted installation method; arrange for `/opt/node/bin/node` to exist, or change `ExecStart` in the systemd unit to the actual absolute binary path. Ensure `node --version` reports Node 24. Do not put secrets into the repo or service file.
- Clone `feature/aws-lightsail-demo` from the Scoop B Wire repository into `/opt/scoopbwire/app`. Run `npm ci --omit=dev` using the same Node installation.
- Place the imported SQLite archive at `/var/lib/scoopbwire/scoopb_articles.sqlite3` with read permission for the service account. The user already has `ScoopB-Article-Archive.zip`; securely transfer the file or separately run the included importer and verify its output. Do not put article data or the archive in Git. Check content and photo rights before a public launch.
- Create the `scoopbwire` system user and ensure the application files are readable and `/var/lib/scoopbwire` is accessible. Review `deploy/scoopbwire.service`, install it under `/etc/systemd/system/`, reload systemd and enable/start the service.
- Verify `curl http://127.0.0.1:3000/health` returns `ok` before routing HTTPS traffic. Check `systemctl status scoopbwire` and the service journal if it fails. Keep `PUBLISHER_PREVIEW=0`; the local account handler is not ready for public use.
- Install `deploy/Caddyfile`, validate Caddy's config and reload Caddy. After certificates provision, verify `https://scoopbwire.com`, `https://www.scoopbwire.com`, article pages and `/publisher/demo`. Confirm the demo makes no claim to send a message or create an account. Verify public port 3000 is closed.

There is no automatic deployment, refresh schedule, backup, production account authentication, or real billing in this demo. Plan snapshot and data backups separately. The $7 instance does not include a separate load balancer, database, or paid backups; check AWS billing and free-tier eligibility.

### Passwordless account rollout

The publisher email flow is implemented behind `PUBLISHER_AUTH_ENABLED=1` but is off in the sample service. It requires the new application files and npm dependencies, a writable persistent publisher SQLite database under `/var/lib/scoopbwire`, an exact HTTPS `PUBLISHER_BASE_URL=https://scoopbwire.com`, and SES API credentials for the service process. Set `AWS_REGION=us-west-2` and `PUBLISHER_EMAIL_FROM=hello@scoopbwire.com`. The SES caller needs only `ses:SendEmail` for the verified `scoopbwire.com` identity, restricted to the `hello@scoopbwire.com` From address where applicable. Never put credentials into the repository or paste them into a support conversation. Use a root-protected systemd EnvironmentFile or another appropriate credential provider, and restrict access to it.

Enable the flag only after a backup plan and rate limiting are in place, then send a real sign-in link to an address you control and verify expiry, one-time use, sign-out and profile persistence. The SES domain verification and a successful send from a developer workstation do not grant the Lightsail service SES permissions. Stripe checkout and the publisher feed worker remain disabled for these public accounts. Do not run the localhost-only publisher preview on the public site.
