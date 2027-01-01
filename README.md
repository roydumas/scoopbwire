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
