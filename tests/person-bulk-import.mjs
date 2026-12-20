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
// Simulate an interrupted batch and resume with fresh previews.
const records=Array.from({length:300},(_,i)=>({person_id:'P'+String(i+2).padStart(5,'0'),create:true,fields:{display_name:'Synthetic '+(i+2),given_name:'Synthetic',family_name:String(i+2),life_status:'living'}}));
const duplicate={person_id:'P00999',create:true,fields:{display_name:'Fixture One'}};
assert.equal((await call(duplicate,'preview')).status,409);
sqlite.exec("INSERT INTO person_identity_aliases VALUES('P00998')");
assert.equal((await call({...duplicate,person_id:'P00998',fields:{display_name:'Retired fixture'}},'preview')).status,409);
const previews=[];
for(const rec of records){const p=await call(rec,'preview');assert.equal(p.status,200,JSON.stringify(p));previews.push(p);}
assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM persons').get().n,1);
for(let i=0;i<137;i++)assert.equal((await call(records[i],'apply',previews[i].expected)).status,200);
assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM persons').get().n,138);
// Replay the complete file, including already imported identities.
for(let i=0;i<records.length;i++){const p=await call(records[i],'preview');assert.equal(p.status,200,JSON.stringify(p));assert.equal(p.operation,i<137?'unchanged':'create');assert.equal((await call(records[i],'apply',p.expected)).status,200);}
assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM persons').get().n,301);
assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM comm_audit').get().n,302);
assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM comm_person_status').get().n,301);
assert.equal(sqlite.prepare('PRAGMA foreign_key_check').all().length,0);
console.log('PASS: 300 new identities, interruption at 137, full replay without duplicates, audit and foreign keys');

 // Exercise the real Groups migration against populated legacy tables.
sqlite.exec("CREATE TABLE person_groups(group_id TEXT PRIMARY KEY,name TEXT NOT NULL COLLATE NOCASE UNIQUE); CREATE TABLE person_group_memberships(group_id TEXT NOT NULL REFERENCES person_groups(group_id),person_id TEXT NOT NULL REFERENCES persons(person_id),position TEXT,notes TEXT,PRIMARY KEY(group_id,person_id)); INSERT INTO person_groups VALUES('presidents','Presidents'),('board','Board'); INSERT INTO person_group_memberships VALUES('presidents','P00001','President','Historical note'),('board','P00002','Treasurer',NULL)");
const gp='/database/contacts/groups-history-schema';
const legacy=sqlite.prepare('PRAGMA table_info(person_group_memberships)').all().map(c=>c.name);
assert.equal((await request(gp,{confirm:true,expected:legacy})).status,401);
assert.equal((await request(gp,{confirm:true,expected:[]},token)).status,409);
assert.equal((await request(gp,{confirm:false,expected:legacy},token)).status,409);
const migrated=await request(gp,{confirm:true,expected:legacy},token);
assert.equal(migrated.status,200,await migrated.clone().text());
const result=await migrated.json();assert.equal(result.installed,true);
assert.deepEqual(sqlite.prepare('SELECT group_id,person_id,position,notes FROM person_group_memberships ORDER BY group_id').all().map(x=>({...x})),[{group_id:'board',person_id:'P00002',position:'Treasurer',notes:null},{group_id:'presidents',person_id:'P00001',position:'President',notes:'Historical note'}]);
const ids=sqlite.prepare('SELECT membership_id FROM person_group_memberships ORDER BY membership_id').all().map(x=>x.membership_id);
assert.equal(new Set(ids).size,2);
assert.equal((await request(gp,{confirm:true,expected:result.columns},token)).status,200);
assert.deepEqual(sqlite.prepare('SELECT membership_id FROM person_group_memberships ORDER BY membership_id').all().map(x=>x.membership_id),ids);
sqlite.exec("INSERT INTO person_group_memberships(membership_id,group_id,person_id,position,start_date,end_date,display_order) VALUES('term2','presidents','P00001','President','2000','2002',2)");
assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM person_group_memberships WHERE group_id='presidents' AND person_id='P00001'").get().n,2);
assert.throws(()=>sqlite.exec("INSERT INTO person_group_memberships(membership_id,group_id,person_id) VALUES('bad','board','missing')"));
assert.equal(sqlite.prepare('PRAGMA foreign_key_check').all().length,0);
console.log('PASS: Groups migration preserves legacy associations, supports repeat terms, rejects stale plans and preserves foreign keys');

