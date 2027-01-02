import {pathToFileURL} from 'node:url';

// The archive and publisher stores remain separate; only approved snapshots are
// exposed. A matching archive URL always takes precedence over a publisher copy.
export function createPublisherPublicReader(db,databasePath,{requireActive=false}={}) {
 const uri=pathToFileURL(databasePath);uri.searchParams.set('mode','ro');
 db.prepare('ATTACH DATABASE ? AS syndicated').run(uri.href);
 db.prepare("SELECT item_id FROM syndicated.editorial_publications LIMIT 0").all();
 const eligible=`e.state='published' AND f.status='published'${requireActive?" AND p.subscription_status='active'":''} AND NOT EXISTS (SELECT 1 FROM main.articles original WHERE original.source_url=e.source_url)`;
 const publisherFrom=`syndicated.editorial_publications e JOIN syndicated.publisher_feed_items f ON f.id=e.item_id JOIN syndicated.publisher_accounts p ON p.id=e.publisher_id`;
 function metadata(){
  const allSports=db.prepare('SELECT sport,COUNT(*) AS n FROM main.article_sports GROUP BY sport').all();
  const addSports=db.prepare(`SELECT e.sport,COUNT(*) AS n FROM ${publisherFrom} WHERE ${eligible} AND e.sport<>'' GROUP BY e.sport`).all();
  const sportsMap=new Map();for(const row of [...allSports,...addSports])sportsMap.set(row.sport,(sportsMap.get(row.sport)||0)+row.n);
  const sports=[...sportsMap].map(([sport,count])=>({sport,count})).sort((a,b)=>a.sport.localeCompare(b.sport));
  const allTeams=db.prepare('SELECT sport,team,COUNT(*) AS n FROM main.article_teams GROUP BY sport,team').all();
  const addTeams=db.prepare(`SELECT e.sport,et.team,COUNT(*) AS n FROM ${publisherFrom} JOIN syndicated.editorial_publication_teams et ON et.item_id=e.item_id WHERE ${eligible} AND e.sport<>'' GROUP BY e.sport,et.team`).all();
  const teamsMap=new Map();for(const row of [...allTeams,...addTeams]){const key=JSON.stringify([row.sport,row.team]);const old=teamsMap.get(key);teamsMap.set(key,{sport:row.sport,team:row.team,count:(old?.count||0)+row.n})}
  return {sports,teams:[...teamsMap.values()].sort((a,b)=>a.team.localeCompare(b.team)||a.sport.localeCompare(b.sport))};
 }
 function query({sport='',team='',q='',limit=20,offset=0}={}){
  const aw=['1=1'],pw=[eligible],a=[],p=[];
  if(sport){aw.push('EXISTS (SELECT 1 FROM main.article_sports s WHERE s.article_id=a.id AND s.sport=?)');a.push(sport);pw.push('e.sport=?');p.push(sport)}
  if(team){aw.push('EXISTS (SELECT 1 FROM main.article_teams t WHERE t.article_id=a.id AND t.team=?)');a.push(team);pw.push('EXISTS (SELECT 1 FROM syndicated.editorial_publication_teams et WHERE et.item_id=e.item_id AND et.team=?)');p.push(team)}
  if(q){const term='%'+q.replace(/[\\%_]/g,'\\$&')+'%';aw.push("(a.title LIKE ? ESCAPE '\\' OR a.excerpt LIKE ? ESCAPE '\\')");a.push(term,term);pw.push("(e.title LIKE ? ESCAPE '\\' OR e.excerpt LIKE ? ESCAPE '\\')");p.push(term,term)}
  const union=`SELECT a.id,a.title,a.excerpt,a.published_utc,a.image_urls,p.name AS publisher,'archive' AS kind FROM main.articles a JOIN main.publishers p ON p.id=a.publisher_id WHERE ${aw.join(' AND ')} UNION ALL SELECT e.item_id AS id,e.title,e.excerpt,e.published_utc,'[]' AS image_urls,p.display_name AS publisher,'publisher' AS kind FROM ${publisherFrom} WHERE ${pw.join(' AND ')}`;
  const args=[...a,...p];const total=db.prepare(`SELECT count(*) AS n FROM (${union})`).get(...args).n;
  const rows=db.prepare(`SELECT * FROM (${union}) ORDER BY published_utc DESC,kind ASC,id DESC LIMIT ? OFFSET ?`).all(...args,limit,offset);
  return {total,rows};
 }
 function find(id){return db.prepare(`SELECT e.*,p.display_name AS publisher FROM ${publisherFrom} WHERE ${eligible} AND e.item_id=?`).get(id)||null}
 function findArchiveDuplicate(id){return db.prepare(`SELECT a.id,a.title FROM syndicated.editorial_publications e JOIN syndicated.publisher_feed_items f ON f.id=e.item_id JOIN syndicated.publisher_accounts p ON p.id=e.publisher_id JOIN main.articles a ON a.source_url=e.source_url WHERE e.item_id=? AND e.state='published' AND f.status='published'${requireActive?" AND p.subscription_status='active'":''} LIMIT 1`).get(id)||null}
 return {metadata,query,find,findArchiveDuplicate};
}
