import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createDirectoryFixture} from './directory-fixture.mjs';
import worker from '../cloudflare/cti-admin-api.js';

test('manual Group delivery requires controlled test receipt, explicit flags and exact review; automatic delivery stays disabled',async()=>{
 const {sql,env,rows}=createDirectoryFixture();
 sql.exec(`CREATE TABLE comm_preferences(person_id TEXT,category TEXT,preference TEXT);
 CREATE TABLE person_associates(person_id TEXT,active INTEGER);
 CREATE TABLE comm_delivery_history (delivery_id TEXT PRIMARY KEY,category TEXT NOT NULL,recipient TEXT NOT NULL,occurrence_key TEXT NOT NULL,status TEXT NOT NULL CHECK(status IN ('pending','sent','failed','uncertain')),provider_id TEXT,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,UNIQUE(category,recipient,occurrence_key));
 INSERT INTO person_groups(group_id,name,group_type) VALUES('torah-g','Dvar Torah','dynamic');
 INSERT INTO person_associates VALUES('P00005',1);
 INSERT INTO contact_methods VALUES('DUPE','P00005','email','p00002@example.test','p00002@example.test','confirmed');
 INSERT INTO comm_preferences VALUES('P00003','torah','unsubscribed');
 `);
 const ddl=readFileSync(new URL('../cloudflare/communications-queue.sql',import.meta.url),'utf8');sql.exec(ddl);sql.exec(ddl);
 const kv=new Map();env.CTI_MAILING_LISTS={get:async(k,t)=>t==='json'?JSON.parse(kv.get(k)||'null'):kv.get(k)??null,put:async(k,v)=>kv.set(k,v)};
 Object.assign(env,{EMAIL_ENABLED:'false',SCHEDULED_ENABLED:'false',CTI_TEST_EMAIL_ENABLED:'true',CTI_TEST_EMAIL_TO:'p00001@example.test',CTI_GROUP_EMAIL_ENABLED:'true',CTI_CAMPAIGN_QUEUE_ENABLED:'true',CTI_ANNOUNCE_EMAIL_FROM:'notifications@example.test',CTI_RABBI_EMAIL_FROM:'rabbi@example.test',RESEND_API_KEY:'fixture-secret'});
 const network=[];const prior=globalThis.fetch;
 globalThis.fetch=async (url,opts)=>{assert.equal(url,'https://api.resend.com/emails');const payload=JSON.parse(opts.body);network.push(payload);return Response.json({id:'fixture-provider-'+network.length})};
 const call=async(path,body,token)=>{const r=await worker.fetch(new Request('https://fixture.test'+path,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:body===undefined?undefined:JSON.stringify(body)}),env);return {status:r.status,data:await r.json()}};
 try{
  const login=await call('/login',{email:'p00001@example.test',password:env.ADMIN_PASSWORD});assert.equal(login.status,200);const token=login.data.token;
  const body={type:'rabbinical',recipientMode:'list',audience:'torah-g',subject:'Fixture Torah',html:'<table><tr><td><a href="https://fixture.test/unsubscribe.html">Unsubscribe</a></td></tr></table>',text:'Fixture',replyTo:'custom-reply@example.test'};
  const pre=async()=>{const r=await call('/congregational-email',{...body,action:'preflight'},token);assert.equal(r.status,200,JSON.stringify(r.data));return r.data};
  const first=await pre();assert.equal(first.enabled,false);assert.equal(first.eligible,3);assert.equal(first.testEnabled,true);assert.equal(first.sender,env.CTI_RABBI_EMAIL_FROM);assert.equal(first.replyTo,body.replyTo);
  const notice={...body,type:'custom'};const noticePre=async()=>{const r=await call('/congregational-email',{...notice,action:'preflight'},token);assert.equal(r.status,200,JSON.stringify(r.data));return r.data};const noticeFirst=await noticePre();assert.equal(noticeFirst.sender,env.CTI_ANNOUNCE_EMAIL_FROM);assert.equal(noticeFirst.enabled,false);
  assert.equal((await call('/congregational-email',{...body,action:'send',confirm:true,reviewFingerprint:first.reviewFingerprint},token)).status,503);
  assert.equal((await call('/congregational-email',{...body,action:'test',confirm:true,reviewFingerprint:first.reviewFingerprint,testRecipient:'wrong@example.test'},token)).status,400);
  assert.equal(network.length,0);
  const controlled=await call('/congregational-email',{...body,action:'test',confirm:true,reviewFingerprint:first.reviewFingerprint,testRecipient:env.CTI_TEST_EMAIL_TO},token);
  assert.equal(controlled.status,200,JSON.stringify(controlled.data));assert.deepEqual(network[0].to,['p00001@example.test']);assert.equal(network[0].from,env.CTI_RABBI_EMAIL_FROM);assert.equal(network[0].reply_to,body.replyTo);assert.equal((await noticePre()).enabled,false,'Rabbi receipt must not unlock notifications');
  const second=await pre();assert.equal(second.enabled,true);
  assert.equal((await call('/congregational-email',{...body,subject:'Changed',action:'send',confirm:true,reviewFingerprint:second.reviewFingerprint},token)).status,409);
  const accepted=await call('/congregational-email',{...body,action:'send',confirm:true,reviewFingerprint:second.reviewFingerprint},token);
  assert.equal(accepted.status,202,JSON.stringify(accepted.data));assert.equal(accepted.data.eligible,3);assert.equal(network.length,1,'Campaign must reserve without sending immediately');
  assert.equal(rows('SELECT * FROM comm_delivery_history').length,3);
  assert.equal((await call('/congregational-email',{...body,action:'send',confirm:true,reviewFingerprint:second.reviewFingerprint},token)).status,409);
  let pending=[];await worker.scheduled({},env,{waitUntil:p=>pending.push(p)});await Promise.all(pending);
  assert.equal(network.length,4);assert.equal(new Set(network.slice(1).map(x=>x.to[0])).size,3);assert.ok(network.slice(1).every(x=>x.to.length===1&&x.from===env.CTI_RABBI_EMAIL_FROM&&x.reply_to===body.replyTo));
  assert.equal(rows('SELECT status FROM comm_email_campaigns')[0].status,'complete');
  assert.equal(rows("SELECT COUNT(*) AS n FROM comm_delivery_history WHERE status='sent'")[0].n,3);
  assert.deepEqual(rows('PRAGMA foreign_key_check'),[]);
  pending=[];await worker.scheduled({},env,{waitUntil:p=>pending.push(p)});await Promise.all(pending);assert.equal(network.length,4);
  // A scheduled campaign reserves all recipients but must not submit any before release.
  const planned={...body,subject:'Scheduled Torah',scheduleDate:'2099-01-02',scheduleTime:'14:30'};
  const plan=await call('/congregational-email',{...planned,action:'preflight'},token);assert.equal(plan.status,200);assert.equal(plan.data.releaseAt,'2099-01-02T19:30:00.000Z');
  assert.equal((await call('/congregational-email',{...planned,scheduleTime:'14:31',action:'schedule',confirm:true,reviewFingerprint:plan.data.reviewFingerprint},token)).status,409);
  const scheduled=await call('/congregational-email',{...planned,action:'schedule',confirm:true,reviewFingerprint:plan.data.reviewFingerprint},token);assert.equal(scheduled.status,202,JSON.stringify(scheduled.data));assert.equal(scheduled.data.status,'scheduled');assert.equal(scheduled.data.releaseAt,plan.data.releaseAt);assert.equal(network.length,4);
  pending=[];await worker.scheduled({},env,{waitUntil:p=>pending.push(p)});await Promise.all(pending);assert.equal(network.length,4,'No early provider submissions');
  sql.prepare('UPDATE comm_email_schedule SET release_at=? WHERE campaign_key=?').run('2000-01-01T00:00:00.000Z',scheduled.data.campaignKey);
  pending=[];await worker.scheduled({},env,{waitUntil:p=>pending.push(p)});await Promise.all(pending);assert.equal(network.length,7,'Due campaign is processed');assert.ok(network.slice(4).every(x=>x.from===env.CTI_RABBI_EMAIL_FROM));
  env.CTI_GROUP_EMAIL_ENABLED='false';assert.equal((await pre()).enabled,false);
 }finally{globalThis.fetch=prior}
});
