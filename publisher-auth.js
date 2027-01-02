import { DatabaseSync } from 'node:sqlite';
import { randomBytes, createHash } from 'node:crypto';
import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';
import { createPublisherService, isTestStripeKey } from './publisher-service.js';
import { publisherSignupPage } from './publisher-signup.js';
import { publisherAccountPage } from './publisher-account.js';
import {createEditorialStore} from './editorial-store.js';
import {editorialQueuePage,editorialStoryPage} from './editorial-pages.js';

const escape = value => String(value ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const hash = value => createHash('sha256').update(value).digest('hex');
const token = () => randomBytes(32).toString('hex');
const validEmail = email => email.length <= 254 && /^[a-z0-9.!#$%&'*+\/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,63}$/i.test(email);
const page=(title,body,script='')=>`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="same-origin"><title>${escape(title)} | Scoop B Wire</title><link rel="stylesheet" href="/style.css">${script?`<script src="${script}" defer></script>`:''}</head><body><header><div class="top"><a class="logo" href="/">SCOOP <b>B</b> <span>WIRE</span></a></div></header><main class="article"><h1>${escape(title)}</h1>${body}</main></body></html>`;
const send=(res,status,body)=>{res.writeHead(status,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'same-origin','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'self'; img-src 'self' https:; style-src 'self'; script-src 'self'; form-action 'self' https://checkout.stripe.com https://billing.stripe.com; frame-ancestors 'none'; base-uri 'none'"});res.end(body)};
const redirect=(res,url)=>{res.writeHead(303,{Location:url,'Cache-Control':'no-store','Referrer-Policy':'same-origin'});res.end()};
async function form(req){let size=0,parts=[];for await(const part of req){size+=part.length;if(size>32768)throw Error('Request too large');parts.push(part)}return new URLSearchParams(Buffer.concat(parts).toString('utf8'))}
const validOrigin=(req,base)=>req.headers.origin===base.origin;
const getSessionCookie=req=>(req.headers.cookie||'').match(/(?:^|;\s*)publisher_auth=([a-f0-9]{64})(?:;|$)/)?.[1]||'';

export function renderSignInEmail(url) {
 const safeUrl=escape(url);
 const text=`Your Scoop B Wire sign-in link\n\nUse this link to sign in or create your publisher account:\n\n${url}\n\nThis link expires in 15 minutes and can be used once. If you didn't request it, you can ignore this email.`;
 const html=`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Your Scoop B Wire sign-in link</title></head><body style="margin:0;padding:0;background:#f2f5f8;font-family:Arial,Helvetica,sans-serif;color:#172c43;"><div style="display:none;max-height:0;overflow:hidden;opacity:0;">Your secure Scoop B Wire sign-in link expires in 15 minutes.</div><table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#f2f5f8;"><tr><td align="center" style="padding:32px 16px;"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:580px;background:#ffffff;border:1px solid #dce6ed;border-radius:10px;"><tr><td style="background:#102c49;padding:24px 32px;border-radius:9px 9px 0 0;"><table role="presentation" cellspacing="0" cellpadding="0" border="0"><tr><td width="58" valign="middle"><img src="https://scoopbwire.com/assets/scoop-b-logo.png" alt="Scoop B" width="44" style="display:block;width:44px;height:auto;border:0;"></td><td valign="middle" style="color:#ffffff;font-size:21px;font-weight:bold;letter-spacing:-0.3px;">SCOOP <span style="color:#75c9f6;">B</span> WIRE</td></tr></table></td></tr><tr><td style="padding:36px 32px 32px;"><p style="margin:0 0 12px;color:#176da9;font-size:12px;font-weight:bold;letter-spacing:1.2px;text-transform:uppercase;">Publisher account</p><h1 style="margin:0 0 16px;color:#102c49;font-size:28px;line-height:1.2;">Sign in to Scoop B Wire</h1><p style="margin:0 0 24px;font-size:16px;line-height:1.6;color:#40586b;">Use the secure link below to sign in or create your publisher account.</p><table role="presentation" cellspacing="0" cellpadding="0" border="0"><tr><td style="background:#176da9;border-radius:5px;"><a href="${safeUrl}" style="display:inline-block;padding:14px 24px;color:#ffffff;font-size:15px;font-weight:bold;text-decoration:none;">Continue to Scoop B Wire</a></td></tr></table><p style="margin:24px 0 0;color:#40586b;font-size:14px;line-height:1.6;">This link expires in <strong>15 minutes</strong> and can be used once.</p><p style="margin:14px 0 0;color:#697d8e;font-size:13px;line-height:1.6;">If you didn't request this link, you can safely ignore this email.</p><p style="margin:24px 0 8px;color:#697d8e;font-size:12px;line-height:1.5;">If the button doesn’t work, copy and paste this link into your browser:</p><p style="margin:0;font-size:12px;line-height:1.5;overflow-wrap:anywhere;word-break:break-all;"><a href="${safeUrl}" style="color:#176da9;">${safeUrl}</a></p></td></tr></table><p style="margin:20px 0 0;color:#718396;font-size:12px;">Scoop B Wire · Sports. Culture. Conversation.</p></td></tr></table></body></html>`;
 return {text,html};
}

export function createSesMailer({region='us-west-2',from='hello@scoopbwire.com',client=new SESv2Client({region})}={}){
 return async ({email,url})=>{const {text,html}=renderSignInEmail(url);return client.send(new SendEmailCommand({FromEmailAddress:from,Destination:{ToAddresses:[email]},Content:{Simple:{Subject:{Data:'Your Scoop B Wire sign-in link',Charset:'UTF-8'},Body:{Text:{Data:text,Charset:'UTF-8'},Html:{Data:html,Charset:'UTF-8'}}}}}));};
}

export function createPublisherAuthHandler({databasePath,baseUrl,sendEmail,clock=()=>Date.now(),billing=null,feedImportsEnabled=false,editorialOptions=null}){
 const base=new URL(baseUrl);
 const local=base.protocol==='http:'&&['localhost','127.0.0.1'].includes(base.hostname);
 if((base.protocol!=='https:'&&!local)||base.username||base.password||base.pathname!=='/'||base.search||base.hash)throw Error('Publisher base URL must be an HTTPS origin or localhost');
 if(typeof sendEmail!=='function')throw Error('Email delivery is required');
 const secure=!local;
 const reviewers=new Set((editorialOptions?.reviewerEmails||[]).map(x=>String(x).trim().toLowerCase()).filter(Boolean));
 if(editorialOptions && (!editorialOptions.archivePath||!reviewers.size||[...reviewers].some(x=>!validEmail(x))))throw Error('Editorial review requires an archive and valid administrator email');
 if(billing && (!billing.stripeClient && !isTestStripeKey(billing.stripeSecret) || !/^whsec_/.test(billing.webhookSecret||'')))throw Error('Billing requires a Stripe test key and test webhook secret');
 if(feedImportsEnabled&&!billing)throw Error('Feed imports require test billing');
 const service=createPublisherService({databasePath,baseUrl:base.origin,accountOnly:!billing,stripeSecret:billing?.stripeSecret,webhookSecret:billing?.webhookSecret,stripeClient:billing?.stripeClient});
 const db=new DatabaseSync(databasePath);db.exec(`PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON;
 CREATE TABLE IF NOT EXISTS publisher_auth_users(id INTEGER PRIMARY KEY,email TEXT NOT NULL UNIQUE,created_at INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS publisher_auth_tokens(token_hash TEXT PRIMARY KEY,email TEXT NOT NULL,expires_at INTEGER NOT NULL,used_at INTEGER);
 CREATE TABLE IF NOT EXISTS publisher_auth_sessions(token_hash TEXT PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES publisher_auth_users(id),csrf TEXT NOT NULL,expires_at INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS publisher_auth_attempts(scope TEXT NOT NULL,created_at INTEGER NOT NULL);
 CREATE INDEX IF NOT EXISTS publisher_auth_attempts_scope_time ON publisher_auth_attempts(scope,created_at);
 CREATE TABLE IF NOT EXISTS publisher_feed_items(id INTEGER PRIMARY KEY,publisher_id INTEGER NOT NULL,source_url TEXT NOT NULL,title TEXT NOT NULL,excerpt TEXT NOT NULL DEFAULT '',content_html TEXT NOT NULL DEFAULT '',published_at TEXT,imported_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,status TEXT NOT NULL DEFAULT 'pending',UNIQUE(publisher_id,source_url));`);
 const editorial=editorialOptions?createEditorialStore({databasePath,archivePath:editorialOptions.archivePath}):null;
 const isReviewer=user=>!!editorial && reviewers.has(user.email.toLowerCase());
 const cookieAttrs=`Path=/publisher; HttpOnly; SameSite=Lax${secure?'; Secure':''}`;
 const subject=id=>`email:${id}`;
 function current(req){const raw=getSessionCookie(req);return raw?db.prepare('SELECT u.id,u.email,s.csrf FROM publisher_auth_sessions s JOIN publisher_auth_users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?').get(hash(raw),clock()):null}
 const hidden=user=>`<input type="hidden" name="csrf" value="${escape(user.csrf)}">`;
 function signup(){return publisherSignupPage().replace('<script src="/signup-demo.js" defer></script>','').replace('<span class="preview-badge">DEMO PREVIEW</span>','').replace('Join the wire.','Join or sign in.').replace('Let’s get your publication ready to join the conversation.','Enter your email to create a publisher account or sign in.').replace('id="signup-demo-form" action="/publisher/demo"','action="/publisher/request-link"').replace('Passwordless sign-in is coming soon.','We’ll email you a secure sign-in link.').replace('<p class="demo-note"><strong>Demo only.</strong> No verification message will be sent and no account will be created.</p>',billing?'<p class="demo-note">Your account is created after you confirm your email. Subscription checkout is in test mode; no real payment is collected.</p>':'<p class="demo-note">Your account is created after you confirm your email. Subscriptions are coming soon.</p>');}
 function takeAttempt(email,now){
  const key='email:'+hash(email), global='global';db.exec('BEGIN IMMEDIATE');
  try{db.prepare('DELETE FROM publisher_auth_attempts WHERE created_at<?').run(now-900000);const count=db.prepare('SELECT count(*) AS n FROM publisher_auth_attempts WHERE scope=? AND created_at>?');let allowed=count.get(key,now-900000).n<3&&count.get(global,now-900000).n<60;if(allowed){const insert=db.prepare('INSERT INTO publisher_auth_attempts(scope,created_at) VALUES(?,?)');insert.run(key,now);insert.run(global,now)}db.exec('COMMIT');return allowed}catch(e){db.exec('ROLLBACK');throw e}
 }
 async function handle(req,res){const u=new URL(req.url,base);if(!u.pathname.startsWith('/publisher'))return false;
  if(req.method==='GET' && base.hostname==='scoopbwire.com' && req.headers.host==='www.scoopbwire.com'){res.writeHead(308,{Location:new URL(u.pathname+u.search,base).href,'Cache-Control':'no-store'});res.end();return true}
  try{
   if(u.pathname==='/publisher/webhook'){
    if(!billing || req.method!=='POST'){send(res,404,page('Not found','<p>Page not found.</p>'));return true}
    let size=0,parts=[];for await(const chunk of req){size+=chunk.length;if(size>1048576){res.writeHead(413,{'Cache-Control':'no-store'});res.end();return true}parts.push(chunk)}
    try{await service.handleWebhook(Buffer.concat(parts),req.headers['stripe-signature']);res.writeHead(200,{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store'});res.end('ok')}
    catch(err){const bad=err.type==='StripeSignatureVerificationError'||err.name==='StripeSignatureVerificationError'||err.code==='STRIPE_LIVE_EVENT';console.error(bad?'Stripe webhook rejected':'Stripe webhook processing failed');res.writeHead(bad?400:500,{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store'});res.end(bad?'Invalid webhook':'Webhook processing failed')}
    return true;
   }
   if(req.method==='GET'&&['/publisher/register','/publisher/login'].includes(u.pathname)){if(current(req))redirect(res,'/publisher');else send(res,200,signup());return true}
   if(req.method==='POST'&&u.pathname==='/publisher/request-link'){
    if(!validOrigin(req,base)){send(res,403,page('Request rejected','<p>Please try again from Scoop B Wire.</p>'));return true}
    const f=await form(req),email=String(f.get('email')||'').trim().toLowerCase(),now=clock();if(!validEmail(email)){send(res,400,page('Check your email','<p>Enter a valid email address.</p><p><a href="/publisher/login">Try again</a></p>'));return true}
    if(takeAttempt(email,now)){const secret=token();db.prepare('DELETE FROM publisher_auth_tokens WHERE expires_at<? OR used_at IS NOT NULL').run(now-86400000);db.prepare('INSERT INTO publisher_auth_tokens(token_hash,email,expires_at) VALUES(?,?,?)').run(hash(secret),email,now+900000);try{await sendEmail({email,url:new URL(`/publisher/verify#token=${secret}`,base).href})}catch(e){db.prepare('DELETE FROM publisher_auth_tokens WHERE token_hash=?').run(hash(secret));console.error('Publisher sign-in email could not be sent');send(res,503,page('Email unavailable','<p>We could not send a sign-in email. Please try again later.</p>'));return true}}
    send(res,200,page('Check your email','<p>If your address can receive mail, a sign-in link is on its way. It expires in 15 minutes.</p><p><a href="/publisher/login">Return to sign in</a></p>'));return true;
   }
   if(req.method==='GET'&&u.pathname==='/publisher/verify'){send(res,200,page('Confirm sign in','<p>Select the button to finish signing in. This link expires after 15 minutes and can be used once.</p><form method="post" action="/publisher/verify"><input type="hidden" name="token" id="verify-token"><button type="submit">Confirm sign in</button></form><noscript>JavaScript is required to use the email link.</noscript>','/publisher-verify.js'));return true}
   if(req.method==='POST'&&u.pathname==='/publisher/verify'){
    if(!validOrigin(req,base)){send(res,403,page('Request rejected','<p>Please open the link from your email again.</p>'));return true}
    const f=await form(req),secret=String(f.get('token')||''),now=clock();if(!/^[a-f0-9]{64}$/.test(secret)){send(res,400,page('Link unavailable','<p>This link is invalid or has expired. <a href="/publisher/login">Request another link</a>.</p>'));return true}
    let user;db.exec('BEGIN IMMEDIATE');try{const row=db.prepare('UPDATE publisher_auth_tokens SET used_at=? WHERE token_hash=? AND used_at IS NULL AND expires_at>? RETURNING email').get(now,hash(secret),now);if(row){db.prepare('INSERT INTO publisher_auth_users(email,created_at) VALUES(?,?) ON CONFLICT(email) DO NOTHING').run(row.email,now);user=db.prepare('SELECT id,email FROM publisher_auth_users WHERE email=?').get(row.email)}db.exec('COMMIT')}catch(e){db.exec('ROLLBACK');throw e}
    if(!user){send(res,400,page('Link unavailable','<p>This link is invalid or has expired. <a href="/publisher/login">Request another link</a>.</p>'));return true}
    service.createAccount(subject(user.id));const sid=token(),csrf=token();db.prepare('DELETE FROM publisher_auth_sessions WHERE expires_at<?').run(now);db.prepare('INSERT INTO publisher_auth_sessions VALUES(?,?,?,?)').run(hash(sid),user.id,csrf,now+7*86400000);res.setHeader('Set-Cookie',`publisher_auth=${sid}; ${cookieAttrs}; Max-Age=604800`);redirect(res,'/publisher');return true;
   }
   const user=current(req);if(!user){redirect(res,'/publisher/login');return true}
   if(u.pathname==='/publisher/review' || u.pathname.startsWith('/publisher/review/')){
    if(!isReviewer(user)){send(res,403,page('Access denied','<p>Editorial review is restricted to site administrators.</p>'));return true}
    const match=u.pathname.match(/^\/publisher\/review\/(\d+)$/);const id=match?Number(match[1]):null;
    if(req.method==='GET' && u.pathname==='/publisher/review'){
     const status=['pending','published','rejected','unpublished'].includes(u.searchParams.get('status'))?u.searchParams.get('status'):'pending';
     const requested=Number(u.searchParams.get('page')||1),pageNumber=Number.isSafeInteger(requested)&&requested>0&&requested<=100000?requested:1;
     send(res,200,editorialQueuePage({status,...editorial.list(status,pageNumber)}));return true;
    }
    if(req.method==='GET'&&id){const item=editorial.getItem(id);if(!item){send(res,404,page('Not found','<p>Story not found.</p>'));return true}let duplicate=editorial.getDuplicate(item.source_url);if(duplicate?.kind==='publisher'&&duplicate.id===id)duplicate=null;send(res,200,editorialStoryPage({item,csrf:user.csrf,duplicate,teamsBySport:editorial.teamsBySport,publication:editorial.getPublication(id)}));return true}
    if(req.method==='POST'&&id){
     if(!validOrigin(req,base)){send(res,403,page('Request rejected','<p>Please try again.</p>'));return true}
     const fields=await form(req);if(fields.get('csrf')!==user.csrf){send(res,403,page('Request rejected','<p>Please refresh the page and try again.</p>'));return true}
     try{if(fields.get('action')==='publish'){const item=editorial.getItem(id);if(!item)throw Error('Story not found');let active=false;try{active=!!editorialOptions.isSubscriptionActive && await editorialOptions.isSubscriptionActive({id:item.publisher_id,stripe_customer_id:item.stripe_customer_id,stripe_subscription_id:item.stripe_subscription_id})}catch{throw Error('Unable to verify publisher subscription; try again later')}if(!active)throw Error('Publisher subscription must be active before publishing')}editorial.decide({id,action:fields.get('action'),actor:user.email,title:fields.get('title'),sport:fields.get('sport'),teams:fields.getAll('team'),note:fields.get('note')});redirect(res,'/publisher/review');return true}
     catch(err){const allowed=['This source is already published','Story status has changed; refresh and try again','Choose a supported sport','Choose a sport before selecting teams','Choose teams for the selected sport','Title must be 1–500 characters','Publisher must have a publication name before publishing','Publisher subscription must be active before publishing','Unable to verify publisher subscription; try again later','Invalid review decision','Story not found'];const message=allowed.includes(err.message)?err.message:'Unable to save the review decision';send(res,400,page('Unable to save review',`<p>${escape(message)}</p><p><a href="/publisher/review/${id}">Return to story</a></p>`));return true}
    }
    send(res,404,page('Not found','<p>Page not found.</p>'));return true;
   }
   const account=service.getAccount(subject(user.id));if(!account)throw Error('Publisher account unavailable');
   if(req.method==='POST'){
    if(!validOrigin(req,base)){send(res,403,page('Request rejected','<p>Please try again.</p>'));return true}const f=await form(req);if(f.get('csrf')!==user.csrf){send(res,403,page('Request rejected','<p>Please refresh the page and try again.</p>'));return true}
    if(u.pathname==='/publisher/checkout' && billing){const checkout=await service.createCheckout(subject(user.id),{email:user.email});let dest;try{dest=new URL(checkout.url)}catch{}if(dest?.protocol!=='https:' || dest.hostname!=='checkout.stripe.com' || dest.username || dest.password)throw Error('Invalid checkout URL');redirect(res,dest.href);return true}
    if(u.pathname==='/publisher/portal' && billing){const portal=await service.createBillingPortal(subject(user.id));let dest;try{dest=new URL(portal.url)}catch{}if(dest?.protocol!=='https:' || dest.hostname!=='billing.stripe.com' || dest.username || dest.password)throw Error('Invalid billing URL');redirect(res,dest.href);return true}
    if(u.pathname==='/publisher/logout'){db.prepare('DELETE FROM publisher_auth_sessions WHERE token_hash=?').run(hash(getSessionCookie(req)));res.setHeader('Set-Cookie',`publisher_auth=; ${cookieAttrs}; Max-Age=0`);redirect(res,'/publisher/login');return true}
    if(u.pathname==='/publisher/profile'){const socials={};for(const k of ['website','instagram','facebook','x','youtube','tiktok','linkedin','threads','bluesky','twitch','snapchat'])socials[k]=f.get(k)||'';socials.other=String(f.get('otherSocials')||'').split(/\r?\n/).map(v=>v.trim()).filter(Boolean);service.updateProfile(subject(user.id),{displayName:f.get('displayName'),avatarUrl:f.get('avatarUrl'),socials,feeds:String(f.get('feeds')||'').split(/\r?\n/).map(v=>v.trim()).filter(Boolean)});redirect(res,'/publisher?saved=1');return true}
   }
   if(req.method==='GET'&&['/publisher/billing','/publisher/checkout-return'].includes(u.pathname)){redirect(res,u.pathname.endsWith('checkout-return')?'/publisher?billing=return':'/publisher?billing=canceled');return true}
   if(req.method==='GET'&&u.pathname==='/publisher'){
    const queued=feedImportsEnabled?db.prepare('SELECT title,source_url,status FROM publisher_feed_items WHERE publisher_id=? ORDER BY imported_at DESC,id DESC LIMIT 30').all(account.id):[];
    send(res,200,publisherAccountPage({user,account,saved:u.searchParams.get('saved')==='1',billingEnabled:!!billing,feedImportsEnabled,queued,billingReturn:u.searchParams.get('billing')||'',reviewEnabled:isReviewer(user)}));return true;
   }
   send(res,404,page('Not found','<p>Page not found.</p>'));return true;
  }catch(e){console.error('Publisher request failed:',e.message);send(res,400,page('Unable to continue','<p>Please check your information and try again.</p><p><a href="/publisher">Return to publisher account</a></p>'));return true}
 }
 handle.close=()=>{try{editorial?.close()}finally{try{service.close()}finally{db.close()}}};return handle;
}