const groupPath='/database/contacts/group-bulk-import';
async function groupCall(kind,record,mode,expected){const r=await request(groupPath,{kind,record,mode,expected},token);return {status:r.status,...await r.json()}}
const newGroup={group_id:'newsletter',name:'Newsletter'};
let g=await groupCall('group',newGroup,'preview');assert.equal(g.status,200,JSON.stringify(g));assert.equal(g.operation,'create');
assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM person_groups WHERE group_id='newsletter'").get().n,0);
assert.equal((await groupCall('group',newGroup,'apply','stale')).status,409);
assert.equal((await groupCall('group',newGroup,'apply',g.expected)).status,200);
g=await groupCall('group',newGroup,'preview');assert.equal(g.operation,'unchanged');
assert.equal((await groupCall('group',newGroup,'apply',g.expected)).status,200);
assert.equal((await groupCall('group',{group_id:'duplicate',name:'newsletter'},'preview')).status,409);
const link={membership_id:'newsletter-P00002',group_id:'newsletter',person_id:'P00002'};
assert.equal((await groupCall('membership',{...link,person_id:'missing'},'preview')).status,409);
g=await groupCall('membership',link,'preview');assert.equal(g.status,200,JSON.stringify(g));
assert.equal((await groupCall('membership',link,'apply',g.expected)).status,200);
g=await groupCall('membership',link,'preview');assert.equal(g.operation,'unchanged');
assert.equal((await groupCall('membership',link,'apply',g.expected)).status,200);
assert.equal((await groupCall('membership',{...link,membership_id:'duplicate'},'preview')).status,409);
assert.equal((await groupCall('membership',{...link,person_id:'P00003'},'preview')).status,409);
assert.equal((await request(groupPath,{kind:'group',record:newGroup,mode:'preview'})).status,401);
assert.equal(sqlite.prepare('PRAGMA foreign_key_check').all().length,0);
console.log('PASS: Group import preview, stale guard, replay, duplicate and reference validation');

sqlite.exec("CREATE TABLE memorial_links(link_id TEXT PRIMARY KEY,person_id TEXT REFERENCES persons(person_id),meldatho_id TEXT NOT NULL,relationship_type TEXT,review_status TEXT NOT NULL DEFAULT 'proposed',source_fact_id TEXT)");
const mp='/database/contacts/memorial-bulk-import';
async function memorialCall(record,mode,expected){const r=await request(mp,{record,mode,expected},token);return {status:r.status,...await r.json()}}
const memorial={link_id:'ML-test',person_id:'P00001',meldatho_id:'M-test',relationship_type:'subject',review_status:'confirmed_by_user'};
assert.equal((await request(mp,{record:memorial,mode:'preview'})).status,401);
assert.equal((await memorialCall({...memorial,person_id:'P00002'},'preview')).status,409);
assert.equal((await memorialCall({...memorial,person_id:'P99999'},'preview')).status,409);
let m=await memorialCall(memorial,'preview');assert.equal(m.status,200,JSON.stringify(m));assert.equal(m.operation,'create');
assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM memorial_links').get().n,0);
assert.equal((await memorialCall(memorial,'apply','stale')).status,409);
assert.equal((await memorialCall(memorial,'apply',m.expected)).status,200);
m=await memorialCall(memorial,'preview');assert.equal(m.operation,'unchanged');
assert.equal((await memorialCall(memorial,'apply',m.expected)).status,200);
assert.equal((await memorialCall({...memorial,link_id:'ML-duplicate'},'preview')).status,409);
assert.equal((await memorialCall({...memorial,meldatho_id:'M-other'},'preview')).status,409);
assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM memorial_links').get().n,1);
assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM comm_audit WHERE action='memorial-bulk-import'").get().n,1);
assert.equal(sqlite.prepare('PRAGMA foreign_key_check').all().length,0);
console.log('PASS: memorial subject preview, deceased eligibility, replay, audit and foreign keys');

sqlite.exec("CREATE TABLE relationships(relationship_id TEXT PRIMARY KEY,person_id_1 TEXT REFERENCES persons(person_id),person_id_2 TEXT REFERENCES persons(person_id),relationship_type TEXT,status TEXT)");
const rp='/database/contacts/relationship-bulk-import';
async function relCall(record,mode,expected){const r=await request(rp,{record,mode,expected},token);return {status:r.status,...await r.json()}}
const edge={relationship_id:'R-test',person_id_1:'P00001',person_id_2:'P00002',relationship_type:'parent',status:'confirmed_by_user'};
assert.equal((await request(rp,{record:edge,mode:'preview'})).status,401);
assert.equal((await relCall({...edge,person_id_2:'P99999'},'preview')).status,409);
let e=await relCall(edge,'preview');assert.equal(e.status,200,JSON.stringify(e));
assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM relationships').get().n,0);
assert.equal((await relCall(edge,'apply','stale')).status,409);
assert.equal((await relCall(edge,'apply',e.expected)).status,200);
e=await relCall(edge,'preview');assert.equal(e.operation,'unchanged');
assert.equal((await relCall(edge,'apply',e.expected)).status,200);
assert.equal((await relCall({...edge,relationship_id:'R-duplicate'},'preview')).status,409);
assert.equal((await relCall({...edge,relationship_id:'R-cycle',person_id_1:'P00002',person_id_2:'P00001'},'preview')).status,409);
assert.equal((await relCall({...edge,person_id_2:'P00003'},'preview')).status,409);
assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM comm_audit WHERE action='relationship-bulk-import'").get().n,1);
assert.equal(sqlite.prepare('PRAGMA foreign_key_check').all().length,0);
console.log('PASS: relationship import preview, replay, circular ancestry and audit');

