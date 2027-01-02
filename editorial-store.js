import {DatabaseSync} from 'node:sqlite';
import {articleBodyHtml} from './editorial-content.js';
import {EDITORIAL_TEAMS} from './editorial-teams.js';

export const EDITORIAL_SPORTS=['NBA','NFL','MLB','NHL','WNBA','MMA','Boxing'];
const positiveId=value=>{const id=Number(value);if(!Number.isSafeInteger(id)||id<1)throw Error('Invalid story ID');return id};
const sourceURL=value=>{let u;try{u=new URL(value)}catch{throw Error('Invalid source URL')}if(u.protocol!=='https:'||u.username||u.password)throw Error('Invalid source URL');return u.href};

// Authorization is the caller's responsibility. Decisions and published snapshots
// are committed in the same SQLite transaction as the queue status and audit event.
export function createEditorialStore({databasePath,archivePath}) {
 const db=new DatabaseSync(databasePath);db.exec(`PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
 CREATE TABLE IF NOT EXISTS editorial_publications(
  item_id INTEGER PRIMARY KEY REFERENCES publisher_feed_items(id), publisher_id INTEGER NOT NULL,
  source_url TEXT NOT NULL,title TEXT NOT NULL,excerpt TEXT NOT NULL,body_html TEXT NOT NULL,
  sport TEXT NOT NULL DEFAULT '',team TEXT NOT NULL DEFAULT '',published_utc TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'published',updated_utc TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
 );
 CREATE TABLE IF NOT EXISTS editorial_publication_teams(
  item_id INTEGER NOT NULL REFERENCES editorial_publications(item_id) ON DELETE CASCADE,
  team TEXT NOT NULL,PRIMARY KEY(item_id,team)
 );
 INSERT OR IGNORE INTO editorial_publication_teams(item_id,team)
  SELECT item_id,team FROM editorial_publications WHERE team<>'';
 CREATE UNIQUE INDEX IF NOT EXISTS editorial_published_source ON editorial_publications(source_url) WHERE state='published';
 CREATE TABLE IF NOT EXISTS editorial_actions(
  id INTEGER PRIMARY KEY,item_id INTEGER NOT NULL REFERENCES publisher_feed_items(id),
  actor TEXT NOT NULL,action TEXT NOT NULL,note TEXT NOT NULL DEFAULT '',created_utc TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
 );`);
 // Restore table markup only when the current snapshot exactly matches the old
 // sanitizer output. This preserves editorial changes and never trusts raw HTML.
 db.exec('BEGIN IMMEDIATE');
 try {
  const candidates=db.prepare(`SELECT e.item_id,e.body_html,f.content_html,f.excerpt FROM editorial_publications e JOIN publisher_feed_items f ON f.id=e.item_id WHERE (instr(lower(f.content_html),'<table')>0 OR instr(lower(f.content_html),'<figure')>0)`).all();
  const update=db.prepare('UPDATE editorial_publications SET body_html=? WHERE item_id=? AND body_html=?');
  for(const row of candidates){const legacy=articleBodyHtml(row.content_html,row.excerpt,{preserveTables:false});if(row.body_html!==legacy)continue;const restored=articleBodyHtml(row.content_html,row.excerpt);if(/<(table|figure)[\s>]/i.test(restored))update.run(restored,row.item_id,row.body_html)}
  db.exec('COMMIT');
 } catch(err){db.exec('ROLLBACK');throw err}
 const archive=new DatabaseSync(archivePath,{readOnly:true});
 const archivedTeams=archive.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='article_teams'").get()?archive.prepare('SELECT DISTINCT sport,team FROM article_teams').all():[];
 const existingTeams=db.prepare("SELECT DISTINCT e.sport,t.team FROM editorial_publications e JOIN editorial_publication_teams t ON t.item_id=e.item_id").all();
 const teamsBySport=Object.fromEntries(EDITORIAL_SPORTS.map(sport=>[sport,[...new Set([...(EDITORIAL_TEAMS[sport]||[]),...archivedTeams.filter(t=>t.sport===sport).map(t=>t.team),...existingTeams.filter(t=>t.sport===sport).map(t=>t.team)])].sort((a,b)=>a.localeCompare(b))]));
 const findArchive=archive.prepare('SELECT id,title,source_url FROM articles WHERE source_url=? LIMIT 1');
 const detailStmt=db.prepare(`SELECT f.*,p.display_name,p.subscription_status,p.stripe_customer_id,p.stripe_subscription_id FROM publisher_feed_items f JOIN publisher_accounts p ON p.id=f.publisher_id WHERE f.id=?`);
 const getItem=id=>detailStmt.get(positiveId(id))||null;
 const getDuplicate=url=>{const normalized=sourceURL(url),existing=findArchive.get(normalized);if(existing)return {kind:'archive',id:existing.id,title:existing.title};const prior=db.prepare("SELECT item_id,title FROM editorial_publications WHERE source_url=? AND state='published' LIMIT 1").get(normalized);return prior?{kind:'publisher',id:prior.item_id,title:prior.title}:null};
 function list(status='pending',page=1) {
  if(!['pending','published','rejected','unpublished'].includes(status))throw Error('Invalid review status');
  page=Number(page);if(!Number.isSafeInteger(page)||page<1||page>100000)throw Error('Invalid page');
  const total=db.prepare('SELECT COUNT(*) AS n FROM publisher_feed_items WHERE status=?').get(status).n;
  const items=db.prepare(`SELECT f.id,f.title,f.source_url,f.status,f.published_at,f.imported_at,p.display_name FROM publisher_feed_items f JOIN publisher_accounts p ON p.id=f.publisher_id WHERE f.status=? ORDER BY f.imported_at DESC,f.id DESC LIMIT 50 OFFSET ?`).all(status,(page-1)*50);
  return {items,total,page};
 }
 function decide({id,action,actor,note='',sport='',teams,team='',title=''}) {
  id=positiveId(id);actor=String(actor||'').trim();note=String(note||'').trim();sport=String(sport||'').trim();teams=[...new Set((teams??(team?[team]:[])).map(t=>String(t).trim()).filter(Boolean))];title=String(title||'').trim();
  if(!actor||actor.length>254||note.length>500||!['publish','reject','unpublish'].includes(action))throw Error('Invalid review decision');
  if(sport&&!EDITORIAL_SPORTS.includes(sport))throw Error('Choose a supported sport');
  if(teams.length&&!sport)throw Error('Choose a sport before selecting teams');
  if(teams.length>50||teams.some(t=>!teamsBySport[sport]?.includes(t)))throw Error('Choose teams for the selected sport');
  const item=getItem(id);if(!item)throw Error('Story not found');
  if(action==='publish'&&(!title||title.length>500))throw Error('Title must be 1–500 characters');
  if(action==='publish'&&!String(item.display_name||'').trim())throw Error('Publisher must have a publication name before publishing');
  if(action==='publish'&&(item.subscription_status!=='active'||!item.stripe_customer_id||!item.stripe_subscription_id))throw Error('Publisher subscription must be active before publishing');
  const duplicate=action==='publish'?getDuplicate(item.source_url):null;
  if(duplicate && !(duplicate.kind==='publisher'&&duplicate.id===id))throw Error('This source is already published');
  const source=sourceURL(item.source_url), body=articleBodyHtml(item.content_html,item.excerpt);
  const date=item.published_at&&!Number.isNaN(Date.parse(item.published_at))?new Date(item.published_at).toISOString():new Date().toISOString();
  db.exec('BEGIN IMMEDIATE');
  try {
   const current=db.prepare('SELECT f.status,p.subscription_status,p.stripe_customer_id,p.stripe_subscription_id FROM publisher_feed_items f JOIN publisher_accounts p ON p.id=f.publisher_id WHERE f.id=?').get(id);
   if(!current)throw Error('Story not found');
   if(action==='publish'&&(current.subscription_status!=='active'||current.stripe_customer_id!==item.stripe_customer_id||current.stripe_subscription_id!==item.stripe_subscription_id))throw Error('Publisher subscription must be active before publishing');
   const allowed=action==='unpublish'?current.status==='published':['pending','rejected','unpublished'].includes(current.status);
   if(!allowed)throw Error('Story status has changed; refresh and try again');
   if(action==='publish'){
    db.prepare(`INSERT INTO editorial_publications(item_id,publisher_id,source_url,title,excerpt,body_html,sport,team,published_utc,state)
     VALUES(?,?,?,?,?,?,?,?,?,'published') ON CONFLICT(item_id) DO UPDATE SET title=excluded.title,excerpt=excluded.excerpt,body_html=excluded.body_html,sport=excluded.sport,team=excluded.team,published_utc=excluded.published_utc,state='published',updated_utc=CURRENT_TIMESTAMP`).run(id,item.publisher_id,source,title,String(item.excerpt||'').slice(0,2000),body,sport,teams[0]||'',date);
    db.prepare('DELETE FROM editorial_publication_teams WHERE item_id=?').run(id);
    const addTeam=db.prepare('INSERT INTO editorial_publication_teams(item_id,team) VALUES(?,?)');for(const selected of teams)addTeam.run(id,selected);
   }else if(action==='unpublish')db.prepare("UPDATE editorial_publications SET state='unpublished',updated_utc=CURRENT_TIMESTAMP WHERE item_id=?").run(id);
   const status=action==='publish'?'published':action==='reject'?'rejected':'unpublished';
   db.prepare('UPDATE publisher_feed_items SET status=? WHERE id=?').run(status,id);
   db.prepare('INSERT INTO editorial_actions(item_id,actor,action,note) VALUES(?,?,?,?)').run(id,actor,action,note);
   db.exec('COMMIT');return status;
  } catch(err){db.exec('ROLLBACK');if(String(err.message).includes('UNIQUE constraint failed'))throw Error('This source is already published');throw err}
 }
 const getPublication=id=>{const publication=db.prepare('SELECT * FROM editorial_publications WHERE item_id=?').get(positiveId(id));if(!publication)return null;return {...publication,teams:db.prepare('SELECT team FROM editorial_publication_teams WHERE item_id=? ORDER BY team').all(id).map(row=>row.team)};};
 return {list,getItem,getDuplicate,getPublication,teamsBySport,decide,close(){try{archive.close()}finally{db.close()}}};
}
