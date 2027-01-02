# Scoop B Wire

A starter sports syndication site using the imported Scoop B WordPress archive. Node.js 22.13+ and a local SQLite database are required; Node 24 LTS is recommended. No npm dependencies are needed.

## Run locally

1. Obtain `ScoopB-Article-Archive.zip` from the project owner and extract `scoopb_articles.sqlite3` into the `data` folder. The database is intentionally ignored by Git because this repository is public and the archive contains complete articles.
2. Run `npm start` and open http://localhost:3000.
3. To use a different database path, set `SCOOP_DB_PATH`. Set `PORT` to change the port.

`npm test` builds a temporary fixture and exercises article browsing, filtering, pagination, detail pages, and input handling. The production archive is not required for tests.

## Archive and syndication

The importer in `scripts/import_scoop.py` reads Scoop B's public WordPress API and upserts article data into the database. Python 3 and curl are required. Run `python scripts/import_scoop.py` from the repository root to import or refresh. It does not remove source-deleted posts. Do not commit the downloaded database. Run imports separately from the web process; use a backup and an operational database strategy before production.

Sports/team tags use exact names and keywords in title/excerpt and are provisional: many articles have no team or sport tag. Source category, tag, author, and featured-media IDs are preserved, but not resolved to names or media URLs. Article images use URLs found in the source content; the images are not copied. Article bodies are presented as escaped plain text, not raw WordPress HTML. This prevents embedded markup from executing but currently loses paragraph formatting. Confirm content and media syndication rights and establish publisher-specific policies before going live.

This is an early site foundation. No authentication, paywall, automatic sync, editorial tag management, or production deployment is included.

## Publisher subscription: local preview only

The publisher flow is available only as a localhost preview. It supports local registration and sign-in, a $19.99 USD monthly Stripe test checkout, profile name, HTTPS profile-image URL, social links, and up to 10 HTTPS RSS/Atom feed URLs. It does not support image-file upload yet. A running local server checks active subscriptions and polls feeds every 15 minutes, saving feed-supplied article details to a pending review queue. The publisher account page lists staged items. No review/publish UI or public syndication exists yet. Feed redirects are not followed. Feeds returning only excerpts cannot supply full text.

To enable the preview, install dependencies (`npm install`), configure Stripe test credentials in your local environment, and start the server with `PUBLISHER_PREVIEW=1`. Set `STRIPE_TEST_SECRET_KEY` to an `rk_test_...` restricted test key (or `sk_test_...` test secret key) and `STRIPE_TEST_WEBHOOK_SECRET` to the signing secret from a Stripe test webhook or Stripe CLI forwarding to `http://127.0.0.1:3000/publisher/webhook`. Never commit secrets. The application binds to `127.0.0.1` when the preview is enabled; use `http://127.0.0.1:3000/publisher/register`. Configure the Stripe test customer portal before using subscription management. Checkout can take a short time to appear active while Stripe delivers the verified webhook.

The preview uses local password accounts and is intentionally not production-ready: email verification, password recovery, robust distributed session/rate limiting, operational monitoring, review/publication controls, image upload, and multi-instance billing concurrency are not implemented. The worker rejects private/reserved DNS responses, pins the validated address, refuses redirects, limits time and size, and rejects XML entity declarations. It requires an active local status and a fresh Stripe subscription check before staging items. Check this design and subscription reconciliation against production requirements before enabling it publicly. Test-mode Stripe credentials and an externally configured test webhook are required for an end-to-end payment test.

### Publisher signup design demo

With the article database in place, run `npm start` and visit `http://localhost:3000/publisher/demo` (or `/publisher/register`) to preview the passwordless signup design. Stripe keys and the publisher preview flag are not required. Entering an email shows a demo confirmation; it does not send a link or create an account. To show the optional text-message choice, set `PUBLISHER_DEMO_SMS=1` before starting the server. SMS and email verification are not implemented. The older password-based local test-account login remains available only when publisher preview is enabled; the demo form does not create those accounts.

### Passwordless publisher accounts (feature-flagged)

The new email-link account flow is off by default. It creates a publisher account only after the recipient opens the emailed link and confirms it, and supports profile and feed URL storage. The new accounts do **not** yet have subscription checkout or scheduled feed import; those remain restricted to the older localhost preview. Do not advertise billing or feed processing as active. The SMS demo is separate and does not send messages.

To test the email flow, install dependencies with `npm ci`, use a separate writable SQLite file, and set `PUBLISHER_AUTH_ENABLED=1`, `PUBLISHER_BASE_URL` to the exact public HTTPS origin (or localhost for development), `PUBLISHER_DB_PATH` to the writable publisher database, `AWS_REGION=us-west-2`, and `PUBLISHER_EMAIL_FROM=hello@scoopbwire.com`. Do not enable `PUBLISHER_PREVIEW` at the same time. The AWS SDK uses its standard credentials provider chain; the process must have narrowly scoped `ses:SendEmail` permission for the verified identity. Do not commit credentials. The Lightsail service reads settings as its own service user, not the developer's local AWS session. Verify a real email end-to-end before exposing the flow to users.

