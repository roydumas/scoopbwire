import {lookup} from 'node:dns/promises';
import https from 'node:https';
import net from 'node:net';
import ipaddr from 'ipaddr.js';
import Parser from 'rss-parser';
import {DatabaseSync} from 'node:sqlite';

const limit=1024*1024;
export function publicAddress(address) {
 try {let ip=ipaddr.parse(address);if(ip.kind()==='ipv6'&&ip.isIPv4MappedAddress())ip=ip.toIPv4Address();return ip.range()==='unicast';} catch{return false;}
}
// Pin a validated DNS answer to the connection. Redirects are never followed.
export async function fetchFeed(url, {resolve=lookup,request=https.request}={}) {
 const target=new URL(url);
 if(target.protocol!=='https:' || target.username || target.password || (target.port && target.port!=='443') || net.isIP(target.hostname.replace(/^\[|\]$/g,''))) throw Error('Feed URL must use a public HTTPS hostname on port 443');
 let dnsTimer;const addresses=await Promise.race([resolve(target.hostname,{all:true,verbatim:true}),new Promise((_,reject)=>{dnsTimer=setTimeout(()=>reject(Error('Feed DNS lookup timed out')),10000)})]).finally(()=>clearTimeout(dnsTimer));
 if(!addresses.length||addresses.some(({address})=>!publicAddress(address)))throw Error('Feed hostname resolves to a non-public address');
 return new Promise((ok,fail)=>{
  const req=request(target,{method:'GET',headers:{'Accept':'application/rss+xml, application/atom+xml, application/xml, text/xml','User-Agent':'ScoopBWireFeedImporter/1.0'},lookup(_host,options,callback){const pinned=addresses[0];if(options?.all)callback(null,[{address:pinned.address,family:pinned.family}]);else callback(null,pinned.address,pinned.family)}},res=>{
   if(res.statusCode!==200){res.resume();fail(Error(`Feed returned HTTP ${res.statusCode}`));return;}
   let size=0,parts=[];res.on('data',chunk=>{size+=chunk.length;if(size>limit){req.destroy(Error('Feed is too large'));return;}parts.push(chunk)});res.on('end',()=>ok(Buffer.concat(parts).toString('utf8')));res.on('error',fail);
  });const deadline=setTimeout(()=>req.destroy(Error('Feed request timed out')),15000);req.on('close',()=>clearTimeout(deadline));req.setTimeout(10000,()=>req.destroy(Error('Feed request timed out')));req.on('error',fail);req.end();
 });
}
export async function reconcilePublisherSubscriptions(databasePath,{stripeClient,log=console}={}) {
 if(!stripeClient)throw Error('Stripe client required');
 const db=new DatabaseSync(databasePath);let updated=0,failed=0;
 try {
  const accounts=db.prepare("SELECT id,stripe_customer_id,stripe_subscription_id,checkout_session_id FROM publisher_accounts WHERE stripe_customer_id IS NOT NULL AND (stripe_subscription_id IS NOT NULL OR checkout_session_id IS NOT NULL) ORDER BY id").all();
  for(const account of accounts) try {
   let id=account.stripe_subscription_id;
   if(!id && account.checkout_session_id){const session=await stripeClient.checkout.sessions.retrieve(account.checkout_session_id);const customer=typeof session.customer==='string'?session.customer:session.customer?.id;if(session.livemode!==false||session.status!=='complete'||customer!==account.stripe_customer_id||session.client_reference_id!==String(account.id))continue;id=typeof session.subscription==='string'?session.subscription:session.subscription?.id;}
   if(!id)continue;
   const sub=await stripeClient.subscriptions.retrieve(id);const customer=typeof sub.customer==='string'?sub.customer:sub.customer?.id;
   if(sub.id!==id||sub.livemode!==false||customer!==account.stripe_customer_id||sub.metadata?.publisher_id!==String(account.id))continue;
   const status=sub.pause_collection?'paused':sub.status;
   const result=db.prepare(`UPDATE publisher_accounts SET stripe_subscription_id=?,subscription_status=?,checkout_session_id=NULL,checkout_attempt_key=NULL,updated_at=CURRENT_TIMESTAMP WHERE id=? AND stripe_customer_id=? AND stripe_subscription_id IS ? AND checkout_session_id IS ?`).run(id,status,account.id,account.stripe_customer_id,account.stripe_subscription_id,account.checkout_session_id);
   updated+=Number(result.changes);
  } catch(err){failed++;log.error(`Subscription reconciliation failed for publisher ${account.id}`);}
  return {updated,failed};
 } finally {db.close()}
}

