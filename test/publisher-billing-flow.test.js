import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import Stripe from 'stripe';
import {createPublisherAuthHandler} from '../publisher-auth.js';
import {importPublisherFeeds,reconcilePublisherSubscriptions,verifyActivePublisherSubscription} from '../publisher-feed-worker.js';

test('verified test subscription unlocks bounded imports and cancellation stops them',async t=>{
 const dir=mkdtempSync(path.join(tmpdir(),'scoop-billing-')),databasePath=path.join(dir,'db');let handler,mail,checkoutRequest,customerRequest;
 let subscription={id:'sub_test',livemode:false,status:'active',customer:'cus_test',metadata:{publisher_id:'1'},pause_collection:null};
 const sdk=new Stripe('sk_test_example'),webhookSecret='whsec_example';
 const stripe={customers:{create:async request=>(customerRequest=request,{id:'cus_test'})},checkout:{sessions:{create:async request=>(checkoutRequest=request,{id:'cs_test',url:'https://checkout.stripe.com/c/pay/cs_test'}),retrieve:async()=>({id:'cs_test',livemode:false,status:'complete',customer:'cus_test',client_reference_id:'1',subscription:'sub_test'})}},billingPortal:{sessions:{create:async()=>({url:'https://billing.stripe.com/p/session/test'})}},webhooks:sdk.webhooks,subscriptions:{retrieve:async()=>({...subscription})}};
 const server=createServer((req,res)=>handler(req,res));await new Promise(r=>server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${server.address().port}`;
 handler=createPublisherAuthHandler({databasePath,baseUrl:base,sendEmail:async m=>{mail=m},billing:{stripeClient:stripe,webhookSecret},feedImportsEnabled:true});
 t.after(async()=>{await new Promise(r=>server.close(r));handler.close();rmSync(dir,{recursive:true,force:true})});
 const post=(route,data,extra={})=>fetch(base+route,{method:'POST',headers:{origin:base,'content-type':'application/x-www-form-urlencoded',...extra},body:new URLSearchParams(data),redirect:'manual'});
 await post('/publisher/request-link',{email:'author@example.com'});const token=new URLSearchParams(new URL(mail.url).hash.slice(1)).get('token');let r=await post('/publisher/verify',{token});const cookie=r.headers.get('set-cookie').split(';')[0];let html=await (await fetch(base+'/publisher',{headers:{cookie}})).text();const csrf=html.match(/name="csrf" value="([a-f0-9]+)"/)[1];assert.match(html,/PUBLISHER SUBSCRIPTION · TEST MODE/);assert.match(html,/\$19\.99/);
 r=await post('/publisher/profile',{csrf,displayName:'Example',feeds:'https://example.com/feed'},{cookie});assert.equal(r.status,303);
 r=await post('/publisher/checkout',{csrf},{cookie,origin:'https://evil.example'});assert.equal(r.status,403);
 r=await post('/publisher/checkout',{csrf},{cookie});assert.equal(r.status,303);assert.match(r.headers.get('location'),/^https:\/\/checkout\.stripe\.com\//);assert.equal(customerRequest.email,'author@example.com');assert.equal(checkoutRequest.mode,'subscription');assert.deepEqual(checkoutRequest.managed_payments,{enabled:false});assert.equal(checkoutRequest.line_items[0].price_data.unit_amount,1999);assert.equal(checkoutRequest.line_items[0].price_data.currency,'usd');assert.equal(checkoutRequest.line_items[0].price_data.recurring.interval,'month');
 const payload=JSON.stringify({id:'evt_test',livemode:false,type:'checkout.session.completed',data:{object:{subscription:'sub_test'}}});const signature=sdk.webhooks.generateTestHeaderString({payload,secret:webhookSecret});
 const webhook=(data,sig)=>fetch(base+'/publisher/webhook',{method:'POST',headers:{'content-type':'application/json','stripe-signature':sig},body:data,redirect:'manual'});
 r=await webhook(payload,'bad');assert.equal(r.status,400);const livePayload=JSON.stringify({id:'evt_live',livemode:true,type:'checkout.session.completed',data:{object:{subscription:'sub_test'}}});r=await webhook(livePayload,sdk.webhooks.generateTestHeaderString({payload:livePayload,secret:webhookSecret}));assert.equal(r.status,400);r=await webhook(payload,signature);assert.equal(r.status,200);r=await webhook(payload,signature);assert.equal(r.status,200);
 html=await (await fetch(base+'/publisher',{headers:{cookie}})).text();assert.match(html,/Subscription status: <strong>Active<\/strong>/);assert.match(html,/Manage test subscription/);
 const fetcher=async()=>'<rss version="2.0"><channel><title>Example</title><item><title>New &amp; noteworthy</title><link>https://example.com/story</link><description>Story text</description></item></channel></rss>';
 let result=await importPublisherFeeds(databasePath,{fetcher,isSubscriptionActive:a=>verifyActivePublisherSubscription(stripe,a)});assert.equal(result.imported,1);result=await importPublisherFeeds(databasePath,{fetcher,isSubscriptionActive:a=>verifyActivePublisherSubscription(stripe,a)});assert.equal(result.imported,0);
 html=await (await fetch(base+'/publisher',{headers:{cookie}})).text();assert.match(html,/New &amp; noteworthy/);assert.match(html,/held for review/);assert.match(html,/pending/);
 r=await post('/publisher/portal',{csrf},{cookie});assert.equal(r.status,303);assert.match(r.headers.get('location'),/^https:\/\/billing\.stripe\.com\//);
 subscription.status='canceled';r=await webhook(payload,signature);assert.equal(r.status,200);let db=new DatabaseSync(databasePath,{readOnly:true});assert.equal(db.prepare('SELECT subscription_status FROM publisher_accounts').get().subscription_status,'canceled');db.close();
 let calls=0;result=await importPublisherFeeds(databasePath,{fetcher:async()=>{calls++;return ''},isSubscriptionActive:a=>verifyActivePublisherSubscription(stripe,a)});assert.equal(calls,0);assert.equal(result.imported,0);
});

test('missed checkout webhook reconciles only matching test subscriptions',async()=>{
 const dir=mkdtempSync(path.join(tmpdir(),'scoop-reconcile-')),databasePath=path.join(dir,'db'),db=new DatabaseSync(databasePath);db.exec(`CREATE TABLE publisher_accounts(id INTEGER PRIMARY KEY,stripe_customer_id TEXT,stripe_subscription_id TEXT,checkout_session_id TEXT,checkout_attempt_key TEXT,subscription_status TEXT,updated_at TEXT);INSERT INTO publisher_accounts VALUES(1,'cus_1',NULL,'cs_1','attempt','inactive',NULL);INSERT INTO publisher_accounts VALUES(2,'cus_2',NULL,'cs_2','attempt','inactive',NULL);`);db.close();
 const stripeClient={checkout:{sessions:{retrieve:async id=>({livemode:false,status:'complete',customer:id==='cs_1'?'cus_1':'cus_2',client_reference_id:id==='cs_1'?'1':'2',subscription:id==='cs_1'?'sub_1':'sub_2'})}},subscriptions:{retrieve:async id=>({id,livemode:false,status:'active',customer:id==='sub_1'?'cus_1':'wrong_customer',metadata:{publisher_id:id==='sub_1'?'1':'2'}})}};
 try{let result=await reconcilePublisherSubscriptions(databasePath,{stripeClient});assert.equal(result.updated,1);const check=new DatabaseSync(databasePath,{readOnly:true});assert.equal(check.prepare('SELECT subscription_status FROM publisher_accounts WHERE id=1').get().subscription_status,'active');assert.equal(check.prepare('SELECT subscription_status FROM publisher_accounts WHERE id=2').get().subscription_status,'inactive');check.close()}finally{rmSync(dir,{recursive:true,force:true})}
});

test('import verifies subscription ownership and blocks paused, live, and changed subscriptions',async()=>{
 const account={id:42,stripe_customer_id:'cus_42',stripe_subscription_id:'sub_42'};let sub={id:'sub_42',livemode:false,status:'active',customer:'cus_42',metadata:{publisher_id:'42'}};const stripe={subscriptions:{retrieve:async()=>sub}};
 assert.equal(await verifyActivePublisherSubscription(stripe,account),true);
 for(const changed of [{livemode:true},{status:'past_due'},{pause_collection:{behavior:'void'}},{customer:'cus_other'},{metadata:{publisher_id:'43'}},{id:'sub_other'}]){sub={id:'sub_42',livemode:false,status:'active',customer:'cus_42',metadata:{publisher_id:'42'},...changed};assert.equal(await verifyActivePublisherSubscription(stripe,account),false)}
});

test('feed removed or subscription canceled during fetch is never imported',async()=>{
 const dir=mkdtempSync(path.join(tmpdir(),'scoop-feed-race-')),databasePath=path.join(dir,'db');let db=new DatabaseSync(databasePath);db.exec(`CREATE TABLE publisher_accounts(id INTEGER PRIMARY KEY,subscription_status TEXT,feeds_json TEXT,stripe_customer_id TEXT,stripe_subscription_id TEXT);INSERT INTO publisher_accounts VALUES(1,'active','["https://example.com/feed"]','cus_1','sub_1');`);db.close();
 const xml='<rss version="2.0"><channel><title>Example</title><item><title>Story</title><link>https://example.com/story</link></item></channel></rss>';
 try{let r=await importPublisherFeeds(databasePath,{fetcher:async()=>{const conn=new DatabaseSync(databasePath);conn.prepare("UPDATE publisher_accounts SET feeds_json='[]' WHERE id=1").run();conn.close();return xml},isSubscriptionActive:async()=>true});assert.equal(r.imported,0);
 db=new DatabaseSync(databasePath);db.prepare("UPDATE publisher_accounts SET feeds_json='[\"https://example.com/feed\"]',subscription_status='active' WHERE id=1").run();db.close();
 r=await importPublisherFeeds(databasePath,{fetcher:async()=>{const conn=new DatabaseSync(databasePath);conn.prepare("UPDATE publisher_accounts SET subscription_status='canceled' WHERE id=1").run();conn.close();return xml},isSubscriptionActive:async()=>true});assert.equal(r.imported,0)}finally{rmSync(dir,{recursive:true,force:true})}
});

test('checkout retries reuse the same Stripe idempotency key after a transient failure',async()=>{
 let keys=[],attempts=0;const client={customers:{create:async()=>({id:'cus_1'})},checkout:{sessions:{create:async(_request,opts)=>{keys.push(opts.idempotencyKey);if(attempts++===0)throw Error('connection interrupted');return{id:'cs_1',url:'https://checkout.stripe.com/test'}}}}};const {createPublisherService}=await import('../publisher-service.js');const service=createPublisherService({databasePath:':memory:',baseUrl:'http://localhost:3000',stripeClient:client,webhookSecret:'whsec_test'});try{service.createAccount('publisher');await assert.rejects(service.createCheckout('publisher'));await service.createCheckout('publisher');assert.equal(keys.length,2);assert.equal(keys[0],keys[1])}finally{service.close()}
});

test('checkout attempt idempotency survives a server restart',async()=>{
 const dir=mkdtempSync(path.join(tmpdir(),'scoop-checkout-retry-')),databasePath=path.join(dir,'db');let keys=[],fail=true;const client={customers:{create:async()=>({id:'cus_1'})},checkout:{sessions:{create:async(_req,opts)=>{keys.push(opts.idempotencyKey);if(fail)throw Error('network interruption');return{id:'cs_1',url:'https://checkout.stripe.com/test'}}}}};const {createPublisherService}=await import('../publisher-service.js');let service=createPublisherService({databasePath,baseUrl:'http://localhost:3000',stripeClient:client});
 try{service.createAccount('publisher');await assert.rejects(service.createCheckout('publisher'));service.close();fail=false;service=createPublisherService({databasePath,baseUrl:'http://localhost:3000',stripeClient:client});await service.createCheckout('publisher');assert.equal(keys[0],keys[1])}finally{service.close();rmSync(dir,{recursive:true,force:true})}
});

test('public test billing rejects live Stripe keys and requires a webhook secret',()=>{const sendEmail=async()=>{};assert.throws(()=>createPublisherAuthHandler({databasePath:':memory:',baseUrl:'https://scoopbwire.com',sendEmail,billing:{stripeSecret:'sk_live_example',webhookSecret:'whsec_example'}}));assert.throws(()=>createPublisherAuthHandler({databasePath:':memory:',baseUrl:'https://scoopbwire.com',sendEmail,billing:{stripeSecret:'sk_test_example',webhookSecret:''}}));assert.throws(()=>createPublisherAuthHandler({databasePath:':memory:',baseUrl:'https://scoopbwire.com',sendEmail,feedImportsEnabled:true}));});

test('legacy checkout attempt is replayed before changing parameters after managed payments validation',async()=>{
 const dir=mkdtempSync(path.join(tmpdir(),'scoop-legacy-')),databasePath=path.join(dir,'db');let calls=[];const client={checkout:{sessions:{create:async(params,opts)=>{calls.push({params,key:opts.idempotencyKey});if(opts.idempotencyKey==='legacy-attempt'){const err=new Error('Invalid line_items[0]: the product tax code is missing. Product tax code is required for Managed Payments');err.type='StripeInvalidRequestError';throw err}return{id:'cs_new',url:'https://checkout.stripe.com/test'}}}}};const {createPublisherService}=await import('../publisher-service.js');const service=createPublisherService({databasePath,baseUrl:'http://localhost:3000',stripeClient:client});
 try{service.createAccount('publisher');const db=new DatabaseSync(databasePath);db.prepare("UPDATE publisher_accounts SET stripe_customer_id='cus_1',checkout_attempt_key='legacy-attempt',checkout_attempt_mode=NULL WHERE subject='publisher'").run();db.close();const result=await service.createCheckout('publisher');assert.equal(result.id,'cs_new');assert.equal(calls.length,2);assert.equal(calls[0].key,'legacy-attempt');assert.equal(calls[0].params.managed_payments,undefined);assert.notEqual(calls[1].key,'legacy-attempt');assert.deepEqual(calls[1].params.managed_payments,{enabled:false})}finally{service.close();rmSync(dir,{recursive:true,force:true})}
});

test('legacy checkout recovery reuses a successful attempt and fails closed on ambiguous errors',async()=>{
 for(const scenario of ['success','network']){const dir=mkdtempSync(path.join(tmpdir(),'scoop-legacy-safe-')),databasePath=path.join(dir,'db');let calls=[];const client={checkout:{sessions:{create:async(params,opts)=>{calls.push(opts.idempotencyKey);if(scenario==='network')throw Error('network timeout');return{id:'cs_old',url:'https://checkout.stripe.com/test'}}}}};const {createPublisherService}=await import('../publisher-service.js');const service=createPublisherService({databasePath,baseUrl:'http://localhost:3000',stripeClient:client});try{service.createAccount('publisher');const db=new DatabaseSync(databasePath);db.prepare("UPDATE publisher_accounts SET stripe_customer_id='cus_1',checkout_attempt_key='legacy-attempt',checkout_attempt_mode=NULL WHERE subject='publisher'").run();db.close();if(scenario==='success')assert.equal((await service.createCheckout('publisher')).id,'cs_old');else await assert.rejects(service.createCheckout('publisher'));assert.deepEqual(calls,['legacy-attempt'])}finally{service.close();rmSync(dir,{recursive:true,force:true})}}
});
