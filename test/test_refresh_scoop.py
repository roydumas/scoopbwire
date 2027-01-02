import os
import sqlite3
import sys
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / 'scripts'))
from refresh_scoop import refresh, fetch_posts

NOW = datetime(2027, 1, 2, 12, tzinfo=timezone.utc)
def post(pid=123, title='Brooklyn Nets update'):
    return {'id':pid,'link':f'https://scoopb.com/story-{pid}/','title':{'rendered':title},'excerpt':{'rendered':'NBA news'},'content':{'rendered':'<p>Hello</p>'},'date_gmt':'2027-01-02T10:00:00'}

class RefreshTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory(); self.db=Path(self.temp.name)/'archive.db'
        d=sqlite3.connect(self.db)
        d.executescript('''CREATE TABLE publishers(id INTEGER PRIMARY KEY,name TEXT,site_url TEXT);
        INSERT INTO publishers VALUES(1,'Scoop B','https://scoopb.com/');
        CREATE TABLE articles(id INTEGER PRIMARY KEY,publisher_id INTEGER,source_id INTEGER,source_url TEXT UNIQUE,title TEXT,published_local TEXT,published_utc TEXT,modified_local TEXT,content_html TEXT,content_text TEXT,excerpt TEXT,featured_media_id INTEGER,author_id INTEGER,source_categories TEXT,source_tags TEXT,image_urls TEXT,imported_at TEXT,UNIQUE(publisher_id,source_id));
        CREATE TABLE article_sports(article_id INTEGER,sport TEXT,method TEXT,PRIMARY KEY(article_id,sport));
        CREATE TABLE article_teams(article_id INTEGER,sport TEXT,team TEXT,method TEXT,PRIMARY KEY(article_id,sport,team));''');d.close()
    def tearDown(self): self.temp.cleanup()
    def test_import_updates_without_duplicates_and_preserves_manual_tags(self):
        self.assertEqual(refresh(self.db,NOW,lambda a,b:[post()]),(1,0))
        d=sqlite3.connect(self.db);d.execute("INSERT INTO article_sports VALUES(1,'NFL','manual')");d.commit();d.close()
        self.assertEqual(refresh(self.db,NOW.replace(day=3),lambda a,b:[post(title='NBA update')]),(0,1))
        d=sqlite3.connect(self.db);self.assertEqual(d.execute('SELECT count(*) FROM articles').fetchone()[0],1);self.assertIn(('NFL','manual'),d.execute('SELECT sport,method FROM article_sports').fetchall());d.close()
    def test_failure_rolls_back_posts_and_does_not_advance_checkpoint(self):
        refresh(self.db,NOW,lambda a,b:[post()])
        def failure(a,b): return [post(124),post(125,'')]
        with self.assertRaises(ValueError): refresh(self.db,NOW.replace(day=3),failure)
        d=sqlite3.connect(self.db);self.assertEqual(d.execute('SELECT count(*) FROM articles').fetchone()[0],1);self.assertEqual(d.execute('SELECT completed_through FROM scoop_refresh_state').fetchone()[0],'2027-01-02T11:55:00Z');d.close()
    def test_missing_database_does_not_create_one(self):
        with self.assertRaises(sqlite3.OperationalError): refresh(self.db.parent/'missing',NOW,lambda a,b:[])

class FetchTests(unittest.TestCase):
    def response(self, entries, pages):
        import io, json
        class Response(io.BytesIO):
            headers={'X-WP-TotalPages': str(pages)}
        return Response(json.dumps(entries).encode())
    def test_pages_are_combined_and_empty_result_succeeds(self):
        calls=[]
        def request(req,timeout):
            calls.append(req.full_url)
            return self.response([post(len(calls))],2)
        self.assertEqual(len(fetch_posts(NOW,NOW,request)),2)
        self.assertEqual(len(calls),2)
        self.assertEqual(fetch_posts(NOW,NOW,lambda req,timeout:self.response([],0)),[])
    def test_excessive_or_changing_page_count_fails_closed(self):
        with self.assertRaises(ValueError): fetch_posts(NOW,NOW,lambda req,timeout:self.response([],11))
        calls=[]
        def changing(req,timeout):
            calls.append(1)
            return self.response([post(len(calls))],2 if len(calls)==1 else 1)
        with self.assertRaises(ValueError): fetch_posts(NOW,NOW,changing)

if __name__ == '__main__': unittest.main()
