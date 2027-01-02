import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createLocalPublisherHandler } from './publisher-local.js';
import { createPublisherAuthHandler, createSesMailer } from './publisher-auth.js';
import { isTestStripeKey } from './publisher-service.js';
import { importPublisherFeeds, reconcilePublisherSubscriptions, verifyActivePublisherSubscription } from './publisher-feed-worker.js';
import Stripe from 'stripe';
import {publisherSignupPage} from './publisher-signup.js';
import {createPublisherPublicReader} from './publisher-public.js';
import {sanitizeEditorialHtml} from './editorial-content.js';

const root = path.dirname(fileURLToPath(import.meta.url));
const dbPath = process.env.SCOOP_DB_PATH || path.join(root, 'data', 'scoopb_articles.sqlite3');
export const resolveBindAddress = env => env.PUBLISHER_PREVIEW === '1' ? '127.0.0.1' : (env.SCOOP_BIND_ADDRESS || '127.0.0.1');
const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const qp = entries => new URLSearchParams(Object.entries(entries).filter(([,v])=>v!=='' && v!==undefined)).toString();
const link = entries => '/?'+qp(entries);
const articleSlug = title => String(title||'').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,80).replace(/-+$/,'') || 'story';
const articlePath = article => `/article/${article.kind==='publisher'?'publisher/':''}${articleSlug(article.title)}-${article.id}`;
const articleIdentity = article => `${article.kind==='publisher'?'p-':''}${article.id}`;
const validURL = value => { try { const u = new URL(value); return u.protocol === 'https:' ? u.href : ''; } catch { return ''; } };
const cleanDate = value => { const d=new Date(value.endsWith('Z')?value:value+'Z'); return Number.isNaN(d.valueOf())?'':new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'America/New_York'}).format(d); };
const imageOf = raw => {try {return (JSON.parse(raw||'[]').map(validURL).find(Boolean))||''}catch{return ''}};
const videos = [
 { id:'OgR_cL66vyU', title:'AEW’s Mark Henry Weighs In On 2021 Tokyo Olympics' },
 { id:'cVQ8U46rMCI', title:'Zach LaVine Makes Crazy Analogy Bulls Teammate Coby White Responds with Ryan Arcidiacono' },
 { id:'9MW8pC51s5U', title:'Gary Payton Discusses Kobe Bryant Hall of Fame, NBA Jam, Michael Jordan and Sonics' },
 { id:'aQTw0fz9npE', title:'Suns, Bucks NBA Finals Reaction with Quentin Richardson and Craig Coshun' }
];
const videoSection = () => `<section class="videos" aria-labelledby="videos-title"><div class="videos-heading"><div><p class="eyebrow">Watch Scoop B</p><h2 id="videos-title">Videos</h2></div><a href="https://www.youtube.com/c/ScoopBTV" target="_blank" rel="noopener noreferrer">More videos</a></div><div class="video-layout"><div class="video-main"><iframe id="video-player" src="https://www.youtube-nocookie.com/embed/${videos[0].id}" title="${escape(videos[0].title)}" loading="lazy" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen></iframe><p id="video-title">${escape(videos[0].title)}</p></div><div class="video-list" aria-label="Scoop B video playlist">${videos.map((v,i)=>`<a class="video-choice ${i===0?'selected':''}" href="https://www.youtube.com/watch?v=${v.id}" data-video-id="${v.id}" data-video-title="${escape(v.title)}" ${i===0?'aria-current="true"':''}><img src="https://i.ytimg.com/vi/${v.id}/mqdefault.jpg" alt="" loading="lazy"><span>${escape(v.title)}</span></a>`).join('')}</div></div></section>`;
const socials = [ ['Instagram','https://www.instagram.com/scoopb'], ['X','https://twitter.com/scoopb'], ['Facebook','https://www.facebook.com/ScoopB/'], ['YouTube','https://www.youtube.com/c/ScoopBTV'], ['TikTok','https://www.tiktok.com/@scoop_b'], ['LinkedIn','https://www.linkedin.com/in/scoopb'] ];
const socialLinks = socials.map(([name,url]) => `<a href="${url}" target="_blank" rel="noopener noreferrer" aria-label="Scoop B on ${name}">${name}</a>`).join('');
const shell = (body,title='Latest Sports News',canonical='') => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(title)} | Scoop B Wire</title>${canonical?`<link rel="canonical" href="${escape(canonical)}">`:''}<link rel="stylesheet" href="/style.css"><script src="/feed.js" defer></script></head><body><header><div class="top"><a class="logo" href="/">SCOOP <b>B</b> <span>WIRE</span></a><div class="top-right"><p>SPORTS. CULTURE. CONVERSATION.</p><div class="site-links" aria-label="Site information"><a href="/about">About</a><a href="/contact">Contact</a><a href="/publisher/register">Publishers</a></div></div></div></header>${body}<footer>${process.env.PUBLISHER_PREVIEW==='1'?'<p><a class="source" href="/publisher">Publisher account</a></p>':''}<div class="footer-links"><a href="/about">About</a><a href="/contact">Contact</a></div><div class="socials"><span>Follow Scoop B</span>${socialLinks}</div><p>Scoop B Wire · Reporting from Scoop B and contributing publishers</p></footer></body></html>`;
const send = (res,status,body,type='text/html; charset=utf-8') => {res.writeHead(status,{'Content-Type':type,'X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'self'; img-src 'self' https:; style-src 'self'; frame-src https://www.youtube-nocookie.com; base-uri 'none'; frame-ancestors 'none'"});res.end(body)};

export function createApp(databasePath=dbPath, {publisherHandler=null,publisherDatabasePath=null}={}) {
 if (!existsSync(databasePath)) throw new Error(`Article database not found at ${databasePath}. See README for setup.`);
 const db=new DatabaseSync(databasePath,{readOnly:true});
 const sports=db.prepare('SELECT sport, COUNT(*) AS count FROM article_sports GROUP BY sport ORDER BY sport').all();
 const teams=db.prepare('SELECT sport,team,COUNT(*) AS count FROM article_teams GROUP BY sport,team ORDER BY team').all();
 const publisherPublic=publisherDatabasePath?createPublisherPublicReader(db,publisherDatabasePath):null;
 const server=createServer(async (req,res)=>{try {
  const u=new URL(req.url,'http://localhost');
  if(u.pathname==='/assets/scoop-b-logo.png') return send(res,200,readFileSync(path.join(root,'public','assets','scoop-b-logo.png')),'image/png');
  if(u.pathname==='/signup-demo.css') return send(res,200,readFileSync(path.join(root,'public','signup-demo.css')),'text/css; charset=utf-8');
  if(u.pathname==='/editorial-review.js') return send(res,200,readFileSync(path.join(root,'public','editorial-review.js')),'text/javascript; charset=utf-8');
  if(u.pathname==='/editorial-review.css') return send(res,200,readFileSync(path.join(root,'public','editorial-review.css')),'text/css; charset=utf-8');
  if(u.pathname==='/publisher-account.css') return send(res,200,readFileSync(path.join(root,'public','publisher-account.css')),'text/css; charset=utf-8');
  if(u.pathname==='/publisher-verify.js') return send(res,200,readFileSync(path.join(root,'public','publisher-verify.js')),'text/javascript; charset=utf-8');
  if(u.pathname==='/signup-demo.js') return send(res,200,readFileSync(path.join(root,'public','signup-demo.js')),'text/javascript; charset=utf-8');
  if(u.pathname==='/publisher/demo') {if(req.method!=='GET') return send(res,405,'Demo only. No message was sent.','text/plain; charset=utf-8'); return send(res,200,publisherSignupPage({sms:process.env.PUBLISHER_DEMO_SMS==='1',loginAvailable:!!publisherHandler}));}
  if(publisherHandler && await publisherHandler(req,res)) return;
  if(u.pathname==='/publisher/register' && req.method==='GET')return send(res,200,publisherSignupPage({sms:process.env.PUBLISHER_DEMO_SMS==='1'}));
  if(u.pathname==='/style.css') return send(res,200,readFileSync(path.join(root,'public','style.css')),'text/css; charset=utf-8');
  if(u.pathname==='/feed.js') return send(res,200,readFileSync(path.join(root,'public','feed.js')),'text/javascript; charset=utf-8');
  if(u.pathname==='/health') return send(res,200,'ok','text/plain; charset=utf-8');
  if(u.pathname==='/about')return send(res,200,shell(`<main class="info-page"><a class="back" href="/">‹ All stories</a><div class="about-intro"><div class="about-intro-copy"><p class="eyebrow">Sports. Culture. Conversation.</p><h1>About Brandon “Scoop B” Robinson</h1><p class="info-lead">A broadcaster, journalist and executive producer connecting sports, entertainment and culture.</p></div><img class="about-portrait" src="https://scoopb.com/wp-content/uploads/2023/11/image.png" width="245" height="362" alt="Brandon Scoop B Robinson holding a basketball"></div><div class="info-content"><p>Brandon “Scoop B” Robinson began his broadcasting career at age 12 on <em>Nets Slammin’ Planet</em>, a radio show covering the New Jersey Nets. Raised in northern New Jersey and New York City, he built his career around conversations with the people shaping sports and entertainment.</p><p>His work has appeared across television, radio and digital media, including CBS, NBC, ESPN, NBA TV and MSG Networks. He has also written for The Source and served as managing editor and columnist at RESPECT Magazine.</p><p>Through Scoop B Radio, Robinson has interviewed athletes, entertainers and business leaders. He has also taught journalism and media at the college level and holds degrees from Eastern University and Hofstra University.</p><p>Scoop B Wire brings that coverage together in a sports news feed and is being developed as a home for stories from contributing publishers.</p><a class="info-button" href="https://scoopb.com/#About_Brandon">More about Scoop B</a></div></main>`,'About Scoop B', 'https://scoopbwire.com/about'));
  if(u.pathname==='/contact')return send(res,200,shell(`<main class="info-page"><a class="back" href="/">‹ All stories</a><p class="eyebrow">Get in touch</p><h1>Contact Scoop B</h1><p class="info-lead">Have a question, story idea or partnership inquiry?</p><div class="info-content"><p>For media, publisher and general inquiries, use the contact form on Scoop B’s official website.</p><a class="info-button" href="https://scoopb.com/#section_contact">Open Scoop B contact form <span aria-hidden="true">↗</span></a><p class="contact-note">The form opens on ScoopB.com.</p></div></main>`,'Contact Scoop B', 'https://scoopbwire.com/contact'));
  if(u.pathname.startsWith('/article/publisher/')) {
   const match=u.pathname.match(/^\/article\/publisher\/(?:[a-z0-9-]+-)?(\d+)\/?$/i),id=match?Number(match[1]):NaN;
   if(!publisherPublic||!Number.isSafeInteger(id)||id<1)return send(res,404,shell('<main><h1>Article not found</h1></main>'));
   const duplicate=publisherPublic.findArchiveDuplicate(id);if(duplicate){res.writeHead(301,{Location:articlePath(duplicate)+u.search});return res.end()}
   const a=publisherPublic.find(id);if(!a)return send(res,404,shell('<main><h1>Article not found</h1></main>'));
   const canonicalPath=articlePath({...a,id:a.item_id,kind:'publisher'});if(u.pathname!==canonicalPath){res.writeHead(301,{Location:canonicalPath+u.search});return res.end()}
   const source=validURL(a.source_url),content=sanitizeEditorialHtml(a.body_html);
   return send(res,200,shell(`<main class="article"><a class="back" href="/">‹ All stories</a><p class="eyebrow">${escape(a.publisher)}</p><h1>${escape(a.title)}</h1><p class="muted">${escape(a.publisher)} · ${escape(cleanDate(a.published_utc||''))}</p><div class="article-content">${content}</div>${source?`<p><a class="source" href="${escape(source)}" rel="noopener noreferrer">View original at source</a></p>`:''}</main>`,a.title,`https://scoopbwire.com${canonicalPath}`));
  }
  if(u.pathname.startsWith('/article/')) {
   const match=u.pathname.match(/^\/article\/(?:[a-z0-9-]+-)?(\d+)\/?$/i), id=match?Number(match[1]):NaN;
   if(!Number.isSafeInteger(id)||id<1)return send(res,404,shell('<main><h1>Article not found</h1></main>'));
   const a=db.prepare('SELECT a.*,p.name AS publisher FROM articles a JOIN publishers p ON p.id=a.publisher_id WHERE a.id=?').get(id);
   if(!a)return send(res,404,shell('<main><h1>Article not found</h1></main>'));
   const canonicalPath=articlePath(a);
   if(u.pathname!==canonicalPath){res.writeHead(301,{Location:canonicalPath+u.search});return res.end()}
   const image=imageOf(a.image_urls), source=validURL(a.source_url);
   const content=escape(a.content_text||'').split(/\n+/).map(x=>`<p>${x}</p>`).join('');
   return send(res,200,shell(`<main class="article"><a class="back" href="/">‹ All stories</a><p class="eyebrow">${escape(a.publisher)}</p><h1>${escape(a.title)}</h1><p class="muted">${escape(a.publisher)} · ${escape(cleanDate(a.published_utc||''))}</p>${image?`<img class="article-image" src="${escape(image)}" alt="" referrerpolicy="no-referrer">`:''}<div class="article-content">${content}</div>${source?`<p><a class="source" href="${escape(source)}" rel="noopener noreferrer">View original on ScoopB.com</a></p>`:''}</main>`,a.title,`https://scoopbwire.com${canonicalPath}`));
  }
  if(u.pathname!=='/')return send(res,404,shell('<main><h1>Page not found</h1></main>'));
  const metadata=publisherPublic?publisherPublic.metadata():{sports,teams};
  const visibleSports=metadata.sports,visibleTeams=metadata.teams,sportsMap=new Set(visibleSports.map(x=>x.sport));
  const rawSport=u.searchParams.get('sport')||'', sport=sportsMap.has(rawSport)?rawSport:'';
  const teamInput=u.searchParams.get('team')||'', teamRow=visibleTeams.find(x=>x.team===teamInput&&(!sport||x.sport===sport)), team=teamRow?.team||'';
  const archive=u.searchParams.get('view')==='archive', view=archive?'archive':'';
  const q=(u.searchParams.get('q')||'').trim().slice(0,100), rawPage=Number(u.searchParams.get('page')||1),page=Number.isSafeInteger(rawPage)&&rawPage>0?Math.min(rawPage,100000):1;
  let where=['1=1'],params=[];
  if(sport){where.push('EXISTS (SELECT 1 FROM article_sports s WHERE s.article_id=a.id AND s.sport=?)');params.push(sport)}
  if(team){where.push('EXISTS (SELECT 1 FROM article_teams t WHERE t.article_id=a.id AND t.team=?)');params.push(team)}
  if(q){where.push("(a.title LIKE ? ESCAPE '\\' OR a.excerpt LIKE ? ESCAPE '\\')");let term='%'+q.replace(/[\\%_]/g,'\\$&')+'%';params.push(term,term)}
  const condition=where.join(' AND ');let total,rows;
  if(publisherPublic){const limit=archive?20:Math.max(0,Math.min(20,30-(page-1)*20));const result=publisherPublic.query({sport,team,q,limit,offset:(page-1)*20});total=result.total;rows=result.rows;}
  else{total=db.prepare(`SELECT COUNT(*) AS n FROM articles a WHERE ${condition}`).get(...params).n;rows=db.prepare(`SELECT a.id,a.title,a.excerpt,a.published_utc,a.image_urls,p.name AS publisher FROM articles a JOIN publishers p ON p.id=a.publisher_id WHERE ${condition} ORDER BY a.published_utc DESC,a.id DESC LIMIT ? OFFSET ?`).all(...params,Math.max(0,Math.min(20,(archive?total:Math.min(total,30))-(page-1)*20)),(page-1)*20);}
  const visibleTotal=archive?total:Math.min(total,30);
  const nav=`<nav><div class="nav-inner"><a class="${!sport?'active':''}" href="/">All stories</a>${visibleSports.map(s=>`<a class="${sport===s.sport?'active':''}" href="${escape(link({sport:s.sport}))}">${escape(s.sport)}</a>`).join('')}</div></nav>`;
  const teamOptions=visibleTeams.map(t=>`<option data-sport="${escape(t.sport)}" value="${escape(t.team)}" ${team===t.team?'selected':''}>${escape(t.team)} (${t.count})</option>`).join('');
  const lead=page===1?rows[0]:null;
  const cards=(lead?rows.slice(1):rows).map(a=>{let img=imageOf(a.image_urls);return `<article class="story" data-article-id="${articleIdentity(a)}">${img?`<a href="${articlePath(a)}" class="thumb"><img loading="lazy" src="${escape(img)}" alt="" referrerpolicy="no-referrer"></a>`:'<div class="thumb placeholder">SB</div>'}<div><p class="eyebrow">${escape(a.publisher)}</p><h2><a href="${articlePath(a)}">${escape(a.title)}</a></h2><p class="excerpt">${escape(a.excerpt||'')}</p><p class="muted">${escape(cleanDate(a.published_utc||''))}</p></div></article>`}).join('');
  const hero=lead?`<section class="hero" aria-label="Latest story" data-article-id="${articleIdentity(lead)}">${imageOf(lead.image_urls)?`<img class="hero-image" src="${escape(imageOf(lead.image_urls))}" alt="" referrerpolicy="no-referrer">`:''}<div class="hero-copy"><p class="hero-kicker">Latest story · ${escape(lead.publisher)}</p><h2><a href="${articlePath(lead)}">${escape(lead.title)}</a></h2><p class="hero-excerpt">${escape(lead.excerpt||'')}</p><p class="hero-date">${escape(cleanDate(lead.published_utc||''))}</p></div></section>`:'';
  const prev=page>1?`<a href="${escape(link({sport,team,q,view,page:page-1}))}">Previous</a>`:'', next=page*20<visibleTotal?`<a class="next-page" href="${escape(link({sport,team,q,view,page:page+1}))}">${archive?'Next':'Load more stories'}</a>`:'';
  const archiveLink=!archive && total>30?`<a class="archive-link" href="${escape(link({sport,team,q,view:'archive'}))}">Browse all ${total.toLocaleString()} matching stories</a>`:'';
  const filters=`<details class="filter-panel"><summary>Filter stories${sport||team||q?' <span class="filter-active">Filters applied</span>':''}</summary><form class="filters" method="get">${archive?'<input type="hidden" name="view" value="archive">':''}<label>Sport<select name="sport"><option value="">All sports</option>${visibleSports.map(s=>`<option ${sport===s.sport?'selected':''} value="${escape(s.sport)}">${escape(s.sport)}</option>`).join('')}</select></label><label>Team<select name="team"><option value="">All teams</option>${teamOptions}</select></label><label>Search<input type="search" name="q" value="${escape(q)}" placeholder="Search headlines"></label><button type="submit">Apply filters</button></form></details>`;
  const header=team||sport||'Latest stories';
  const body=`${nav}<main><section class="intro"><div><p class="eyebrow">The stories behind the game</p><h1>${escape(header)}</h1><p class="muted">Sports news and conversations from Scoop B.</p></div></section>${hero}${!archive&&page===1?videoSection():''}<div class="results"><h2>${escape(header)}</h2><span>${total.toLocaleString()} stories</span></div>${filters}<p class="note">Sport and team tags are being reviewed. Some stories may not appear in every relevant feed.</p><div class="feed" data-scroll="${archive?'off':'on'}">${cards||(!lead?'<p class="empty">No stories found. Try a different filter.</p>':'')}</div><div class="pagination">${prev}<span class="page-number">Page ${page}</span>${next}${archiveLink}<span class="load-status" role="status" aria-live="polite"></span></div></main>`;
  return send(res,200,shell(body,header));
 } catch(err){console.error(err);return send(res,500,shell('<main><h1>Something went wrong</h1><p>Please try again.</p></main>'))}});
 server.once('close',()=>{try{publisherHandler?.close?.()}finally{db.close()}});
 return server;
}
if(process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
 let port=Number(process.env.PORT||3000),publisherHandler=null,publisherTimer=null,working=false,publisherDatabasePath=null;
 if(process.env.PUBLISHER_AUTH_ENABLED==='1' && process.env.PUBLISHER_PREVIEW==='1')throw Error('Publisher auth and local preview cannot both be enabled');
 if(process.env.PUBLISHER_STRIPE_TEST_ENABLED==='1' && process.env.PUBLISHER_AUTH_ENABLED!=='1')throw Error('Test billing requires publisher auth');
 if(process.env.EDITORIAL_REVIEW_ENABLED==='1' && process.env.PUBLISHER_AUTH_ENABLED!=='1')throw Error('Editorial review requires publisher auth');
 if(process.env.PUBLISHER_FEED_IMPORT_ENABLED==='1' && process.env.PUBLISHER_STRIPE_TEST_ENABLED!=='1')throw Error('Feed imports require test billing');
 if(process.env.PUBLISHER_AUTH_ENABLED==='1') {
  const databasePath=process.env.PUBLISHER_DB_PATH||path.join(root,'data','publishers.sqlite3');
  const baseUrl=process.env.PUBLISHER_BASE_URL;
  if(!baseUrl)throw Error('PUBLISHER_BASE_URL is required');
  const editorialEnabled=process.env.EDITORIAL_REVIEW_ENABLED==='1';
  const reviewers=String(process.env.EDITORIAL_ADMIN_EMAILS||'').split(',').map(x=>x.trim()).filter(Boolean);
  if(editorialEnabled&&!reviewers.length)throw Error('Editorial review requires EDITORIAL_ADMIN_EMAILS');
  publisherDatabasePath=editorialEnabled?databasePath:null;
  const stripeEnabled=process.env.PUBLISHER_STRIPE_TEST_ENABLED==='1',importEnabled=process.env.PUBLISHER_FEED_IMPORT_ENABLED==='1';
  const stripeSecret=process.env.STRIPE_TEST_SECRET_KEY,webhookSecret=process.env.STRIPE_TEST_WEBHOOK_SECRET;
  if(stripeEnabled && (!isTestStripeKey(stripeSecret)||!/^whsec_/.test(webhookSecret||'')))throw Error('Test billing requires STRIPE_TEST_SECRET_KEY and STRIPE_TEST_WEBHOOK_SECRET');
  const stripe=stripeEnabled?new Stripe(stripeSecret):null;
  publisherHandler=createPublisherAuthHandler({databasePath,baseUrl,sendEmail:createSesMailer({region:process.env.AWS_REGION||'us-west-2',from:process.env.PUBLISHER_EMAIL_FROM||'hello@scoopbwire.com'}),billing:stripeEnabled?{stripeSecret,webhookSecret,stripeClient:stripe}:null,feedImportsEnabled:importEnabled,editorialOptions:editorialEnabled?{archivePath:dbPath,reviewerEmails:reviewers,isSubscriptionActive:account=>verifyActivePublisherSubscription(stripe,account)}:null});
  if(importEnabled){
   const poll=async()=>{if(working)return;working=true;try{const reconciled=await reconcilePublisherSubscriptions(databasePath,{stripeClient:stripe});const imported=await importPublisherFeeds(databasePath,{isSubscriptionActive:account=>verifyActivePublisherSubscription(stripe,account)});console.info(`Publisher feed cycle: ${imported.imported} imported, ${reconciled.failed+imported.failed} checks or feeds failed`)}catch(err){console.error('Publisher feed cycle failed:',err.message)}finally{working=false}};
   void poll();publisherTimer=setInterval(poll,15*60*1000);publisherTimer.unref();
  }
 }
 if(process.env.PUBLISHER_PREVIEW==='1') {
  const stripeSecret=process.env.STRIPE_TEST_SECRET_KEY,webhookSecret=process.env.STRIPE_TEST_WEBHOOK_SECRET;
  if(!isTestStripeKey(stripeSecret)||!webhookSecret)throw Error('Publisher preview requires STRIPE_TEST_SECRET_KEY and STRIPE_TEST_WEBHOOK_SECRET');
  const databasePath=process.env.PUBLISHER_DB_PATH||path.join(root,'data','publishers.sqlite3');
  const baseUrl=`http://127.0.0.1:${port}`;
  publisherHandler=createLocalPublisherHandler({databasePath,stripeSecret,webhookSecret,baseUrl});
  const stripe=new Stripe(stripeSecret);
  const poll=async()=>{if(working)return;working=true;try{await importPublisherFeeds(databasePath,{isSubscriptionActive:async account=>{if(!account.stripe_subscription_id)return false;const sub=await stripe.subscriptions.retrieve(account.stripe_subscription_id);return sub.livemode===false&&sub.status==='active'&&sub.customer===account.stripe_customer_id}})}catch(err){console.error('Publisher feed poll failed:',err.message)}finally{working=false}};
  void poll();publisherTimer=setInterval(poll,15*60*1000);publisherTimer.unref();
 }
 const server=createApp(dbPath,{publisherHandler,publisherDatabasePath});server.on('close',()=>{if(publisherTimer)clearInterval(publisherTimer)});const host=resolveBindAddress(process.env);server.listen(port,host,()=>console.log(`Scoop B Wire listening on ${host}:${port}`));
}
