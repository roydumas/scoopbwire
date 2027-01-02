import Stripe from 'stripe';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';

export const isTestStripeKey = key => typeof key === 'string' && /^(?:sk|rk)_test_/.test(key);

// This service is not an authentication boundary. Callers must authenticate the
// publisher, authorize ownership and protect state-changing requests against CSRF.
export function createPublisherService({databasePath, stripeSecret, webhookSecret, baseUrl, stripeClient, accountOnly=false}) {
  const base = new URL(baseUrl);
  if (base.protocol !== 'https:' && !(base.protocol === 'http:' && ['localhost','127.0.0.1'].includes(base.hostname))) throw new Error('Base URL must be HTTPS or local development HTTP');
  if ((stripeSecret && !isTestStripeKey(stripeSecret)) || (!stripeClient && !stripeSecret && !accountOnly)) throw new Error('A Stripe test secret key is required');
  const stripe = stripeClient || (stripeSecret ? new Stripe(stripeSecret) : null);
  const db = new DatabaseSync(databasePath);
  db.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS publisher_accounts (
      id INTEGER PRIMARY KEY, subject TEXT NOT NULL UNIQUE, display_name TEXT NOT NULL DEFAULT '',
      avatar_url TEXT NOT NULL DEFAULT '', socials_json TEXT NOT NULL DEFAULT '{}',
      feeds_json TEXT NOT NULL DEFAULT '[]', stripe_customer_id TEXT UNIQUE,
      stripe_subscription_id TEXT UNIQUE, subscription_status TEXT NOT NULL DEFAULT 'inactive',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );`);
  if (!db.prepare("PRAGMA table_info(publisher_accounts)").all().some(c=>c.name==='checkout_session_id')) db.exec('ALTER TABLE publisher_accounts ADD COLUMN checkout_session_id TEXT');
  if (!db.prepare("PRAGMA table_info(publisher_accounts)").all().some(c=>c.name==='checkout_attempt_key')) db.exec('ALTER TABLE publisher_accounts ADD COLUMN checkout_attempt_key TEXT');
  if (!db.prepare("PRAGMA table_info(publisher_accounts)").all().some(c=>c.name==='checkout_attempt_mode')) db.exec('ALTER TABLE publisher_accounts ADD COLUMN checkout_attempt_mode TEXT');
  const checkoutLocks=new Map();
  const getAccount = subject => db.prepare('SELECT * FROM publisher_accounts WHERE subject=?').get(subject);
  const httpsUrl = (input, {optional=false}={}) => {
    const text=String(input || '').trim(); if (!text && optional) return '';
    let u; try { u=new URL(text); } catch { throw new Error('Enter a valid HTTPS URL'); }
    if(u.protocol!=='https:' || u.username || u.password || text.length>2048) throw new Error('Enter a valid HTTPS URL');
    return u.href;
  };
  function createAccount(subject) {
    if(typeof subject!=='string'||!subject||subject.length>200) throw new Error('Authenticated subject required');
    db.prepare('INSERT INTO publisher_accounts(subject) VALUES(?) ON CONFLICT(subject) DO NOTHING').run(subject);
    return getAccount(subject);
  }
  function updateProfile(subject, data) {
    const account=getAccount(subject);if(!account) throw new Error('Publisher account not found');
    const displayName=String(data.displayName||'').trim();
    if(!displayName || displayName.length>100) throw new Error('Publisher name must be 1–100 characters');
    const avatarUrl=httpsUrl(data.avatarUrl,{optional:true});
    if(!Array.isArray(data.feeds)||data.feeds.length>10) throw new Error('Up to 10 feeds are allowed');
    const feeds=[...new Set(data.feeds.map(x=>httpsUrl(x)))];
    if(!data.socials||typeof data.socials!=='object'||Array.isArray(data.socials)) throw new Error('Social links must be an object');
    const socials={}; for(const [key,value] of Object.entries(data.socials)) {
      if(key==='other') { if(!Array.isArray(value)||value.length>10) throw new Error('Up to 10 other social links are allowed'); socials.other=value.map(x=>httpsUrl(x)); continue; }
      if(!['instagram','facebook','x','youtube','tiktok','linkedin','website','threads','bluesky','twitch','snapchat'].includes(key)) throw new Error('Unsupported social platform');
      const url=httpsUrl(value,{optional:true});if(url)socials[key]=url;
    }
    db.prepare('UPDATE publisher_accounts SET display_name=?,avatar_url=?,socials_json=?,feeds_json=?,updated_at=CURRENT_TIMESTAMP WHERE subject=?').run(displayName,avatarUrl,JSON.stringify(socials),JSON.stringify(feeds),subject);
    return getAccount(subject);
  }
  async function createCheckout(subject, {email}={}) {
    if(!stripe) throw new Error('Subscriptions are not available yet');
    if(checkoutLocks.has(subject))return checkoutLocks.get(subject);
    const work=(async()=>{
      const account=getAccount(subject);if(!account) throw new Error('Publisher account not found');
      if(account.stripe_subscription_id && !['canceled','incomplete_expired'].includes(account.subscription_status)) throw new Error('A subscription already exists; manage it before starting another');
      if(account.checkout_session_id) {
        const existing=await stripe.checkout.sessions.retrieve(account.checkout_session_id);
        if(existing.status==='open' && existing.url)return existing;
        if(existing.status==='complete')throw new Error('Checkout completed; waiting for subscription confirmation');
      }
      let customer=account.stripe_customer_id;
      if(!customer){const result=await stripe.customers.create({...(email?{email}:{}),metadata:{publisher_id:String(account.id)}},{idempotencyKey:`publisher-customer-${account.id}`});customer=result.id;db.prepare('UPDATE publisher_accounts SET stripe_customer_id=? WHERE id=?').run(customer,account.id);}
      const params={mode:'subscription',customer,client_reference_id:String(account.id),line_items:[{price_data:{currency:'usd',unit_amount:1999,recurring:{interval:'month'},product_data:{name:'Scoop B Wire Publisher'}},quantity:1}],subscription_data:{metadata:{publisher_id:String(account.id)}},success_url:new URL('/publisher/checkout-return',base).href,cancel_url:new URL('/publisher/billing',base).href};
      let attempt=account.checkout_attempt_key;
      // An older attempt may have succeeded at Stripe before its session ID was saved.
      // Retry it unchanged first; replace it only after the specific validation failure.
      if(attempt && !account.checkout_attempt_mode && !account.checkout_session_id){
        try{const previous=await stripe.checkout.sessions.create(params,{idempotencyKey:attempt});db.prepare('UPDATE publisher_accounts SET checkout_session_id=? WHERE id=?').run(previous.id,account.id);return previous;}
        catch(err){if(err.type!=='StripeInvalidRequestError'||!/product tax code is missing/i.test(err.message)||!/Managed Payments/i.test(err.message))throw err;attempt=null;}
      }
      if(!attempt || account.checkout_session_id){attempt=`publisher-checkout-${account.id}-${randomUUID()}`;db.prepare("UPDATE publisher_accounts SET checkout_attempt_key=?,checkout_attempt_mode='test_standard_v1',checkout_session_id=NULL WHERE id=?").run(attempt,account.id);}
      // All callers use a Stripe test client. Live payment behavior is intentionally unspecified.
      const session=await stripe.checkout.sessions.create({...params,managed_payments:{enabled:false}},{idempotencyKey:attempt});
      db.prepare('UPDATE publisher_accounts SET checkout_session_id=? WHERE id=?').run(session.id,account.id);
      return session;
    })();checkoutLocks.set(subject,work);try{return await work}finally{checkoutLocks.delete(subject)}
  }
  async function createBillingPortal(subject) {if(!stripe)throw new Error('Subscriptions are not available yet');const account=getAccount(subject);if(!account?.stripe_customer_id)throw new Error('No Stripe customer found');return stripe.billingPortal.sessions.create({customer:account.stripe_customer_id,return_url:new URL('/publisher?billing=managed',base).href});}
  async function handleWebhook(body, signature) {
    if(!stripe) throw new Error('Subscriptions are not available yet');
    if(!webhookSecret) throw new Error('Stripe webhook secret is required');
    const event=stripe.webhooks.constructEvent(body,signature,webhookSecret);
    if(event.livemode!==false) {const error=new Error('Only Stripe test-mode events are accepted');error.code='STRIPE_LIVE_EVENT';throw error;}
    const obj=event.data.object;
    let subscriptionId;
    if(event.type.startsWith('customer.subscription.')) subscriptionId=obj.id;
    else if(event.type==='checkout.session.completed') subscriptionId=typeof obj.subscription==='string'?obj.subscription:obj.subscription?.id;
    else return false;
    if(!subscriptionId) return false;
    const subscription=await stripe.subscriptions.retrieve(subscriptionId);
    if(subscription.livemode!==false) {const error=new Error('Only test-mode subscriptions are accepted');error.code='STRIPE_LIVE_EVENT';throw error;}
    const publisherId=subscription.metadata?.publisher_id, customer=typeof subscription.customer==='string'?subscription.customer:subscription.customer?.id;
    if(!/^\d+$/.test(publisherId||'')||!customer) return false;
    const account=db.prepare('SELECT * FROM publisher_accounts WHERE id=? AND stripe_customer_id=?').get(Number(publisherId),customer);
    if(!account) return false;
    if(account.stripe_subscription_id && account.stripe_subscription_id!==subscription.id && !['canceled','incomplete_expired'].includes(account.subscription_status)) return false;
    db.prepare('UPDATE publisher_accounts SET stripe_subscription_id=?,subscription_status=?,checkout_session_id=NULL,checkout_attempt_key=NULL,updated_at=CURRENT_TIMESTAMP WHERE id=?').run(subscription.id,subscription.pause_collection?'paused':subscription.status,account.id);
    return true;
  }
  return {createAccount,getAccount,updateProfile,createCheckout,createBillingPortal,handleWebhook,close:()=>db.close()};
}