const cp='/database/contacts/consolidated-import-preview';
const pkg=records=>({format:'cti-consolidated-import-v1',records});
async function preflight(records){const r=await request(cp,pkg(records),token);assert.equal(r.status,200,await r.clone().text());return r.json()}
const plannedPerson={kind:'person',record:{person_id:'P99998',display_name:'New consolidated fixture',life_status:'living'}};
const plannedGroup={kind:'group',record:{group_id:'planned-group',name:'Planned group'}};
const plannedMember={kind:'membership',record:{membership_id:'planned-link',group_id:'planned-group',person_id:'P99998'}};
const baseline=sqlite.prepare('SELECT COUNT(*) n FROM persons').get().n;
let c=await preflight([plannedMember,plannedGroup,plannedPerson]);assert.equal(c.ok,true,JSON.stringify(c.errors));assert.equal(c.applyEnabled,false);assert.deepEqual(c.records.map(x=>x.kind),['person','group','membership']);assert.equal(c.summary.person.create,1);
assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM persons').get().n,baseline);
assert.equal((await preflight([plannedMember])).ok,false);
assert.equal((await preflight([plannedPerson,plannedPerson])).ok,false);
assert.equal((await preflight([{...plannedPerson,record:{...plannedPerson.record,unsupported:'x'}}])).ok,false);
assert.equal((await preflight([plannedPerson,{kind:'person',record:{...plannedPerson.record,person_id:'P99997'}}])).ok,false);
assert.equal((await preflight([{kind:'relationship',record:{relationship_id:'planned-cycle',person_id_1:'P00002',person_id_2:'P00001',relationship_type:'parent',status:'confirmed_by_user'}}])).ok,false);
assert.equal((await request(cp,pkg([plannedPerson]))).status,401);
console.log('PASS: consolidated read-only preflight, planned dependencies, duplicate and cycle checks');

const ap='/database/contacts/consolidated-import-apply-plan';
const reviewed=await preflight([plannedMember,plannedGroup,plannedPerson]);
let planResponse=await request(ap,{preview:reviewed},token);assert.equal(planResponse.status,200,await planResponse.clone().text());
let plan=await planResponse.json();assert.equal(plan.ok,true);assert.equal(plan.readOnly,true);assert.equal(plan.applyEnabled,false);assert.deepEqual(plan.steps.map(x=>x.kind),['person','group','membership']);
assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM persons').get().n,baseline);
sqlite.prepare("INSERT INTO persons(person_id,display_name,life_status) VALUES(?,?,?)").run('P99998','Concurrent fixture','living');
planResponse=await request(ap,{preview:reviewed},token);plan=await planResponse.json();assert.equal(plan.ok,false);assert.equal(plan.conflicts[0].id,'P99998');
assert.equal((await request(ap,{preview:{...reviewed,ok:false}},token)).status,400);
assert.equal((await request(ap,{preview:reviewed})).status,401);
assert.equal((await preflight([{...plannedPerson,record:{...plannedPerson.record,person_id:'P99996',birth_month:2,birth_day:30}}])).ok,false);
console.log('PASS: consolidated application plan detects stale records and remains read-only');

 // Exercise the actual admin execution routine against the isolated worker.
