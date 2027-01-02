import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApp, resolveBindAddress } from '../server.js';
const dir=mkdtempSync(path.join(tmpdir(),'scoopb-'));const file=path.join(dir,'test.sqlite3');const db=new DatabaseSync(file);
db.exec(`CREATE TABLE publishers(id INTEGER PRIMARY KEY,name TEXT); CREATE TABLE articles(id INTEGER PRIMARY KEY,publisher_id INTEGER,title TEXT,excerpt TEXT,published_utc TEXT,image_urls TEXT,content_text TEXT,source_url TEXT); CREATE TABLE article_sports(article_id INTEGER,sport TEXT); CREATE TABLE article_teams(article_id INTEGER,sport TEXT,team TEXT); INSERT INTO publishers VALUES(1,'Scoop B');`);
const insert=db.prepare('INSERT INTO articles VALUES(?,?,?,?,?,?,?,?)');for(let i=1;i<=45;i++)insert.run(i,1,i===1?'Nets <test>':'Story '+i,'Excerpt','2026-12-28T12:00:00','[]','body <script>alert(1)</script>','https://scoopb.com/story/');db.exec("INSERT INTO article_sports VALUES(1,'NBA'); INSERT INTO article_teams VALUES(1,'NBA','Brooklyn Nets'); INSERT INTO article_sports VALUES(2,'NFL'); INSERT INTO article_teams VALUES(2,'NFL','Carolina Panthers');");db.close();
const server=createApp(file);await new Promise(r=>server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${server.address().port}`;after(async()=>{await new Promise((resolve,reject)=>server.close(err=>err?reject(err):resolve()));rmSync(dir,{recursive:true,force:true})});
test('feed pages and filters imported records',async()=>{let r=await fetch(base+'/?sport=NBA&team=Brooklyn+Nets');let text=await r.text();assert.equal(r.status,200);assert.match(text,/1 stories/);assert.match(text,/Nets &lt;test&gt;/);assert.doesNotMatch(text,/Story 25/);r=await fetch(base+'/?page=2');text=await r.text();assert.match(text,/Page 2/);assert.match(text,/Previous/)});
test('detail pages escape article text and reject unknown ids',async()=>{let r=await fetch(base+'/article/1');let text=await r.text();assert.match(text,/&lt;script&gt;/);assert.doesNotMatch(text,/<script>/);assert.equal((await fetch(base+'/article/999')).status,404)});
test('search input is parameterized and rendered safely',async()=>{let r=await fetch(base+'/?q=%3Ctest%3E');let text=await r.text();assert.match(text,/1 stories/);assert.doesNotMatch(text,/<test>/)});

test('latest matching story is the hero, without duplicating it in the feed',async()=>{
 let text=await (await fetch(base+'/')).text();
 assert.match(text,/<section class="hero"[^>]*data-article-id="45"/);
 assert.doesNotMatch(text,/<article class="story" data-article-id="45"/);
 assert.match(text,/href="\/\?page=2"/);
 text=await (await fetch(base+'/?sport=NBA&team=Brooklyn+Nets')).text();
 assert.match(text,/<section class="hero"[^>]*data-article-id="1"/);
 assert.match(text,/data-sport="NFL" value="Carolina Panthers"/);
 text=await (await fetch(base+'/?page=2')).text();
 assert.doesNotMatch(text,/<section class="hero"/);
 assert.match(text,/<article class="story" data-article-id="25"/);
});
test('social links and progressive feed script are available',async()=>{
 const text=await (await fetch(base+'/')).text();
 for(const url of ['https://www.instagram.com/scoopb','https://twitter.com/scoopb','https://www.facebook.com/ScoopB/','https://www.youtube.com/c/ScoopBTV','https://www.tiktok.com/@scoop_b','https://www.linkedin.com/in/scoopb']) assert.ok(text.includes(url));
 const js=await fetch(base+'/feed.js');assert.equal(js.status,200);assert.match(js.headers.get('content-type'),/javascript/);
});

test('latest feed stops at 30 including hero while archive keeps older stories',async()=>{
 let a=await (await fetch(base+'/')).text();let b=await (await fetch(base+'/?page=2')).text();
 assert.equal((a.match(/class="story"/g)||[]).length,19);assert.equal((b.match(/class="story"/g)||[]).length,10);
 assert.doesNotMatch(b,/class="next-page"/);assert.match(b,/view=archive/);
 let archive=await (await fetch(base+'/?view=archive&page=2')).text();assert.equal((archive.match(/class="story"/g)||[]).length,20);assert.match(archive,/view=archive&amp;page=3/);
});
test('home page embeds the Scoop B playlist with a restricted frame policy',async()=>{
 const r=await fetch(base+'/');const text=await r.text();assert.match(text,/youtube-nocookie.com\/embed\/OgR_cL66vyU/);assert.equal((text.match(/class="video-choice /g)||[]).length,4);assert.match(r.headers.get('content-security-policy'),/frame-src https:\/\/www.youtube-nocookie.com/);
});
test('closing the server releases its publisher handler',async()=>{let closes=0;const publisherHandler=Object.assign(async()=>false,{close(){closes++}});const app=createApp(file,{publisherHandler});await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));await new Promise((resolve,reject)=>app.close(err=>err?reject(err):resolve()));assert.equal(closes,1)});
test('publisher signup demo is available without Stripe configuration',async()=>{let r=await fetch(base+'/publisher/demo');let html=await r.text();assert.equal(r.status,200);assert.match(html,/DEMO PREVIEW/);assert.doesNotMatch(html,/type="password"/);assert.equal((await fetch(base+'/publisher/register')).status,200);assert.equal((await fetch(base+'/signup-demo.js')).status,200);assert.equal((await fetch(base+'/publisher/demo',{method:'POST'})).status,405)});

test('server binds locally by default and never exposes publisher preview',()=>{assert.equal(resolveBindAddress({}),'127.0.0.1');assert.equal(resolveBindAddress({SCOOP_BIND_ADDRESS:'0.0.0.0'}),'0.0.0.0');assert.equal(resolveBindAddress({PUBLISHER_PREVIEW:'1',SCOOP_BIND_ADDRESS:'0.0.0.0'}),'127.0.0.1')});

test('hero precedes collapsed filters and active filters are indicated',async()=>{let r=await fetch(base+'/?sport=NBA');let text=await r.text();assert.ok(text.indexOf('<section class="hero"')<text.indexOf('<div class="results"'));assert.ok(text.indexOf('<div class="results"')<text.indexOf('<details class="filter-panel"'));assert.ok(text.indexOf('<details class="filter-panel"')<text.indexOf('<div class="feed"'));assert.match(text,/<details class="filter-panel"><summary>Filter stories <span class="filter-active">Filters applied<\/span>/);assert.match(text,/<form class="filters" method="get">/);r=await fetch(base+'/');text=await r.text();assert.match(text,/<details class="filter-panel"><summary>Filter stories<\/summary>/)});

test('article URLs use slugs and redirect legacy or stale URLs to the canonical page',async()=>{
 const expected='/article/nets-test-1';
 let home=await (await fetch(base+'/?sport=NBA')).text();
 assert.ok(home.includes(`href="${expected}"`));
 let feed=await (await fetch(base+'/')).text();
 assert.ok(feed.includes('href="/article/story-45-45"'));
 for(const old of ['/article/1','/article/old-title-1','/article/nets-test-1/']) {
  const r=await fetch(base+old+'?ref=demo',{redirect:'manual'});
  assert.equal(r.status,301);assert.equal(r.headers.get('location'),expected+'?ref=demo');
 }
 const page=await fetch(base+expected,{headers:{host:'untrusted.example'}});
 assert.equal(page.status,200);
 assert.match(await page.text(),/<link rel="canonical" href="https:\/\/scoopbwire\.com\/article\/nets-test-1">/);
 assert.equal((await fetch(base+'/article/no-such-story-999',{redirect:'manual'})).status,404);
 assert.equal((await fetch(base+'/article/not-an-id',{redirect:'manual'})).status,404);
 assert.equal((await fetch(base+'/article/999999999999999999999',{redirect:'manual'})).status,404);
});

test('about and contact pages are linked and contact uses the original form',async()=>{
 const home=await (await fetch(base+'/')).text();
 assert.match(home,/href="\/about"/);assert.match(home,/href="\/contact"/);
 const about=await fetch(base+'/about');assert.equal(about.status,200);
 const aboutHtml=await about.text();assert.match(aboutHtml,/About Brandon “Scoop B” Robinson/);assert.match(aboutHtml,/https:\/\/scoopb\.com\/wp-content\/uploads\/2023\/11\/image\.png/);assert.match(aboutHtml,/alt="Brandon Scoop B Robinson holding a basketball"/);
 const contact=await fetch(base+'/contact');assert.equal(contact.status,200);
 const html=await contact.text();assert.match(html,/https:\/\/scoopb\.com\/#section_contact/);
 assert.doesNotMatch(html,/mailto:hello@scoopbwire\.com/);
});
