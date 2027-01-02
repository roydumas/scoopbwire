import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {createPublisherAuthHandler,createSesMailer,renderSignInEmail} from '../publisher-auth.js';
import {publisherAccountPage} from '../publisher-account.js';

test('email links create and restore publisher accounts once, with secure request checks',async t=>{
 const dir=mkdtempSync(path.join(tmpdir(),'scoop-auth-')),dbPath=path.join(dir,'publishers.db');let handler,now=1000000,emails=[];
 const server=createServer((req,res)=>handler(req,res));await new Promise(r=>server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${server.address().port}`;
 handler=createPublisherAuthHandler({databasePath:dbPath,baseUrl:base,clock:()=>now,sendEmail:async m=>emails.push(m)});
 t.after(async()=>{await new Promise(r=>server.close(r));handler.close();rmSync(dir,{recursive:true,force:true})});
 const post=(url,data,options={})=>fetch(base+url,{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded',origin:base,...options.headers},body:new URLSearchParams(data),redirect:'manual'});
 const get=url=>fetch(base+url,{redirect:'manual'});
 let r=await get('/publisher/register');assert.equal(r.headers.get('referrer-policy'),'same-origin');let html=await r.text();assert.match(html,/action="\/publisher\/request-link"/);assert.doesNotMatch(html,/id="signup-demo-form"/);assert.doesNotMatch(html,/No verification message will be sent/);
 r=await post('/publisher/request-link',{email:'Author@Example.com'},{headers:{origin:'https://evil.example'}});assert.equal(r.status,403);r=await post('/publisher/request-link',{email:'Author@Example.com'},{headers:{origin:'null'}});assert.equal(r.status,403);assert.equal(emails.length,0);
 r=await post('/publisher/request-link',{email:'Author@Example.com'});assert.equal(r.status,200);assert.equal(emails[0].email,'author@example.com');const url=new URL(emails[0].url);assert.equal(url.origin,base);assert.equal(url.pathname,'/publisher/verify');assert.match(url.hash,/^#token=[a-f0-9]{64}$/);const secret=new URLSearchParams(url.hash.slice(1)).get('token');
 const db=new DatabaseSync(dbPath,{readOnly:true});assert.equal(db.prepare('SELECT count(*) n FROM publisher_auth_users').get().n,0);assert.notEqual(db.prepare('SELECT token_hash FROM publisher_auth_tokens').get().token_hash,secret);db.close();
 r=await get('/publisher/verify');assert.equal(r.status,200);assert.equal(r.headers.get('referrer-policy'),'same-origin');assert.match(await r.text(),/<meta name="referrer" content="same-origin">/);assert.equal((await get('/publisher/verify')).status,200);
 r=await post('/publisher/verify',{token:secret},{headers:{origin:'https://evil.example'}});assert.equal(r.status,403);
 r=await post('/publisher/verify',{token:secret});assert.equal(r.status,303);assert.equal(r.headers.get('location'),'/publisher');const cookie=r.headers.get('set-cookie');assert.match(cookie,/HttpOnly/);assert.match(cookie,/SameSite=Lax/);assert.match(cookie,/Path=\/publisher/);
 // The homepage's Publishers link opens registration; an existing session should reach the account.
 for(const route of ['/publisher/register','/publisher/login']){const returning=await fetch(base+route,{headers:{cookie},redirect:'manual'});assert.equal(returning.status,303);assert.equal(returning.headers.get('location'),'/publisher');assert.equal(returning.headers.get('cache-control'),'no-store')}
 r=await post('/publisher/verify',{token:secret});assert.equal(r.status,400);
 r=await fetch(base+'/publisher',{headers:{cookie}});assert.equal(r.headers.get('referrer-policy'),'same-origin');html=await r.text();assert.match(html,/author@example.com/);const csrf=html.match(/name="csrf" value="([a-f0-9]+)"/)[1];
 r=await post('/publisher/profile',{csrf,displayName:'My Publication',feeds:'https://example.com/feed',instagram:'https://instagram.com/example'},{headers:{cookie}});assert.equal(r.status,303);assert.equal(r.headers.get('location'),'/publisher?saved=1');r=await fetch(base+'/publisher?saved=1',{headers:{cookie}});html=await r.text();assert.match(html,/Your profile has been saved/);assert.match(html,/value="My Publication"/);assert.match(html,/https:\/\/example\.com\/feed/);assert.match(html,/https:\/\/instagram\.com\/example/);assert.match(html,/\/publisher-account\.css/);
 r=await post('/publisher/profile',{csrf:'wrong',displayName:'Bad'},{headers:{cookie}});assert.equal(r.status,403);
 r=await post('/publisher/logout',{csrf},{headers:{cookie}});assert.equal(r.status,303);r=await fetch(base+'/publisher',{headers:{cookie},redirect:'manual'});assert.equal(r.status,303);const loggedOut=await fetch(base+'/publisher/register',{headers:{cookie},redirect:'manual'});assert.equal(loggedOut.status,200);
 await post('/publisher/request-link',{email:'author@example.com'});let next=new URLSearchParams(new URL(emails.at(-1).url).hash.slice(1)).get('token');r=await post('/publisher/verify',{token:next});assert.equal(r.status,303);
 await post('/publisher/request-link',{email:'expired@example.com'});next=new URLSearchParams(new URL(emails.at(-1).url).hash.slice(1)).get('token');now+=900001;r=await post('/publisher/verify',{token:next});assert.equal(r.status,400);
});

test('SES mailer sends the verified sender and token link',async()=>{let command;const mailer=createSesMailer({region:'us-west-2',from:'hello@scoopbwire.com',client:{send:async c=>{command=c}}});await mailer({email:'a@example.com',url:'https://scoopbwire.com/publisher/verify#token=abc'});assert.equal(command.input.FromEmailAddress,'hello@scoopbwire.com');assert.deepEqual(command.input.Destination.ToAddresses,['a@example.com']);assert.match(command.input.Content.Simple.Body.Text.Data,/#token=abc/);assert.match(command.input.Content.Simple.Body.Html.Data,/https:\/\/scoopbwire\.com\/assets\/scoop-b-logo\.png/);assert.match(command.input.Content.Simple.Body.Html.Data,/href="https:\/\/scoopbwire\.com\/publisher\/verify#token=abc"/);assert.match(command.input.Content.Simple.Body.Html.Data,/15 minutes/);assert.equal(command.input.Content.Simple.Body.Html.Charset,'UTF-8')});

test('public sessions use Secure cookies and request rate limits do not send extra mail',async t=>{
 const dir=mkdtempSync(path.join(tmpdir(),'scoop-auth-')),databasePath=path.join(dir,'db');let emails=[],handler;const base='https://scoopbwire.com';const server=createServer((req,res)=>handler(req,res));await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin=`http://127.0.0.1:${server.address().port}`;handler=createPublisherAuthHandler({databasePath,baseUrl:base,sendEmail:async m=>emails.push(m)});t.after(async()=>{await new Promise(r=>server.close(r));handler.close();rmSync(dir,{recursive:true,force:true})});
 const post=(url,data)=>fetch(origin+url,{method:'POST',headers:{origin:base,'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams(data),redirect:'manual'});
 for(let i=0;i<4;i++)assert.equal((await post('/publisher/request-link',{email:'test@example.com'})).status,200);assert.equal(emails.length,3);
 let tok=new URLSearchParams(new URL(emails[0].url).hash.slice(1)).get('token');const r=await post('/publisher/verify',{token:tok});assert.equal(r.status,303);assert.match(r.headers.get('set-cookie'),/; Secure/);
});

test('delivery failures do not leave a usable sign-in token',async t=>{
 const dir=mkdtempSync(path.join(tmpdir(),'scoop-auth-')),databasePath=path.join(dir,'db');let handler;
 const server=createServer((req,res)=>handler(req,res));await new Promise(r=>server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${server.address().port}`;
 handler=createPublisherAuthHandler({databasePath,baseUrl:base,sendEmail:async()=>{throw Error('provider unavailable')}});
 t.after(async()=>{await new Promise(r=>server.close(r));handler.close();rmSync(dir,{recursive:true,force:true})});
 const r=await fetch(base+'/publisher/request-link',{method:'POST',headers:{origin:base,'content-type':'application/x-www-form-urlencoded'},body:'email=author%40example.com'});assert.equal(r.status,503);
 const db=new DatabaseSync(databasePath,{readOnly:true});assert.equal(db.prepare('SELECT count(*) n FROM publisher_auth_tokens').get().n,0);db.close();
});

test('a link can be consumed only once under concurrent confirmation',async t=>{
 const dir=mkdtempSync(path.join(tmpdir(),'scoop-auth-')),databasePath=path.join(dir,'db');let mail,handler;const server=createServer((req,res)=>handler(req,res));await new Promise(r=>server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${server.address().port}`;handler=createPublisherAuthHandler({databasePath,baseUrl:base,sendEmail:async m=>{mail=m}});t.after(async()=>{await new Promise(r=>server.close(r));handler.close();rmSync(dir,{recursive:true,force:true})});
 const post=(route,data)=>fetch(base+route,{method:'POST',headers:{origin:base,'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams(data),redirect:'manual'});
 await post('/publisher/request-link',{email:'race@example.com'});const secret=new URLSearchParams(new URL(mail.url).hash.slice(1)).get('token');const responses=await Promise.all([post('/publisher/verify',{token:secret}),post('/publisher/verify',{token:secret})]);assert.deepEqual(responses.map(r=>r.status).sort(),[303,400]);
});

test('main server routes the live signup and verification script to passwordless auth',async t=>{
 const {createApp}=await import('../server.js');const dir=mkdtempSync(path.join(tmpdir(),'scoop-auth-app-')),articleDb=path.join(dir,'articles.db'),publisherDb=path.join(dir,'publishers.db');
 const db=new DatabaseSync(articleDb);db.exec('CREATE TABLE article_sports(article_id INTEGER,sport TEXT);CREATE TABLE article_teams(article_id INTEGER,sport TEXT,team TEXT);');db.close();
 const handler=createPublisherAuthHandler({databasePath:publisherDb,baseUrl:'http://127.0.0.1:3000',sendEmail:async()=>{}});const server=createApp(articleDb,{publisherHandler:handler});await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(async()=>{await new Promise(r=>server.close(r));rmSync(dir,{recursive:true,force:true})});
 const base=`http://127.0.0.1:${server.address().port}`;let r=await fetch(base+'/publisher/register');assert.equal(r.status,200);assert.match(await r.text(),/action="\/publisher\/request-link"/);r=await fetch(base+'/publisher-verify.js');assert.equal(r.status,200);assert.match(await r.text(),/history\.replaceState/);r=await fetch(base+'/publisher-account.css');assert.equal(r.status,200);assert.match(r.headers.get('content-type'),/text\/css/);r=await fetch(base+'/assets/scoop-b-logo.png');assert.equal(r.status,200);assert.match(r.headers.get('content-type'),/image\/png/);assert.ok((await r.arrayBuffer()).byteLength>100); 
});

test('email template escapes links in HTML while preserving plain-text fallback',()=>{const url='https://example.com/?a=1&b=<tag>#token=abc';const {html,text}=renderSignInEmail(url);assert.ok(text.includes(url));assert.ok(html.includes('a=1&amp;b=&lt;tag&gt;#token=abc'));assert.ok(!html.includes('b=<tag>'));});

test('publisher account escapes user-supplied profile and keeps all profile fields',()=>{const html=publisherAccountPage({user:{email:'editor@example.com',csrf:'csrf-token'},account:{display_name:'<script>bad</script>',avatar_url:'',socials_json:JSON.stringify({instagram:'https://example.com/?a=1&b=2',other:['https://example.com/other']}),feeds_json:JSON.stringify(['https://example.com/feed'])}});assert.doesNotMatch(html,/<script>/);assert.match(html,/&lt;script&gt;bad&lt;\/script&gt;/);assert.match(html,/a=1&amp;b=2/);for(const field of ['displayName','avatarUrl','website','instagram','facebook','x','youtube','tiktok','linkedin','threads','bluesky','twitch','snapchat','otherSocials','feeds'])assert.ok(html.includes(`name="${field}"`),field);assert.match(html,/Automatic imports are coming soon/);assert.match(html,/action="\/publisher\/logout"/)});

test('social fields use accessible Font Awesome icons without external scripts',()=>{
 const html=publisherAccountPage({user:{email:'editor@example.com',csrf:'csrf-token'},account:{display_name:'Example',avatar_url:'',socials_json:'{}',feeds_json:'[]'}});
 for(const name of ['website','instagram','facebook','x','youtube','tiktok','linkedin','threads','bluesky','twitch','snapchat']){
  const label=html.match(new RegExp(`<label for="social-${name}">([\\s\\S]*?)</label>`));
  assert.ok(label,`${name} label`);assert.match(label[1],/<svg class="social-icon"/);assert.match(label[1],/aria-hidden="true"/);assert.match(label[1],/<span>[^<]+<\/span>/);
 }
 assert.match(html,/Icons by/);assert.match(html,/creativecommons.org\/licenses\/by\/4.0/);assert.doesNotMatch(html,/<script/);
});