const adminSource=fs.readFileSync('admin/database-updates.html','utf8');
const executionSource=adminSource.slice(adminSource.indexOf('async function executeConsolidatedRecords('),adminSource.indexOf("$('consolidatedPreview').onclick="));
assert.ok(executionSource.startsWith('async function'));
const execute=new Function('api',executionSource+';return executeConsolidatedRecords;')(async(action,body)=>{
 const response=await request('/database/contacts/'+action,body,token);
 const result=await response.json();if(!response.ok)throw Error(result.error||'Request failed');return result;
});
const fixturePerson={kind:'person',record:{person_id:'P99995',display_name:'Execution fixture',life_status:'living'}};
const fixtureGroup={kind:'group',record:{group_id:'execution-group',name:'Execution group'}};
const fixtureMembership={kind:'membership',record:{membership_id:'execution-link',group_id:'execution-group',person_id:'P99995'}};
const executionPreview=await preflight([fixtureMembership,fixtureGroup,fixturePerson]);
assert.equal(executionPreview.ok,true,JSON.stringify(executionPreview.errors));
const executionResult=await execute(executionPreview,()=>{});
assert.equal(executionResult.complete,true,JSON.stringify(executionResult.results));
assert.equal(executionResult.retry.records.length,0);
assert.equal(sqlite.prepare("SELECT person_id FROM person_group_memberships WHERE membership_id='execution-link'").get().person_id,'P99995');
const retryPreview=await preflight([fixtureMembership,fixtureGroup,fixturePerson]);
assert.equal(retryPreview.ok,true,JSON.stringify(retryPreview.errors));
assert.equal((await execute(retryPreview,()=>{})).complete,true);
console.log('PASS: actual admin consolidated execution against isolated worker');

const orchestrationSource=adminSource.slice(adminSource.indexOf('async function applyReviewedConsolidated('),adminSource.indexOf("$('consolidatedPreview').onclick="));
const events=[];
const orchestration=new Function('authorized','api','tasks','confirm','download',orchestrationSource+';return applyReviewedConsolidated;');
const fakeApi=async(action,body)=>{
 events.push(action);
 if(action==='consolidated-import-preview')return executionPreview;
 if(action==='consolidated-import-apply-plan')return {ok:true,readOnly:true};
 if(action==='integrity-diagnostics')return {ok:true,foreignKeyViolationCount:0,integrity:[{quick_check:'ok'}],missingOriginalTables:[]};
 if(action==='group-bulk-import')throw Error('Simulated interrupted write');
 return {ok:true,operation:'create'};
};
const backup=async()=>events.push('backup');
const applyFixture=orchestration(true,fakeApi,[null,backup],()=>true,(name,data)=>events.push('report'));
const interrupted=await applyFixture(executionPreview,()=>{});
assert.equal(interrupted.complete,false);assert.equal(interrupted.verified,false);
assert.deepEqual(interrupted.retry.records.map(x=>x.kind),['group','membership']);
assert.deepEqual(events,['consolidated-import-preview','backup','consolidated-import-apply-plan','person-bulk-import','group-bulk-import','integrity-diagnostics','report']);
events.length=0;
await assert.rejects(()=>orchestration(true,fakeApi,[null,backup],()=>false,()=>{})(executionPreview,()=>{}),/cancelled/);
assert.deepEqual(events,['consolidated-import-preview','backup']);
events.length=0;
await assert.rejects(()=>orchestration(true,fakeApi,[null,async()=>{throw Error('Backup failed')}],()=>true,()=>{})(executionPreview,()=>{}),/Backup failed/);
assert.deepEqual(events,['consolidated-import-preview']);
console.log('PASS: backup gate, cancellation and interrupted execution recovery report');

const adminScript=adminSource.match(/<script>([\s\S]*?)<\/script>/)[1];
assert.doesNotThrow(()=>new Function(adminScript));
for(const id of ['consolidatedFile','consolidatedPreview','consolidatedReport','consolidatedCheck','consolidatedPlanReport','consolidatedReviewed','consolidatedApply','consolidatedStatus']){
 assert.equal((adminSource.match(new RegExp('id="'+id+'"','g'))||[]).length,1);
}
assert.match(adminSource,/<button id="consolidatedApply" disabled>/);
assert.match(adminScript,/\$\('consolidatedApply'\)\.disabled=(?:true|!canApplyConsolidated\(\))/);
assert.match(adminScript,/api\('groups-history-schema',\{confirm:true,expected:hp.columns\}\)/);
assert.match(adminScript,/await tasks\[1\]\(\);if\(!confirm\('Confirm the private backup downloaded successfully and install historical Group memberships/);
console.log('PASS: consolidated admin script syntax, unique controls and disabled application gate');

const gateSource=adminScript.slice(adminScript.indexOf('function canApplyConsolidated()'),adminScript.indexOf('function consolidatedRender()'));
const gate=new Function('authorized','busy','consolidatedReport','consolidatedPlan','$',gateSource+';return canApplyConsolidated();');
for(const authorized of [false,true])for(const busy of [false,true])for(const preview of [false,true])for(const plan of [false,true])for(const reviewed of [false,true]){
 assert.equal(Boolean(gate(authorized,busy,{ok:preview},{ok:plan},()=>({checked:reviewed}))),authorized&&!busy&&preview&&plan&&reviewed);
}
assert.match(adminScript,/consolidatedApply'\)\.onclick=async\(\)=>\{\s*if\(!canApplyConsolidated\(\)\)return/);
console.log('PASS: all 32 application authorization and review gate combinations');
