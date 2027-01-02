#!/usr/bin/env python3
"""Import ScoopB's public WordPress archive to SQLite. Requires Python 3 and curl."""
import sqlite3, json, re, html, subprocess, time, sys
from html.parser import HTMLParser
from urllib.parse import urlencode
from pathlib import Path

ROOT=Path(__file__).resolve().parent
DB=ROOT.parent/'data'/'scoopb_articles.sqlite3'
API='https://scoopb.com/wp-json/wp/v2/posts'
FIELDS='id,date,date_gmt,modified,link,title,content,excerpt,categories,tags,featured_media,author'
TEAMS={
 'NBA': ['Atlanta Hawks','Boston Celtics','Brooklyn Nets','Charlotte Hornets','Chicago Bulls','Cleveland Cavaliers','Dallas Mavericks','Denver Nuggets','Detroit Pistons','Golden State Warriors','Houston Rockets','Indiana Pacers','Los Angeles Clippers','Los Angeles Lakers','Memphis Grizzlies','Miami Heat','Milwaukee Bucks','Minnesota Timberwolves','New Orleans Pelicans','New York Knicks','Oklahoma City Thunder','Orlando Magic','Philadelphia 76ers','Phoenix Suns','Portland Trail Blazers','Sacramento Kings','San Antonio Spurs','Toronto Raptors','Utah Jazz','Washington Wizards'],
 'NFL': ['Arizona Cardinals','Atlanta Falcons','Baltimore Ravens','Buffalo Bills','Carolina Panthers','Chicago Bears','Cincinnati Bengals','Cleveland Browns','Dallas Cowboys','Denver Broncos','Detroit Lions','Green Bay Packers','Houston Texans','Indianapolis Colts','Jacksonville Jaguars','Kansas City Chiefs','Las Vegas Raiders','Los Angeles Chargers','Los Angeles Rams','Miami Dolphins','Minnesota Vikings','New England Patriots','New Orleans Saints','New York Giants','New York Jets','Philadelphia Eagles','Pittsburgh Steelers','San Francisco 49ers','Seattle Seahawks','Tampa Bay Buccaneers','Tennessee Titans','Washington Commanders'],
 'MLB': ['Atlanta Braves','Baltimore Orioles','Boston Red Sox','Chicago Cubs','Chicago White Sox','Cincinnati Reds','Cleveland Guardians','Colorado Rockies','Detroit Tigers','Houston Astros','Kansas City Royals','Los Angeles Angels','Los Angeles Dodgers','Miami Marlins','Milwaukee Brewers','Minnesota Twins','New York Mets','New York Yankees','Philadelphia Phillies','Pittsburgh Pirates','San Diego Padres','San Francisco Giants','Seattle Mariners','St. Louis Cardinals','Tampa Bay Rays','Texas Rangers','Toronto Blue Jays','Washington Nationals'],
 'NHL': ['Boston Bruins','Buffalo Sabres','Carolina Hurricanes','Chicago Blackhawks','Colorado Avalanche','Dallas Stars','Detroit Red Wings','Edmonton Oilers','Florida Panthers','Los Angeles Kings','Montreal Canadiens','New Jersey Devils','New York Islanders','New York Rangers','Pittsburgh Penguins','Toronto Maple Leafs','Vancouver Canucks','Vegas Golden Knights','Washington Capitals','Winnipeg Jets']}
class Text(HTMLParser):
 def __init__(self): super().__init__(); self.bits=[]; self.images=[]
 def handle_data(self,v): self.bits.append(v)
 def handle_starttag(self,t,a):
  d=dict(a)
  if t=='img' and d.get('src'): self.images.append(d['src'])
def plain(s):
 p=Text();p.feed(s or '');return re.sub(r'\s+',' ',' '.join(p.bits)).strip()
def classify(title,excerpt):
 text=plain(title)+' '+plain(excerpt); found=[]; sports=set()
 for sport,teams in TEAMS.items():
  for team in teams:
   if re.search(r'(?<!\w)'+re.escape(team)+r'(?!\w)',text,re.I): found.append((sport,team));sports.add(sport)
 for sport in ('NBA','NFL','WNBA','NHL','MLB','MMA'):
  if re.search(r'(?<!\w)'+sport+r'(?!\w)',text,re.I):sports.add(sport)
 if re.search(r'\b(boxing|boxer)\b',text,re.I): sports.add('Boxing')
 return sorted(sports),found

def fetch(page):
 params={'per_page':100,'page':page,'_fields':FIELDS}
 url=API+'?'+urlencode(params)
 for attempt in range(3):
  result=subprocess.run(['curl','--fail','--silent','--show-error','--location','--max-time','60',url],capture_output=True)
  if result.returncode==0:
   items=json.loads(result.stdout)
   if isinstance(items,list):return items
   raise ValueError('Unexpected response')
  print('Request failed:',result.stderr.decode(errors='replace').strip(),file=sys.stderr)
  if attempt<2: time.sleep(2**attempt)
 raise RuntimeError('Unable to retrieve page '+str(page))

