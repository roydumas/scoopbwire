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

## Publisher subscription foundation (development only)

`publisher-service.js` is a standalone, test-mode-only service for a separate publisher database. It can store a publisher name, HTTPS avatar URL, social URLs and up to ten HTTPS feed URLs, and prepare Stripe Checkout for a $19.99 USD monthly subscription. Its webhook method verifies Stripe's signature and retrieves the subscription from Stripe before recording its current status. `npm test` exercises this using a mocked Stripe client.

This service is **not wired to the website**. It does not implement publisher authentication, profile pages, an image upload, automatic feed retrieval, a review queue, Stripe webhook routing, duplicate checkout prevention, or complete subscription management. The URL validation here is not sufficient for fetching publisher feeds: a future worker must prevent SSRF, validate every redirect and DNS resolution, restrict payload size and fetch time, and enforce editorial review. Do not enable the service on a public site until these pieces have been implemented and tested. No real payment or Stripe account is configured by these changes.