Links expire after 15 minutes, are stored hashed, and require explicit confirmation. Request limits are stored in SQLite; they apply per email and globally on a single instance. Sessions are hashed in the database, expire after seven days, and use HttpOnly, SameSite=Lax and (on HTTPS) Secure cookies. Back up the publisher database with SQLite's online backup facility; losing or replacing it loses publisher accounts and sessions. Verify restore procedures. The default limit is an initial single-instance safeguard, not a substitute for edge abuse protection and monitoring before public launch.

### Publisher test subscriptions and scheduled feed imports

For the passwordless account flow, set `PUBLISHER_STRIPE_TEST_ENABLED=1`, `STRIPE_TEST_SECRET_KEY` to an `sk_test_` or `rk_test_` Stripe key, and `STRIPE_TEST_WEBHOOK_SECRET` to the signing secret for the **test-mode** event destination. The endpoint is `https://scoopbwire.com/publisher/webhook`; subscribe to `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`, and `customer.subscription.deleted`. Configure the test-mode customer portal to enable subscription management. No live Stripe key is accepted. A publisher subscribes through Stripe Checkout for $19.99 USD per month in test mode; checkout return alone never grants access. Status changes are verified against Stripe.

Set `PUBLISHER_FEED_IMPORT_ENABLED=1` to enable the 15-minute background cycle. It reconciles subscription state against Stripe, then retrieves each configured feed only for a matching active, unpaused test subscription. Feed fetching is HTTPS-only, rejects private or mixed DNS answers, pins the address, limits response sizes and time, and does not follow redirects. Imports deduplicate by publisher and source URL, and land in the publisher's pending review queue. They remain private until a site administrator explicitly approves and publishes them through the editorial review queue. Stripe API errors fail closed and are retried in the next cycle.

Publisher data, session and subscription state live in `PUBLISHER_DB_PATH`; do not replace or delete that database during deployment. Use SQLite online backups and test restores. Keep both test credentials in a root-protected server environment file and never commit them or put them into logs. Confirm that the webhook endpoint receives and verifies Stripe test events and that a test feed appears in the queue before relying on the feature.

The test-only Checkout session explicitly sets `managed_payments.enabled=false`, so accounts with Managed Payments enabled by default can exercise the subscription flow without assigning an unverified tax code. This changes only these test sessions; it does not change the Stripe account setting. Before live launch, choose the intended merchant-of-record setup, confirm whether this publisher syndication service is eligible, and assign the correct product tax code and tax treatment with qualified advice. Do not enable live billing by simply replacing the test key.

### Editorial review and publisher stories

With publisher authentication enabled, set `EDITORIAL_REVIEW_ENABLED=1` and `EDITORIAL_ADMIN_EMAILS` to a comma-separated list of verified publisher account email addresses. There is no default administrator; startup fails if the feature is enabled without a valid address. Signed-in administrators can open `/publisher/review`, inspect sanitized source content, edit a headline, assign a sport and optional full team name, approve, reject, or unpublish. CSRF and origin checks apply to every decision, and actions are recorded in `editorial_actions`. Publishing checks that the publisher is active locally and verifies the linked subscription with Stripe; failures prevent publication. Existing published stories remain visible if a subscription is later canceled, while future imports and approvals require an active subscription.

Approved publisher snapshots remain in the publisher SQLite database and are included in public feed search, filters, pagination, hero selection, and stable `/article/publisher/<slug>-<id>` pages. Existing Scoop B article IDs and URLs are unchanged. Exact source URLs already in the Scoop B archive or previously published by another publisher cannot be approved again. If an archive story is added after a publisher story with the same exact URL, the archive copy takes precedence. URL variations are not automatically deduplicated. Publisher content is treated as untrusted: basic text formatting and HTTPS links are sanitized; images, scripts, embeds and styles are removed. Feeds that provide only a summary will publish only that summary; reviewers should verify the original and publication rights.

Disabling editorial review also removes publisher snapshots from the public feed until the feature is enabled again. Preserve and back up both the Scoop B archive database and the publisher database using SQLite-consistent backups. Publisher accounts, review actions and published snapshots depend on the publisher database.

### Daily Scoop B archive refresh

`python3 scripts/refresh_scoop.py` imports recent Scoop B WordPress posts directly into the existing archive; it does not submit them to the publisher review queue. Set `SCOOP_DB_PATH` to the existing archive path. It bootstraps with a 30-day lookback, then resumes from its last successful checkpoint with a one-day overlap. The importer updates by the existing WordPress ID and preserves manual classification; a failed or oversized response does not advance the checkpoint. It does not remove deleted posts. More than 1,000 changed posts in one run requires operator intervention. The initial 30-day lookback is not a full historical backfill.

The optional `deploy/scoopbwire-scoop-refresh.service` and `.timer` run this job daily at 10:00 UTC with a randomized delay of up to ten minutes and catch up after downtime. The service expects the scripts in `/opt/scoopbwire/jobs/scoop-refresh` and the archive at `/var/lib/scoopbwire/scoopb_articles.sqlite3`. Keep separate SQLite-aware backups of the archive; this timer does not create backups.
