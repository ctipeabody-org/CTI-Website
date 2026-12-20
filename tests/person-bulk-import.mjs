import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
const source=fs.readFileSync('cloudflare/cti-admin-api.js','utf8');
const worker=(await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'))).default;
const sqlite=new DatabaseSync(':memory:');
sqlite.exec("PRAGMA foreign_keys=ON; CREATE TABLE _cti_import(id INTEGER PRIMARY KEY,complete INTEGER); INSERT INTO _cti_import VALUES(1,1); CREATE TABLE persons(person_id TEXT PRIMARY KEY,display_name TEXT NOT NULL,given_name TEXT,family_name TEXT,title TEXT,membership_status TEXT,birth_month INTEGER,birth_day INTEGER,birth_year INTEGER,life_status TEXT,death_date TEXT,identity_status TEXT); CREATE TABLE person_identity_aliases(retired_person_id TEXT PRIMARY KEY); CREATE TABLE comm_audit(audit_id INTEGER PRIMARY KEY,person_id TEXT REFERENCES persons,action TEXT,before_json TEXT,after_json TEXT,actor TEXT); CREATE TABLE comm_person_status(person_id TEXT PRIMARY KEY REFERENCES persons,life_status TEXT,updated_at TEXT DEFAULT CURRENT_TIMESTAMP); CREATE TABLE person_directory_preferences(person_id TEXT PRIMARY KEY REFERENCES persons,opted_in INTEGER,consent_at TEXT); INSERT INTO persons(person_id,display_name,life_status,family_name) VALUES('P00001','Fixture One','living','Preserved'); INSERT INTO person_directory_preferences VALUES('P00001',1,'fixture');");
const prepare=(sql,args=[])=>({bind:(...v)=>prepare(sql,v),first:async()=>sqlite.prepare(sql).get(...args)||null,all:async()=>({results:sqlite.prepare(sql).all(...args)}),run:async()=>({meta:{changes:Number(sqlite.prepare(sql).run(...args).changes)}})});
const env={...JSON.parse(fs.readFileSync('cloudflare/wrangler.jsonc','utf8')).vars,ADMIN_PASSWORD:'fixture-rabbi',SECRETARY_PASSWORD:'fixture-secretary',SESSION_SECRET:'fixture-session-secret',CTI_CONTACTS_DB:{prepare,async batch(stmts){sqlite.exec('BEGIN');try{const out=[];for(const s of stmts)out.push(await s.run());sqlite.exec('COMMIT');return out}catch(e){sqlite.exec('ROLLBACK');throw e}}}};
async function request(path,body,token){return worker.fetch(new Request('https://test.invalid'+path,{method:'POST',headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},body:JSON.stringify(body)}),env)}
const login=await request('/login',{password:'fixture-rabbi'});assert.equal(login.status,200);const token=(await login.json()).token;
const path='/database/contacts/person-bulk-import';
const record={person_id:'P00001',fields:{given_name:'Corrected'}};
assert.equal((await request(path,{...record,mode:'preview'})).status,401);
async function call(record,mode,expected){const r=await request(path,{...record,mode,expected},token);const data=await r.json();return {status:r.status,...data}}
let p=await call(record,'preview');assert.equal(p.status,200,JSON.stringify(p));assert.equal(sqlite.prepare("SELECT given_name FROM persons").get().given_name,null);
assert.equal((await call(record,'apply','stale')).status,409);
assert.equal((await call(record,'apply',p.expected)).status,200);
assert.equal(sqlite.prepare("SELECT family_name FROM persons").get().family_name,'Preserved');
assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM comm_audit").get().n,1);
assert.equal((await call(record,'preview')).operation,'unchanged');
assert.equal((await call({...record,fields:{birth_month:13}},'preview')).status,400);
assert.equal((await call({...record,fields:{person_id:'P00002'}},'preview')).status,400);
const death={person_id:'P00001',fields:{life_status:'deceased',death_date:'2020-01-01'}};
p=await call(death,'preview');assert.equal((await call(death,'apply',p.expected)).status,200);
assert.equal(sqlite.prepare("SELECT opted_in FROM person_directory_preferences").get().opted_in,0);
assert.equal(sqlite.prepare("SELECT life_status FROM comm_person_status").get().life_status,'deceased');
for(let i=2;i<=301;i++){const rec={person_id:'P'+String(i).padStart(5,'0'),create:true,fields:{display_name:'Synthetic '+i}};p=await call(rec,'preview');assert.equal(p.status,200,JSON.stringify(p));assert.equal((await call(rec,'apply',p.expected)).status,200);}
assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM persons').get().n,301);
assert.equal(sqlite.prepare('PRAGMA foreign_key_check').all().length,0);
console.log('PASS isolated bulk import: authorization, preview, stale guard, update, preservation, audit, validation, deceased privacy, 300 creations and foreign keys');
