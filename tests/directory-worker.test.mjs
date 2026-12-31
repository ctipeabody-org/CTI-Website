import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import worker from '../cloudflare/cti-admin-api.js';

// Test real Worker directory routes against an isolated SQL database with D1's
// first()/all()/batch() contract. No real contacts, credentials, or network.
test('directory draft authorization, atomicity, audit, eligibility and logout',async()=>{
 const sql=new DatabaseSync(':memory:');
 sql.exec(`
 PRAGMA foreign_keys=ON;
 CREATE TABLE persons (person_id TEXT PRIMARY KEY, display_name TEXT NOT NULL, given_name TEXT, family_name TEXT, hebrew_given_name TEXT, birth_month INTEGER,birth_day INTEGER,birth_year INTEGER,public_biography TEXT,public_portrait TEXT,life_status TEXT,membership_status TEXT);
 CREATE TABLE contact_methods(contact_id TEXT PRIMARY KEY,person_id TEXT REFERENCES persons,method_type TEXT,value TEXT,normalized_value TEXT,review_status TEXT);
 CREATE TABLE households(household_id TEXT PRIMARY KEY,street_address TEXT,city_state_zip TEXT,review_status TEXT NOT NULL DEFAULT 'provisional');
 CREATE TABLE household_members(household_id TEXT REFERENCES households(household_id),person_id TEXT REFERENCES persons(person_id),relationship_label TEXT,PRIMARY KEY(household_id,person_id));
 CREATE TABLE person_directory_preferences(person_id TEXT PRIMARY KEY REFERENCES persons,opted_in INTEGER NOT NULL,consent_at TEXT);
 CREATE TABLE person_groups(group_id TEXT PRIMARY KEY,name TEXT,group_type TEXT,board_can_add INTEGER);
 CREATE TABLE person_group_memberships(membership_id TEXT PRIMARY KEY,group_id TEXT REFERENCES person_groups,person_id TEXT REFERENCES persons,position TEXT,start_date TEXT,end_date TEXT,display_order INTEGER,UNIQUE(group_id,person_id));
 CREATE TABLE relationships(relationship_id TEXT PRIMARY KEY,person_id_1 TEXT REFERENCES persons,person_id_2 TEXT REFERENCES persons,relationship_type TEXT,status TEXT,relationship_label TEXT,reciprocal_label TEXT);
 CREATE TABLE meldatho_subscriptions(subscriber_person_id TEXT REFERENCES persons,memorial_person_id TEXT REFERENCES persons,relationship_choice TEXT,relationship_other TEXT,PRIMARY KEY(subscriber_person_id,memorial_person_id));
 CREATE TABLE comm_audit(person_id TEXT,action TEXT,before_json TEXT,after_json TEXT,actor TEXT);
 `);
 const people=[['P00001','Fixture Owner','living','Current',1],['P00002','Fixture Relative','living','Current',1],['P00003','Fixture Private','living','Current',0],['P00004','Fixture Memorial','deceased','Meldatho',1],['P00005','Fixture Associate','living','Associate',1]];
 for(const [id,name,life,membership,opted] of people){
  sql.prepare("INSERT INTO persons VALUES(?,?,?,'Fixture','',NULL,NULL,NULL,'',NULL,?,?)").run(id,name,name,life,membership);
  sql.prepare('INSERT INTO person_directory_preferences VALUES(?,?,NULL)').run(id,opted);
  sql.prepare("INSERT INTO contact_methods VALUES(?,?,'email',?,?,'confirmed')").run('C-'+id,id,id+'@example.test',id+'@example.test');
 }
 sql.exec("INSERT INTO person_groups VALUES('G1','Fixture interest','static',1),('G2','Board','static',1),('G3','Staff-managed interest','static',1); INSERT INTO person_group_memberships VALUES('M1','G3','P00001','Chair',NULL,NULL,NULL)");
 sql.exec("INSERT INTO households VALUES('H1','1 Fixture Street','Example, MA 00000','confirmed'),('H2','2 Other Street','Example, MA 00000','confirmed'); INSERT INTO household_members VALUES('H1','P00001','Head'),('H1','P00002','Spouse'),('H2','P00003','Head')");
 const batchState={beforeBatch:null};
 const db={prepare(q){const bind=(...args)=>({first:async()=>sql.prepare(q).get(...args)??null,all:async()=>({results:sql.prepare(q).all(...args)}),run:async()=>({meta:{changes:Number(sql.prepare(q).run(...args).changes)}}),execute:()=>{const stmt=sql.prepare(q); if(stmt.columns().length)return {results:stmt.all(...args)};return {meta:{changes:Number(stmt.run(...args).changes)}}}});return {...bind(),bind}},async batch(ss){if(batchState.beforeBatch){const cb=batchState.beforeBatch;batchState.beforeBatch=null;cb()} sql.exec('BEGIN');try{const r=ss.map(s=>s.execute());sql.exec('COMMIT');return r}catch(e){sql.exec('ROLLBACK');throw e}}};
 const map=new Map(),kv={get:async(k,t)=>t==='json'?JSON.parse(map.get(k)||'null'):map.get(k)??null,put:async(k,v)=>map.set(k,v),delete:async k=>map.delete(k)};
 const env={CTI_V2_DB:db,CTI_MELDATHO_SUBSCRIPTIONS:kv,SITE_ORIGIN:'https://fixture.test',CONGREGATION_PASSWORD:'fixture-password'};
 const previousFetch=globalThis.fetch;globalThis.fetch=async()=>{throw Error('Unexpected network call')};
 const request=(path,{token,body,method=body===undefined?'GET':'POST'}={})=>worker.fetch(new Request('https://fixture.test'+path,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body!==undefined?{'Content-Type':'application/json'}:{})},body:body===undefined?undefined:JSON.stringify(body)}),env);
 const ok=async(path,opts)=>{const r=await request(path,opts);assert.equal(r.status,200,path+' '+await r.clone().text());return r.json()};
 const status=async(path,opts,code)=>{const r=await request(path,opts);assert.equal(r.status,code,path+' '+await r.text())};
 const me='/directory/me',save=me+'?action=save',login='/directory-session';
 const rows=(q,...args)=>sql.prepare(q).all(...args);
 try{
  await status('/directory/people',{},401);
  await status(login,{body:{email:'p00005@example.test',password:env.CONGREGATION_PASSWORD}},409);
  const {token}=await ok(login,{body:{email:'p00001@example.test',password:env.CONGREGATION_PASSWORD}});
  const list=await ok('/directory/people',{token});
  assert.deepEqual(list.people.map(p=>p.display_name).sort(),['Fixture Owner','Fixture Relative']);
  assert.ok(list.people.every(p=>Object.keys(p).sort().join(',')==='display_name,public_portrait'));
  const draft=async()=>{const s=await ok(me,{token}),{public_portrait,...values}=s.person;return {expected:s.expected,values,optedIn:!!s.consent.opted_in,operations:[]}};
  const old=await draft(),relations=await ok(me+'?action=relationships',{token}),groups=await ok(me+'?action=groups',{token});
  assert.deepEqual(relations.people.map(p=>p.person_id).sort(),['P00002','P00004']);
  assert.deepEqual(groups.groups.map(g=>g.group_id).sort(),['G1','G3']);
  const groupOp={kind:'groups',expected:groups.expected,selected:['G1','G3']};
  const relationOp={kind:'relationships',expected:relations.expected,operation:'add',otherId:'P00004',type:'friend',label:'Family friend',reciprocalLabel:'Friend',notify:true};
  const contactOp={kind:'contact',operation:'add',type:'phone',value:'978-555-0100'};
  const good={...old,values:{...old.values,display_name:'Updated Fixture'},operations:[groupOp,relationOp,contactOp]};
  await ok(save,{token,body:good});
  assert.equal(rows('SELECT display_name FROM persons WHERE person_id=?','P00001')[0].display_name,'Updated Fixture');
  assert.equal(rows('SELECT * FROM person_group_memberships WHERE group_id=?','G1').length,1);
  assert.equal(rows('SELECT * FROM relationships').length,1);
  assert.equal(rows('SELECT * FROM meldatho_subscriptions').length,1);
  assert.equal(rows("SELECT * FROM contact_methods WHERE method_type='phone'").length,1);
  assert.equal(rows('SELECT * FROM comm_audit').length,1);
  await status(save,{token,body:good},409);
  const fresh=await draft();
  await status(save,{token,body:{...fresh,values:{...fresh.values,birth_month:2,birth_day:30}}},400);
  await status(save,{token,body:{...fresh,operations:[{kind:'contact',operation:'remove',contactId:'C-P00001'}]}},403);
  await status(save,{token,body:{...fresh,operations:[{kind:'contact',operation:'edit',contactId:'C-P00002',value:'other@example.test'}]}},400);
  const rel=await ok(me+'?action=relationships',{token});
  await status(save,{token,body:{...fresh,operations:[{...relationOp,expected:rel.expected,otherId:'P00003'}]}},403);
  // Simulate a data change between preflight and the D1 batch. The guard must
  // abort every write, including the phone and the audit record.
  batchState.beforeBatch=()=>sql.prepare("UPDATE persons SET given_name='Staff edit' WHERE person_id='P00001'").run();
  await status(save,{token,body:{...fresh,values:{...fresh.values,display_name:'Must not commit'},operations:[{...contactOp,value:'978-555-0101'}]}},409);
  assert.equal(rows('SELECT display_name FROM persons WHERE person_id=?','P00001')[0].display_name,'Updated Fixture');
  assert.equal(rows("SELECT * FROM contact_methods WHERE method_type='phone'").length,1);
  assert.equal(rows('SELECT * FROM comm_audit').length,1);
  // A cyclic ancestry detected after staging the writes must roll back both
  // the relationship and unrelated contact/person changes.
  // Introduce an intermediate relative so the new edge closes the cycle.
  sql.exec("INSERT INTO relationships VALUES('R-link1','P00001','P00003','parent','confirmed',NULL,NULL); INSERT INTO relationships VALUES('R-link2','P00003','P00002','parent','confirmed',NULL,NULL)");
  const graphDraft=await draft(),graphRelations=await ok(me+'?action=relationships',{token});
  await status(save,{token,body:{...graphDraft,values:{...graphDraft.values,display_name:'Cycle must not commit'},operations:[{...contactOp,value:'978-555-0102'},{...relationOp,expected:graphRelations.expected,otherId:'P00002',type:'child',notify:false}]}},409);
  assert.equal(rows("SELECT * FROM relationships WHERE person_id_1='P00002' AND person_id_2='P00001'").length,0);
  assert.equal(rows('SELECT display_name FROM persons WHERE person_id=?','P00001')[0].display_name,'Updated Fixture');
  assert.equal(rows("SELECT * FROM contact_methods WHERE method_type='phone'").length,1);
  assert.equal(rows('SELECT * FROM comm_audit').length,1);
  sql.exec("DELETE FROM relationships WHERE relationship_id IN ('R-link1','R-link2')");
  const removeDraft=await draft();
  await ok(save,{token,body:{...removeDraft,operations:[{kind:'relationships',expected:rel.expected,operation:'remove',relationshipId:rel.relationships[0].relationship_id}]}});
  assert.equal(rows('SELECT * FROM relationships').length,0);
  assert.equal(rows('SELECT * FROM meldatho_subscriptions').length,1,'Removing relationship must retain notification choice');
  // A shared address is visible only to its own authenticated Person. Moving
  // the Person requires explicit intent; the spouse and other household stay intact.
  const currentMe=await ok(me,{token});
  assert.deepEqual(currentMe.households.map(h=>[h.household_id,h.street_address,h.member_count]),[['H1','1 Fixture Street',2]]);
  const address=(id,street,city,personalMove=false)=>({kind:'household',householdId:id,street_address:street,city_state_zip:city,personalMove});
  const move=await draft();
  await status(save,{token,body:{...move,operations:[address('H2','3 New Street','Example, MA 00000',true)]}},403);
  await status(save,{token,body:{...move,operations:[address('H1','3 New Street','Example, MA 00000')]}},403);
  await status(save,{token,body:{...move,operations:[address('H1','3 New Street','',true)]}},400);
  await status(save,{token,body:{...move,operations:[address('H1','1 Fixture Street','Example, MA 00000',true)]}},400);
  await status(save,{token,body:{...move,operations:[address('H1','1 fixture street','Example, MA 00000',true)]}},400);
  await status(save,{token,body:{...move,operations:[address('H1','3 New Street','Example, MA 00000',true),address('H1','4 New Street','Example, MA 00000',true)]}},400);
  // A concurrent membership change after validation rolls back every draft write.
  batchState.beforeBatch=()=>sql.prepare("INSERT INTO household_members VALUES('H1','P00005',NULL)").run();
  await status(save,{token,body:{...move,values:{...move.values,display_name:'Must roll back'},operations:[address('H1','3 New Street','Example, MA 00000',true)]}},409);
  assert.equal(rows('SELECT COUNT(*) AS n FROM households')[0].n,2);
  assert.equal(rows("SELECT display_name FROM persons WHERE person_id='P00001'")[0].display_name,'Updated Fixture');
  sql.exec("DELETE FROM household_members WHERE household_id='H1' AND person_id='P00005'");
  const moveFresh=await draft();
  await ok(save,{token,body:{...moveFresh,values:{...moveFresh.values,display_name:'Fixture Moved'},operations:[address('H1','3 New Street','Example, MA 00000',true),{...contactOp,value:'978-555-0199'}]}});
  assert.equal(rows("SELECT display_name FROM persons WHERE person_id='P00001'")[0].display_name,'Fixture Moved');
  assert.equal(rows("SELECT value FROM contact_methods WHERE person_id='P00001' AND method_type='phone' AND value='978-555-0199'").length,1);
  const selfHouse=(await ok(me,{token})).households[0];
  assert.notEqual(selfHouse.household_id,'H1');assert.equal(selfHouse.street_address,'3 New Street');
  assert.deepEqual(rows("SELECT person_id FROM household_members WHERE household_id='H1'").map(x=>x.person_id),['P00002']);
  assert.equal(rows("SELECT street_address FROM households WHERE household_id='H1'")[0].street_address,'1 Fixture Street');
  assert.equal(rows("SELECT street_address FROM households WHERE household_id='H2'")[0].street_address,'2 Other Street');
  const audit=rows("SELECT after_json FROM comm_audit WHERE person_id='P00001'").at(-1);
  assert.ok(JSON.parse(audit.after_json).changes.some(c=>c.kind==='household'&&c.value.household_id===selfHouse.household_id));
  // A sole-member address edit retains the existing canonical household ID.
  const sole=await draft();
  await ok(save,{token,body:{...sole,operations:[address(selfHouse.household_id,'4 New Street','Example, MA 00000')]}});
  assert.equal((await ok(me,{token})).households[0].household_id,selfHouse.household_id);
  assert.equal(rows('SELECT COUNT(*) AS n FROM households')[0].n,3);
  // Ambiguous pre-existing associations fail closed; no automatic merge.
  sql.exec("INSERT INTO household_members VALUES('H2','P00001',NULL)");
  const ambiguous=await draft();
  await status(save,{token,body:{...ambiguous,operations:[address(selfHouse.household_id,'5 New Street','Example, MA 00000')]}},409);
  sql.exec("DELETE FROM household_members WHERE household_id='H2' AND person_id='P00001'");
  const clear=await draft();
  await ok(save,{token,body:{...clear,operations:[address(selfHouse.household_id,'','')]}});
  assert.equal((await ok(me,{token})).households[0].street_address,null);
  assert.equal((await ok(me,{token})).households[0].household_id,selfHouse.household_id);
  // No automatic joining another household merely because the addresses match.
  const {token:otherToken}=await ok(login,{body:{email:'p00003@example.test',password:env.CONGREGATION_PASSWORD}});
  const otherMe=await ok(me,{token:otherToken});
  assert.deepEqual(otherMe.households.map(h=>h.household_id),['H2']);
  sql.exec("DELETE FROM household_members WHERE person_id='P00003'");
  const unassigned=await ok(me,{token:otherToken}),{public_portrait,...unassignedValues}=unassigned.person;
  await ok(save,{token:otherToken,body:{expected:unassigned.expected,values:unassignedValues,optedIn:false,operations:[address(null,'1 Fixture Street','Example, MA 00000')]}});
  assert.notEqual((await ok(me,{token:otherToken})).households[0].household_id,'H1');
  assert.deepEqual(rows("SELECT person_id FROM household_members WHERE household_id='H1'").map(x=>x.person_id),['P00002']);
  await ok(me+'?action=logout',{token,body:{}});
  await status(me,{token},401);
  assert.equal(rows("PRAGMA foreign_key_check").length,0);
 }finally{globalThis.fetch=previousFetch;sql.close()}
});