def main():
 DB.parent.mkdir(parents=True, exist_ok=True)
 db=sqlite3.connect(DB);db.executescript('''
 CREATE TABLE IF NOT EXISTS publishers (id INTEGER PRIMARY KEY,name TEXT NOT NULL,site_url TEXT NOT NULL UNIQUE);
 CREATE TABLE IF NOT EXISTS articles (id INTEGER PRIMARY KEY, publisher_id INTEGER NOT NULL,source_id INTEGER NOT NULL,source_url TEXT NOT NULL UNIQUE,title TEXT NOT NULL,published_local TEXT,published_utc TEXT,modified_local TEXT,content_html TEXT,content_text TEXT,excerpt TEXT,featured_media_id INTEGER,author_id INTEGER,source_categories TEXT,source_tags TEXT,image_urls TEXT,imported_at TEXT DEFAULT CURRENT_TIMESTAMP, UNIQUE(publisher_id,source_id));
 CREATE TABLE IF NOT EXISTS article_sports (article_id INTEGER NOT NULL,sport TEXT NOT NULL,method TEXT NOT NULL,PRIMARY KEY(article_id,sport));
 CREATE TABLE IF NOT EXISTS article_teams (article_id INTEGER NOT NULL,sport TEXT NOT NULL,team TEXT NOT NULL,method TEXT NOT NULL,PRIMARY KEY(article_id,sport,team));
 CREATE INDEX IF NOT EXISTS idx_articles_date ON articles(published_utc DESC); CREATE INDEX IF NOT EXISTS idx_sports ON article_sports(sport,article_id); CREATE INDEX IF NOT EXISTS idx_teams ON article_teams(team,article_id);
 INSERT OR IGNORE INTO publishers(id,name,site_url) VALUES(1,'Scoop B','https://scoopb.com/');''')
 page=1; seen=set()
 while True:
  posts=fetch(page)
  if not posts:break
  new=0
  with db:
   for p in posts:
    pid=p['id']
    if pid in seen:continue
    seen.add(pid);new+=1
    content=p.get('content',{}).get('rendered','');title=plain(p.get('title',{}).get('rendered',''));excerpt=p.get('excerpt',{}).get('rendered','');parser=Text();parser.feed(content)
    db.execute('''INSERT INTO articles(publisher_id,source_id,source_url,title,published_local,published_utc,modified_local,content_html,content_text,excerpt,featured_media_id,author_id,source_categories,source_tags,image_urls) VALUES(1,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(publisher_id,source_id) DO UPDATE SET source_url=excluded.source_url,title=excluded.title,published_local=excluded.published_local,published_utc=excluded.published_utc,modified_local=excluded.modified_local,content_html=excluded.content_html,content_text=excluded.content_text,excerpt=excluded.excerpt,featured_media_id=excluded.featured_media_id,author_id=excluded.author_id,source_categories=excluded.source_categories,source_tags=excluded.source_tags,image_urls=excluded.image_urls,imported_at=CURRENT_TIMESTAMP''',(pid,p['link'],title,p.get('date'),p.get('date_gmt'),p.get('modified'),content,plain(content),plain(excerpt),p.get('featured_media'),p.get('author'),json.dumps(p.get('categories',[])),json.dumps(p.get('tags',[])),json.dumps(parser.images)))
    row=db.execute('SELECT id FROM articles WHERE publisher_id=1 AND source_id=?',(pid,)).fetchone()[0]
    db.execute("DELETE FROM article_sports WHERE article_id=? AND method='title_excerpt_rules'",(row,));db.execute("DELETE FROM article_teams WHERE article_id=? AND method='title_excerpt_rules'",(row,))
    sports,teams=classify(title,excerpt)
    db.executemany('INSERT OR IGNORE INTO article_sports VALUES(?,?,?)',[(row,s,'title_excerpt_rules') for s in sports])
    db.executemany('INSERT OR IGNORE INTO article_teams VALUES(?,?,?,?)',[(row,s,t,'title_excerpt_rules') for s,t in teams])
  print(f'Page {page}: {len(posts)} posts, {new} new, {len(seen)} unique this run',flush=True)
  if new==0: raise RuntimeError('Repeated page; stopped to avoid an infinite loop')
  if len(posts)<100:break
  page+=1;time.sleep(0.5)
 print('Saved', db.execute('SELECT count(*) FROM articles').fetchone()[0], 'articles to',DB,flush=True)
if __name__=='__main__':main()