export async function verifyActivePublisherSubscription(stripeClient,publisher) {
 if(!stripeClient || !publisher.stripe_subscription_id || !publisher.stripe_customer_id)return false;
 const sub=await stripeClient.subscriptions.retrieve(publisher.stripe_subscription_id);
 const customer=typeof sub.customer==='string'?sub.customer:sub.customer?.id;
 return sub.id===publisher.stripe_subscription_id && sub.livemode===false && sub.status==='active' && !sub.pause_collection && customer===publisher.stripe_customer_id && sub.metadata?.publisher_id===String(publisher.id);
}

export async function importPublisherFeeds(databasePath,{fetcher=fetchFeed,log=console,isSubscriptionActive=async()=>false}={}) {
 const db=new DatabaseSync(databasePath);db.exec(`CREATE TABLE IF NOT EXISTS publisher_feed_items(id INTEGER PRIMARY KEY,publisher_id INTEGER NOT NULL,source_url TEXT NOT NULL,title TEXT NOT NULL,excerpt TEXT NOT NULL DEFAULT '',content_html TEXT NOT NULL DEFAULT '',published_at TEXT,imported_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,status TEXT NOT NULL DEFAULT 'pending',UNIQUE(publisher_id,source_url));`);
 if(!db.prepare('PRAGMA table_info(publisher_feed_items)').all().some(c=>c.name==='content_html'))db.exec("ALTER TABLE publisher_feed_items ADD COLUMN content_html TEXT NOT NULL DEFAULT ''");
 const parser=new Parser();const publishers=db.prepare("SELECT id,feeds_json,stripe_customer_id,stripe_subscription_id FROM publisher_accounts WHERE subscription_status='active'").all();let imported=0,failed=0;
 try {
  for(const publisher of publishers) {
   try{if(!await isSubscriptionActive(publisher))continue}catch(err){failed++;log.error(`Subscription check failed for publisher ${publisher.id}`);continue;}
   let feeds;try{feeds=JSON.parse(publisher.feeds_json)}catch{failed++;continue;}
   if(!Array.isArray(feeds))continue;
   for(const url of feeds.slice(0,10)) try {
    const text=await fetcher(url);if(Buffer.byteLength(text)>limit)throw Error('Feed is too large');
    if(/<!DOCTYPE|<!ENTITY/i.test(text))throw Error('XML document type declarations are not supported');
    const feed=await parser.parseString(text);if(!await isSubscriptionActive(publisher))continue;const active=db.prepare("SELECT feeds_json FROM publisher_accounts WHERE id=? AND subscription_status='active' AND stripe_customer_id=? AND stripe_subscription_id=?").get(publisher.id,publisher.stripe_customer_id,publisher.stripe_subscription_id);if(!active)continue;let currentFeeds;try{currentFeeds=JSON.parse(active.feeds_json)}catch{continue}if(!Array.isArray(currentFeeds)||!currentFeeds.includes(url))continue;
    for(const item of (feed.items||[]).slice(0,100)) {
     let link;try{link=new URL(item.link);if(link.protocol!=='https:'||link.username||link.password)continue;}catch{continue;}
     const title=String(item.title||'').trim().slice(0,500);if(!title)continue;
     const excerpt=String(item.contentSnippet||'').slice(0,2000);const content=String(item['content:encoded']||item.content||'').slice(0,100000);const date=item.isoDate&&!Number.isNaN(Date.parse(item.isoDate))?new Date(item.isoDate).toISOString():null;
     const result=db.prepare('INSERT OR IGNORE INTO publisher_feed_items(publisher_id,source_url,title,excerpt,content_html,published_at) VALUES(?,?,?,?,?,?)').run(publisher.id,link.href,title,excerpt,content,date);imported+=Number(result.changes);
    }
   } catch(err){failed++;log.error(`Feed import failed for publisher ${publisher.id}: ${err.message}`);}
  }
  return {imported,failed};
 } finally {db.close();}
}
