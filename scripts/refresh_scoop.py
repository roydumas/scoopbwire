#!/usr/bin/env python3
"""Refresh Scoop B's recent WordPress posts in the existing archive."""
import json
import os
import sqlite3
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from import_scoop import API, FIELDS, Text, classify, plain

MAX_PAGES = 10
MAX_RESPONSE_BYTES = 16 * 1024 * 1024

def iso(value):
    return value.astimezone(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')

def fetch_posts(start, end, open_url=urlopen):
    posts, seen = [], set()
    page, total_pages = 1, None
    while total_pages is None or page <= total_pages:
        params = {'per_page': 100, 'page': page, 'orderby': 'modified', 'order': 'asc',
                  'modified_after': iso(start), 'modified_before': iso(end), '_fields': FIELDS}
        request = Request(API + '?' + urlencode(params), headers={'User-Agent': 'ScoopBWire/1.0 (archive refresh)', 'Accept': 'application/json'})
        with open_url(request, timeout=60) as response:
            content = response.read(MAX_RESPONSE_BYTES + 1)
            if len(content) > MAX_RESPONSE_BYTES:
                raise ValueError('WordPress response exceeds the size limit')
            data = json.loads(content)
            pages = int(response.headers['X-WP-TotalPages'])
        if not isinstance(data, list) or pages < 0 or pages > MAX_PAGES:
            raise ValueError('Unexpected or excessive WordPress result; checkpoint not advanced')
        if total_pages is not None and pages != total_pages:
            raise ValueError('WordPress result changed during pagination; retry later')
        total_pages = pages
        if not data and page < total_pages:
            raise ValueError('WordPress returned an incomplete page')
        for post in data:
            pid = post.get('id')
            if not isinstance(pid, int) or pid in seen or not post.get('link'):
                raise ValueError('Invalid or repeated WordPress post')
            seen.add(pid)
            posts.append(post)
        page += 1
    return posts

def refresh(database, now=None, fetch=fetch_posts):
    now = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    cutoff = now - timedelta(minutes=5)
    db = sqlite3.connect(Path(database).resolve().as_uri() + '?mode=rw', uri=True, timeout=30)
    try:
        publisher = db.execute("SELECT id FROM publishers WHERE id=1 AND site_url='https://scoopb.com/'").fetchone()
        if not publisher:
            raise ValueError('Scoop B publisher not found in archive')
        # Bootstrap from a bounded lookback; later runs retry the full period since the last success.
        db.execute('CREATE TABLE IF NOT EXISTS scoop_refresh_state (id INTEGER PRIMARY KEY CHECK(id=1), completed_through TEXT NOT NULL)')
        state = db.execute('SELECT completed_through FROM scoop_refresh_state WHERE id=1').fetchone()
        start = datetime.fromisoformat(state[0].replace('Z', '+00:00')) - timedelta(days=1) if state else now - timedelta(days=30)
        if start >= cutoff:
            raise ValueError('Refresh checkpoint is in the future')
        posts = fetch(start, cutoff)
        inserted = updated = 0
        with db:
            for p in posts:
                pid = p['id']
                existing = db.execute('SELECT id FROM articles WHERE publisher_id=1 AND source_id=?', (pid,)).fetchone()
                content = p.get('content', {}).get('rendered', '')
                title = plain(p.get('title', {}).get('rendered', ''))
                excerpt = p.get('excerpt', {}).get('rendered', '')
                if not title or not p.get('link'):
                    raise ValueError('WordPress post is missing its title or URL')
                parser = Text(); parser.feed(content)
                db.execute('''INSERT INTO articles(publisher_id,source_id,source_url,title,published_local,published_utc,modified_local,content_html,content_text,excerpt,featured_media_id,author_id,source_categories,source_tags,image_urls)
                  VALUES(1,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(publisher_id,source_id) DO UPDATE SET source_url=excluded.source_url,title=excluded.title,published_local=excluded.published_local,published_utc=excluded.published_utc,modified_local=excluded.modified_local,content_html=excluded.content_html,content_text=excluded.content_text,excerpt=excluded.excerpt,featured_media_id=excluded.featured_media_id,author_id=excluded.author_id,source_categories=excluded.source_categories,source_tags=excluded.source_tags,image_urls=excluded.image_urls,imported_at=CURRENT_TIMESTAMP''',
                  (pid,p['link'],title,p.get('date'),p.get('date_gmt'),p.get('modified'),content,plain(content),plain(excerpt),p.get('featured_media'),p.get('author'),json.dumps(p.get('categories',[])),json.dumps(p.get('tags',[])),json.dumps(parser.images)))
                row = db.execute('SELECT id FROM articles WHERE publisher_id=1 AND source_id=?', (pid,)).fetchone()[0]
                db.execute("DELETE FROM article_sports WHERE article_id=? AND method='title_excerpt_rules'", (row,))
                db.execute("DELETE FROM article_teams WHERE article_id=? AND method='title_excerpt_rules'", (row,))
                sports, teams = classify(title, excerpt)
                db.executemany('INSERT OR IGNORE INTO article_sports VALUES(?,?,?)', [(row,s,'title_excerpt_rules') for s in sports])
                db.executemany('INSERT OR IGNORE INTO article_teams VALUES(?,?,?,?)', [(row,s,t,'title_excerpt_rules') for s,t in teams])
                if existing: updated += 1
                else: inserted += 1
            db.execute('INSERT INTO scoop_refresh_state VALUES(1,?) ON CONFLICT(id) DO UPDATE SET completed_through=excluded.completed_through', (iso(cutoff),))
        return inserted, updated
    finally:
        db.close()

def main():
    database = os.environ.get('SCOOP_DB_PATH', str(Path(__file__).resolve().parent.parent / 'data' / 'scoopb_articles.sqlite3'))
    try:
        inserted, updated = refresh(database)
        print(f'Scoop B refresh complete: {inserted} imported, {updated} refreshed', flush=True)
    except Exception as exc:
        print(f'Scoop B refresh failed: {exc}', file=sys.stderr, flush=True)
        return 1
    return 0

if __name__ == '__main__':
    raise SystemExit(main())
