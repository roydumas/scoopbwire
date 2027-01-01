// Local-only publisher preview. Not suitable for internet exposure or production.
import {DatabaseSync} from 'node:sqlite';
import {randomBytes,scryptSync,timingSafeEqual,createHash} from 'node:crypto';
import {createPublisherService} from './publisher-service.js';
import {publisherSignupPage} from './publisher-signup.js';
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const sha=x=>createHash('sha256').update(x).digest('hex');
const cookie=req=>{const match=(req.headers.cookie||'').match(/(?:^|;\s*)publisher_session=([a-f0-9]{64})(?:;|$)/);return match?.[1]||''};
const page=(title,html)=>`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} | Scoop B Wire</title><link rel="stylesheet" href="/style.css"></head><body><header><div class="top"><a class="logo" href="/">SCOOP <b>B</b> <span>WIRE</span></a></div></header><main class="article"><h1>${esc(title)}</h1>${html}</main></body></html>`;
const output=(res,status,html)=>{res.writeHead(status,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'self'; img-src 'self' https:; style-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self' https://checkout.stripe.com https://billing.stripe.com"});res.end(html)};
const redirect=(res,url)=>{res.writeHead(303,{Location:url,'Cache-Control':'no-store'});res.end()};
async function form(req){let chunks=[],n=0;for await(const c of req){n+=c.length;if(n>32768)throw Error('Form is too large');chunks.push(c)}return new URLSearchParams(Buffer.concat(chunks).toString('utf8'))}
export function createLocalPublisherHandler({databasePath,stripeSecret,webhookSecret,baseUrl,stripeClient}){
 const base=new URL(baseUrl);if(base.protocol!=='http:'||!['localhost','127.0.0.1','[::1]'].includes(base.hostname))throw Error('Publisher preview must use localhost HTTP');
 const db=new DatabaseSync(databasePath);db.exec(`CREATE TABLE IF NOT EXISTS publisher_feed_items(id INTEGER PRIMARY KEY,publisher_id INTEGER NOT NULL,source_url TEXT NOT NULL,title TEXT NOT NULL,excerpt TEXT NOT NULL DEFAULT '',published_at TEXT,imported_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,status TEXT NOT NULL DEFAULT 'pending',UNIQUE(publisher_id,source_url)); CREATE TABLE IF NOT EXISTS local_users(id INTEGER PRIMARY KEY,email TEXT NOT NULL UNIQUE,salt TEXT NOT NULL,password_hash TEXT NOT NULL); CREATE TABLE IF NOT EXISTS local_sessions(token_hash TEXT PRIMARY KEY,user_id INTEGER NOT NULL,csrf TEXT NOT NULL,expires INTEGER NOT NULL);`);
 const service=createPublisherService({databasePath,stripeSecret,webhookSecret,baseUrl,stripeClient});const attempts=new Map();
 function session(req){const token=cookie(req);return token?db.prepare('SELECT u.id,u.email,s.csrf FROM local_sessions s JOIN local_users u ON s.user_id=u.id WHERE s.token_hash=? AND s.expires>?').get(sha(token),Date.now()):null}
 const issue=(res,userId)=>{const token=randomBytes(32).toString('hex'),csrf=randomBytes(32).toString('hex');db.prepare('DELETE FROM local_sessions WHERE expires<?').run(Date.now());db.prepare('INSERT INTO local_sessions VALUES(?,?,?,?)').run(sha(token),userId,csrf,Date.now()+86400000);res.setHeader('Set-Cookie',`publisher_session=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=86400`)};
 const hidden=s=>`<input type="hidden" name="csrf" value="${esc(s.csrf)}">`;
 const signForm=path=>page(path.includes('register')?'Create publisher account':'Publisher sign in',`<p>Local preview only. Publisher subscription: $19.99 USD per month.</p><form method="post" action="${path}"><label>Email <input type="email" name="email" required maxlength="254"></label><br><label>Password <input type="password" name="password" minlength="12" maxlength="200" required></label><br><button type="submit">Continue</button></form><p><a href="/publisher/register">Create an account</a> · <a href="/publisher/login">Sign in</a></p>`);
 const handle = async function(req,res){
  const u=new URL(req.url,base);if(!u.pathname.startsWith('/publisher'))return false;
  if(!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress)){output(res,403,page('Unavailable','<p>Publisher preview is restricted to this computer.</p>'));return true}
  try {
   if(req.method==='GET'&&u.pathname==='/publisher/register'){output(res,200,publisherSignupPage({sms:process.env.PUBLISHER_DEMO_SMS==='1',loginAvailable:true}));return true}
   if(req.method==='GET'&&u.pathname==='/publisher/login'){output(res,200,signForm(u.pathname));return true}
   if(req.method==='POST'&&(u.pathname==='/publisher/register'||u.pathname==='/publisher/login')){
    if(req.headers.origin!==base.origin){output(res,403,page('Request rejected','<p>Invalid request origin.</p>'));return true}
    const ip=req.socket.remoteAddress;const now=Date.now(), prior=(attempts.get(ip)||[]).filter(t=>now-t<600000);if(prior.length>=15){output(res,429,page('Try later','<p>Too many attempts.</p>'));return true}prior.push(now);attempts.set(ip,prior);
    let f=await form(req),email=String(f.get('email')||'').trim().toLowerCase(),password=String(f.get('password')||'');if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254||password.length<12||password.length>200)throw Error('Enter a valid email and a password of at least 12 characters.');
    let user=db.prepare('SELECT * FROM local_users WHERE email=?').get(email);
    if(u.pathname==='/publisher/register'){
     if(user)throw Error('Unable to create this account.');let salt=randomBytes(16).toString('hex'),hash=scryptSync(password,salt,64).toString('hex');let x=db.prepare('INSERT INTO local_users(email,salt,password_hash) VALUES(?,?,?)').run(email,salt,hash);user={id:Number(x.lastInsertRowid)};service.createAccount(`local:${user.id}`);
    }else{if(!user)throw Error('Invalid email or password.');let hash=scryptSync(password,user.salt,64),saved=Buffer.from(user.password_hash,'hex');if(hash.length!==saved.length||!timingSafeEqual(hash,saved))throw Error('Invalid email or password.');}
    issue(res,user.id);redirect(res,'/publisher');return true;
   }
   if(req.method==='POST'&&u.pathname==='/publisher/webhook'){
    let chunks=[],n=0;for await(const c of req){n+=c.length;if(n>1048576)throw Error('Webhook too large');chunks.push(c)}await service.handleWebhook(Buffer.concat(chunks),req.headers['stripe-signature']);output(res,200,'ok');return true;
   }
   const current=session(req);if(!current){redirect(res,'/publisher/login');return true}const subject=`local:${current.id}`,account=service.getAccount(subject);if(!account)throw Error('Publisher not found');
   if(req.method==='POST'){
    if(req.headers.origin!==base.origin)throw Error('Invalid request origin');const f=await form(req);if(f.get('csrf')!==current.csrf)throw Error('Invalid request token');
    if(u.pathname==='/publisher/profile'){
     const socials={};for(const k of ['instagram','facebook','x','youtube','tiktok','linkedin','website','threads','bluesky','twitch','snapchat'])socials[k]=f.get(k)||'';
     socials.other=String(f.get('otherSocials')||'').split(/\r?\n/).map(v=>v.trim()).filter(Boolean);
     service.updateProfile(subject,{displayName:f.get('displayName'),avatarUrl:f.get('avatarUrl'),socials,feeds:String(f.get('feeds')||'').split(/\r?\n/).map(v=>v.trim()).filter(Boolean)});redirect(res,'/publisher');return true;
    }
    if(u.pathname==='/publisher/checkout'){const checkout=await service.createCheckout(subject);if(!checkout.url)throw Error('Unable to start checkout');redirect(res,checkout.url);return true}
    if(u.pathname==='/publisher/portal'){const portal=await service.createBillingPortal(subject);if(!portal.url)throw Error('Unable to open billing portal');redirect(res,portal.url);return true}
    if(u.pathname==='/publisher/logout'){db.prepare('DELETE FROM local_sessions WHERE token_hash=?').run(sha(cookie(req)));res.setHeader('Set-Cookie','publisher_session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0');redirect(res,'/publisher/login');return true}
   }
   if(req.method==='GET'&&['/publisher','/publisher/billing','/publisher/checkout-return'].includes(u.pathname)){
    const socials=JSON.parse(account.socials_json),feeds=JSON.parse(account.feeds_json);
    const queued=db.prepare('SELECT title,source_url,status FROM publisher_feed_items WHERE publisher_id=? ORDER BY imported_at DESC,id DESC LIMIT 30').all(account.id);
    const imported=queued.length?queued.map(x=>`<li><a href="${esc(x.source_url)}" rel="noopener noreferrer">${esc(x.title)}</a> — ${esc(x.status)}</li>`).join(''):'<li>No articles imported yet.</li>';
    const fields=['website','instagram','facebook','x','youtube','tiktok','linkedin','threads','bluesky','twitch','snapchat'].map(k=>`<label>${esc(k)} <input name="${esc(k)}" type="url" value="${esc(socials[k]||'')}"></label><br>`).join('');
    output(res,200,page('Publisher account',`<p>Local test preview · ${esc(current.email)}</p><p>Subscription: <strong>${esc(account.subscription_status)}</strong></p><p>Checkout returns here; access updates after Stripe sends a verified webhook.</p><form method="post" action="/publisher/checkout">${hidden(current)}<button>Subscribe for $19.99/month (test)</button></form>${account.stripe_customer_id?`<form method="post" action="/publisher/portal">${hidden(current)}<button>Manage subscription</button></form>`:''}<h2>Publication profile</h2>${account.avatar_url?`<img src="${esc(account.avatar_url)}" alt="Publisher profile" width="80" height="80" referrerpolicy="no-referrer">`:''}<form method="post" action="/publisher/profile">${hidden(current)}<label>Publication name <input name="displayName" value="${esc(account.display_name)}" required></label><br><label>Profile image HTTPS URL <input type="url" name="avatarUrl" value="${esc(account.avatar_url)}"></label><br>${fields}<label>Other social URLs (one per line)<br><textarea name="otherSocials" rows="3" cols="55">${esc((socials.other||[]).join('\n'))}</textarea></label><br><label>Article feed URLs (one per line)<br><textarea name="feeds" rows="5" cols="55">${esc(feeds.join('\n'))}</textarea></label><br><button>Save profile</button></form><h2>Imported articles awaiting review</h2><ul>${imported}</ul><form method="post" action="/publisher/logout">${hidden(current)}<button>Sign out</button></form>`));return true;
   }
   output(res,404,page('Not found','<p>Page not found.</p>'));return true;
  }catch(err){output(res,400,page('Unable to continue',`<p>${esc(err.message)}</p><p><a href="/publisher">Return to publisher account</a></p>`));return true}
 };
 let closed=false;
 handle.close=()=>{if(closed)return;closed=true;try{service.close()}finally{db.close()}};
 return handle;
}
