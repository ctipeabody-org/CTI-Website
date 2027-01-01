import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createDirectoryFixture} from './directory-fixture.mjs';
import worker from '../cloudflare/cti-admin-api.js';

// Test real Worker directory routes against an isolated SQL database with D1's
// first()/all()/batch() contract. No real contacts, credentials, or network.
test('directory draft authorization, atomicity, audit, eligibility and logout',async()=>{
 const {sql,env,batchState,rows}=createDirectoryFixture();
 const previousFetch=globalThis.fetch;globalThis.fetch=async()=>{throw Error('Unexpected network call')};
 const request=(path,{token,body,method=body===undefined?'GET':'POST'}={})=>worker.fetch(new Request('https://fixture.test'+path,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body!==undefined?{'Content-Type':'application/json'}:{})},body:body===undefined?undefined:JSON.stringify(body)}),env);
 const ok=async(path,opts)=>{const r=await request(path,opts);assert.equal(r.status,200,path+' '+await r.clone().text());return r.json()};
 const status=async(path,opts,code)=>{const r=await request(path,opts);assert.equal(r.status,code,path+' '+await r.text())};
 const me='/directory/me',save=me+'?action=save',login='/person-session';
 try{
  await status('/directory/people',{},401);
  await status(login,{body:{email:'p00005@example.test',passcode:env.CONGREGATION_PASSWORD}},401);
  const {token}=await ok(login,{body:{email:'p00001@example.test',passcode:env.CONGREGATION_PASSWORD}});
  const list=await ok('/directory/people',{token});
  assert.deepEqual(list.people.map(p=>p.display_name).sort(),['Fixture Owner','Fixture Relative']);
  assert.ok(list.people.every(p=>Object.keys(p).sort().join(',')==='display_name,email,person_id,privacy_level,public_portrait'));
  const draft=async()=>{const s=await ok(me,{token}),{public_portrait,...values}=s.person;return {expected:s.expected,values,optedIn:s.consent.opted_in,operations:[]}};
  const groupAdmin='/groups-editor',groupRoute=me+'?action=groups';
  const staff={};
  for(const role of ['rabbi','secretary','president','board']){
   const loginResult=await ok('/login',{body:{email:({rabbi:'p00001@example.test',secretary:'p00002@example.test',president:'p00003@example.test',board:'p00003@example.test'})[role],password:'fixture-'+role}});
   assert.equal(loginResult.role,role);staff[role]=loginResult.token;
  }
  const {token:personSession}=await ok('/person-session',{body:{email:'p00001@example.test',passcode:env.CONGREGATION_PASSWORD}});
  const setting=(groupId,enabled,expected=false)=>({operation:'self-enrollment',groupId,enabled,expected,personSession});
  await status(groupAdmin,{body:{...setting('G1',true),personSession:undefined}},403);
  assert.deepEqual((await ok(groupRoute,{token})).groups,[],'Protected flags are never honored');
  const adminInitial=await ok(groupAdmin+'?id=G1',{token:staff.rabbi});
  assert.equal(adminInitial.selfEnrollmentEligible,true);
  assert.equal(adminInitial.selfEnrollmentEnabled,false);
  await status(groupAdmin,{token,body:setting('G1',true)},403);
  await status(groupAdmin,{token:staff.board,body:setting('G1',true)},403);
  await status(groupAdmin,{token:staff.rabbi,body:setting('G1','true')},400);
  for(const gid of ['G2','board','membership','founders','presidents','G4','G5','meldatho-tishrei','G6']){
   const g=await ok(groupAdmin+'?id='+gid,{token:staff.rabbi});
   assert.equal(g.selfEnrollmentEligible,false,gid);
   assert.equal(g.selfEnrollmentEnabled,false,gid);
   await status(groupAdmin,{token:staff.rabbi,body:setting(gid,true)},403);
  }
  const created=await ok(groupAdmin,{token:staff.rabbi,body:{operation:'create',name:'New fixture Group'}});
  assert.equal(rows('SELECT self_enrollment FROM person_groups WHERE group_id=?',created.groupId)[0].self_enrollment,0);
  assert.equal((await ok(groupAdmin,{token:staff.rabbi,body:setting('G1',true)})).verified,true);
  assert.equal((await ok(groupAdmin,{token:staff.secretary,body:setting('G3',true)})).verified,true);
  assert.deepEqual(rows("SELECT entity_type,entity_id,changed_by_role,before_json,after_json FROM change_history ORDER BY entity_id"),[
   {entity_type:'Group',entity_id:'G1',changed_by_role:'rabbi',before_json:'{"self_enrollment":0}',after_json:'{"self_enrollment":1}'},
   {entity_type:'Group',entity_id:'G3',changed_by_role:'secretary',before_json:'{"self_enrollment":0}',after_json:'{"self_enrollment":1}'}
  ].map(x=>Object.assign(Object.create(null),x)));
  await status(groupAdmin,{token:staff.rabbi,body:setting('G1',false,false)},409);
  // Audit failure aborts the administrator's policy change in the same batch.
  sql.exec("CREATE TRIGGER reject_group_audit BEFORE INSERT ON change_history BEGIN SELECT RAISE(ABORT,'synthetic audit rejection'); END");
  await status(groupAdmin,{token:staff.president,body:setting('G7',true)},409);
  assert.equal(rows("SELECT self_enrollment FROM person_groups WHERE group_id='G7'")[0].self_enrollment,0);
  sql.exec("DROP TRIGGER reject_group_audit");
  // Concurrent administrator changes abort the stale policy update.
  batchState.beforeBatch=()=>sql.exec("UPDATE person_groups SET self_enrollment=1 WHERE group_id='G7'");
  await status(groupAdmin,{token:staff.president,body:setting('G7',true)},409);
  await ok(groupAdmin,{token:staff.president,body:setting('G7',false,true)});
  const old=await draft(),relations=await ok(me+'?action=relationships',{token}),groups=await ok(groupRoute,{token});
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
  assert.equal(rows("SELECT * FROM change_history WHERE source='Directory'").length,1);
  await status(save,{token,body:good},409);
  // Role, term, order, notes, and disabled Groups cannot be changed via self-service.
  const enrolledGroups=await ok(groupRoute,{token}),groupDraft=await draft();
  await status(save,{token,body:{...groupDraft,operations:[{kind:'groups',expected:enrolledGroups.expected,selected:['G1']}] }},403);
  await status(save,{token,body:{...groupDraft,operations:[{kind:'groups',expected:enrolledGroups.expected,selected:['G1','G2','G3']}] }},400);
  await status(groupRoute,{token,body:{expected:enrolledGroups.expected,selected:['G1','G3','G4']}},405);
  // Revocation between preflight and D1 batch prevents any concurrent Person/group write.
  const leave={kind:'groups',expected:enrolledGroups.expected,selected:['G3']};
  batchState.beforeBatch=()=>sql.exec("UPDATE person_groups SET self_enrollment=0 WHERE group_id='G1'");
  await status(save,{token,body:{...groupDraft,values:{...groupDraft.values,display_name:'Must not commit'},operations:[leave]}},409);
  assert.equal(rows("SELECT display_name FROM persons WHERE person_id='P00001'")[0].display_name,'Updated Fixture');
  assert.equal(rows("SELECT COUNT(*) AS n FROM person_group_memberships WHERE group_id='G1'")[0].n,1);
  await status(groupRoute,{token,body:{expected:enrolledGroups.expected,selected:['G3']}},405);
  await ok(groupAdmin,{token:staff.rabbi,body:setting('G1',true)});
  // Removed sequential writers must reject even otherwise valid bodies;
  // GET read routes remain intact. Unknown query actions never fall through.
  const legacyMe=await ok(me,{token}),legacyGroup=await ok(groupRoute,{token}),legacyRelationship=await ok(me+'?action=relationships',{token});
  const legacyTables=['persons','contact_methods','households','household_members','person_group_memberships','relationships','meldatho_subscriptions','person_directory_preferences','change_history','comm_audit'];
  const legacyState=()=>JSON.stringify(legacyTables.map(t=>rows('SELECT * FROM '+t+' ORDER BY rowid')));
  const unchanged=legacyState(),{public_portrait:legacyPortrait,...personalValues}=legacyMe.person;
  const obsolete=[
   [me,{expected:legacyMe.expected,values:{...personalValues,display_name:'Unauthorized old save'},optedIn:0},405],
   [me+'?action=contact',{expected:legacyMe.expected,operation:'add',type:'phone',value:'978-555-0122'},404],
   [groupRoute,{expected:legacyGroup.expected,selected:['G3']},405],
   [me+'?action=relationships',{expected:legacyRelationship.expected,operation:'remove',relationshipId:legacyRelationship.relationships[0].relationship_id},405],
   [me+'?action=not-a-route',{expected:legacyMe.expected,values:personalValues,optedIn:0},404],
   [me+'?action=',{expected:legacyMe.expected,values:personalValues,optedIn:0},404],
   [me+'?action=save&action=groups',good,400],
   ['/directory/people?action=save',good,404]
  ];
  for(const [path,body,code] of obsolete){await status(path,{token,body},code);assert.equal(legacyState(),unchanged,'Rejected obsolete route must not change or audit records')}
  for(const action of ['contact','not-a-route',''])await status(me+'?action='+action,{token},404);
  for(const action of ['save','portrait-recover'])await status(me+'?action='+action,{token},405);
  await status('/directory/people',{token,body:{}},405);
  await status(me,{token,method:'PATCH',body:{}},405);
  assert.deepEqual(await ok(me,{token}),legacyMe);
  assert.deepEqual(await ok(groupRoute,{token}),legacyGroup);
  assert.deepEqual(await ok(me+'?action=relationships',{token}),legacyRelationship);
  assert.equal(legacyState(),unchanged);
  // Disabling a group affects eligibility, not the stored membership.
  await ok(groupAdmin,{token:staff.secretary,body:setting('G1',false,true)});
  assert.equal((await ok(groupRoute,{token})).groups.some(g=>g.group_id==='G1'),false);
  assert.equal(rows("SELECT COUNT(*) AS n FROM person_group_memberships WHERE group_id='G1'")[0].n,1);
  await ok(groupAdmin,{token:staff.rabbi,body:setting('G1',true)});
  // Staff notes remain intact even if an otherwise ordinary Group is enabled.
  await ok(groupAdmin,{token:staff.president,body:setting('G7',true)});
  const notesGroup=await ok(groupRoute,{token});
  assert.equal(notesGroup.groups.find(g=>g.group_id==='G7').protected,1);
  await status(save,{token,body:{...await draft(),operations:[{kind:'groups',expected:notesGroup.expected,selected:['G1','G3']}] }},403);
  assert.equal(rows("SELECT notes FROM person_group_memberships WHERE group_id='G7'")[0].notes,'Staff note');
  await ok(groupAdmin,{token:staff.president,body:setting('G7',false,true)});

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
  assert.equal(rows("SELECT * FROM change_history WHERE source='Directory'").length,1);
  // A cyclic ancestry detected after staging the writes must roll back both
  // the relationship and unrelated contact/person changes.
  // Introduce an intermediate relative so the new edge closes the cycle.
  sql.exec("INSERT INTO relationships VALUES('R-link1','P00001','P00003','parent','confirmed',NULL,NULL); INSERT INTO relationships VALUES('R-link2','P00003','P00002','parent','confirmed',NULL,NULL)");
  const graphDraft=await draft(),graphRelations=await ok(me+'?action=relationships',{token});
  await status(save,{token,body:{...graphDraft,values:{...graphDraft.values,display_name:'Cycle must not commit'},operations:[{...contactOp,value:'978-555-0102'},{...relationOp,expected:graphRelations.expected,otherId:'P00002',type:'child',notify:false,inHousehold:false}]}},409);
  assert.equal(rows("SELECT * FROM relationships WHERE person_id_1='P00002' AND person_id_2='P00001'").length,0);
  assert.equal(rows('SELECT display_name FROM persons WHERE person_id=?','P00001')[0].display_name,'Updated Fixture');
  assert.equal(rows("SELECT * FROM contact_methods WHERE method_type='phone'").length,1);
  assert.equal(rows("SELECT * FROM change_history WHERE source='Directory'").length,1);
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
  const audit=rows("SELECT after_json FROM change_history WHERE source='Directory' AND entity_id='P00001' ORDER BY rowid").at(-1);
  assert.ok(JSON.parse(audit.after_json).households.some(c=>c.household_id===selfHouse.household_id));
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
  const {token:otherToken}=await ok(login,{body:{email:'p00003@example.test',passcode:env.CONGREGATION_PASSWORD}});
  const otherMe=await ok(me,{token:otherToken});
  assert.deepEqual(otherMe.households.map(h=>h.household_id),['H2']);
  sql.exec("DELETE FROM household_members WHERE person_id='P00003'");
  const unassigned=await ok(me,{token:otherToken}),{public_portrait,...unassignedValues}=unassigned.person;
  await ok(save,{token:otherToken,body:{expected:unassigned.expected,values:unassignedValues,optedIn:0,operations:[address(null,'1 Fixture Street','Example, MA 00000')]}});
  assert.notEqual((await ok(me,{token:otherToken})).households[0].household_id,'H1');
  assert.deepEqual(rows("SELECT person_id FROM household_members WHERE household_id='H1'").map(x=>x.person_id),['P00002']);
  // Attach realistic source metadata and timestamps not exposed by the editor.
  sql.exec("CREATE TABLE source_files(source_id TEXT PRIMARY KEY); INSERT INTO source_files VALUES('SOURCE-1'); ALTER TABLE contact_methods ADD COLUMN source_id TEXT REFERENCES source_files; ALTER TABLE contact_methods ADD COLUMN household_id TEXT REFERENCES households; ALTER TABLE relationships ADD COLUMN source_fact_id TEXT; ALTER TABLE meldatho_subscriptions ADD COLUMN created_at TEXT DEFAULT '2026-01-01T00:00:00Z'");
  sql.prepare("INSERT INTO household_members VALUES(?, 'P00005','Household member')").run(selfHouse.household_id);
  sql.exec("INSERT INTO contact_methods(contact_id,person_id,method_type,value,normalized_value,review_status,source_id) VALUES('C-audit-source','P00001','phone','978-555-0123','9785550123','confirmed','SOURCE-1'); INSERT INTO relationships(relationship_id,person_id_1,person_id_2,relationship_type,status,relationship_label,reciprocal_label,source_fact_id) VALUES('R-audit-source','P00001','P00004','friend','confirmed','Family friend','Friend','FACT-1'); UPDATE meldatho_subscriptions SET relationship_choice='Friend',relationship_other='Longtime friend',created_at='2020-03-11T00:00:00Z' WHERE subscriber_person_id='P00001' AND memorial_person_id='P00004'");
  const getHistory=()=>rows("SELECT * FROM change_history WHERE entity_id='P00001' AND source='Directory' AND operation='update' ORDER BY rowid DESC")[0];
  const undo=(changeId,session=personSession)=>({changeId,personSession:session});
  const undoPath='/changes/undo';
  const allState=()=>JSON.stringify([
   rows("SELECT * FROM persons ORDER BY person_id"),
   rows("SELECT * FROM contact_methods ORDER BY contact_id"),
   rows("SELECT * FROM households ORDER BY household_id"),
   rows("SELECT * FROM household_members ORDER BY household_id,person_id"),
   rows("SELECT * FROM person_group_memberships ORDER BY membership_id"),
   rows("SELECT * FROM relationships ORDER BY relationship_id"),
   rows("SELECT * FROM meldatho_subscriptions ORDER BY subscriber_person_id,memorial_person_id"),
   rows("SELECT * FROM person_directory_preferences ORDER BY person_id")
  ]);
  const originalState=allState(),originalDraft=await draft(),originalRelations=await ok(me+'?action=relationships',{token}),originalGroups=await ok(groupRoute,{token});
  await ok(save,{token,body:{...originalDraft,values:{...originalDraft.values,display_name:'Comprehensive edit'},optedIn:0,operations:[
   address(selfHouse.household_id,'42 New Fixture Road','Example, MA 00000',true),
   {kind:'contact',operation:'remove',contactId:'C-audit-source'},
   {...contactOp,value:'978-555-0177'},
   {kind:'groups',expected:originalGroups.expected,selected:['G3']},
   {kind:'relationships',expected:originalRelations.expected,operation:'edit',relationshipId:'R-audit-source',type:'other',label:'New label',reciprocalLabel:'New inverse',notify:false}
  ]}});
  const combined=getHistory(),beforeCombined=JSON.parse(combined.before_json),afterCombined=JSON.parse(combined.after_json);
  assert.equal(combined.changed_by_person_id,'P00001');
  assert.equal(beforeCombined.contacts.find(c=>c.contact_id==='C-audit-source').source_id,'SOURCE-1');
  assert.equal(beforeCombined.relationships[0].source_fact_id,'FACT-1');
  assert.equal(beforeCombined.notifications[0].created_at,'2020-03-11T00:00:00Z');
  assert.equal(afterCombined.notifications.length,0);
  assert.equal(afterCombined.memberships.length,0);
  assert.equal(afterCombined.households.length,2);
  const savedState=allState(),changeCount=rows("SELECT change_id FROM change_history").length;
  await status(undoPath,{token:staff.board,body:undo(combined.change_id)},403);
  await status(undoPath,{body:{changeId:combined.change_id}},403);
  // Concurrent change to an associated household survives; the entire Undo is rejected.
  const movedId=afterCombined.households.find(h=>h.household_id!==selfHouse.household_id).household_id;
  batchState.beforeBatch=()=>sql.prepare("INSERT INTO household_members VALUES(?,'P00003',NULL)").run(movedId);
  await status(undoPath,{token:staff.rabbi,body:undo(combined.change_id)},409);
  assert.equal(rows("SELECT change_id FROM change_history").length,changeCount);
  sql.prepare("DELETE FROM household_members WHERE household_id=? AND person_id='P00003'").run(movedId);
  assert.equal(allState(),savedState);
  // Even an audit failure rolls back every restored row.
  sql.exec("CREATE TRIGGER reject_directory_undo BEFORE INSERT ON change_history WHEN NEW.operation='undo' BEGIN SELECT RAISE(ABORT,'synthetic audit rejection'); END");
  await status(undoPath,{token:staff.rabbi,body:undo(combined.change_id)},409);
  assert.equal(allState(),savedState);
  sql.exec("DROP TRIGGER reject_directory_undo");
  const restored=await ok(undoPath,{token:staff.secretary,body:undo(combined.change_id)});
  assert.equal(restored.verified,true);
  assert.equal(allState(),originalState,'Every original ID, association, source, timestamp and value restored exactly');
  const reversal=rows("SELECT * FROM change_history WHERE undo_of_change_id=?",combined.change_id)[0];
  assert.equal(reversal.changed_by_person_id,'P00002');assert.equal(reversal.changed_by_role,'secretary');
  assert.equal(reversal.before_json,combined.after_json);assert.equal(reversal.after_json,combined.before_json);
  await status(undoPath,{token:staff.rabbi,body:undo(combined.change_id)},409);
  await status(undoPath,{token:staff.rabbi,body:undo(reversal.change_id)},409);
  // No-op saves do not create history; newer active edits prevent old Undo.
  const count=()=>rows("SELECT change_id FROM change_history").length;
  const noOpCount=count();await ok(save,{token,body:await draft()});assert.equal(count(),noOpCount);
  const nameEdit=async name=>{const d=await draft();await ok(save,{token,body:{...d,values:{...d.values,display_name:name}}});return getHistory().change_id};
  const older=await nameEdit('First newer name'),newer=await nameEdit('Latest name');
  await status(undoPath,{token:staff.rabbi,body:undo(older)},409);
  await ok(undoPath,{token:staff.rabbi,body:undo(newer)});
  await ok(undoPath,{token:staff.rabbi,body:undo(older)});
  assert.equal(allState(),originalState);
  // Group policy reversal preserves membership rows and actual identified actor.
  const membershipsBefore=JSON.stringify(rows("SELECT * FROM person_group_memberships ORDER BY membership_id"));
  const policy1=(await ok(groupAdmin,{token:staff.rabbi,body:setting('G7',true)})).changeId;
  const policy2=(await ok(groupAdmin,{token:staff.rabbi,body:setting('G7',false,true)})).changeId;
  assert.equal(rows("SELECT changed_by_person_id FROM change_history WHERE change_id=?",policy1)[0].changed_by_person_id,'P00001');
  await status(undoPath,{token:staff.rabbi,body:undo(policy1)},409);
  sql.exec("UPDATE person_groups SET ordered=1 WHERE group_id='G7'");
  await status(undoPath,{token:staff.rabbi,body:undo(policy2)},409);
  sql.exec("UPDATE person_groups SET ordered=0 WHERE group_id='G7'");
  await ok(undoPath,{token:staff.rabbi,body:undo(policy2)});
  assert.equal(rows("SELECT self_enrollment FROM person_groups WHERE group_id='G7'")[0].self_enrollment,1);
  await ok(undoPath,{token:staff.rabbi,body:undo(policy1)});
  assert.equal(rows("SELECT self_enrollment FROM person_groups WHERE group_id='G7'")[0].self_enrollment,0);
  assert.equal(JSON.stringify(rows("SELECT * FROM person_group_memberships ORDER BY membership_id")),membershipsBefore);
  // Staff Changes listing must expose the Group and Directory entries, with Undo links.
  const changes=await ok('/changes?type=Group',{token:staff.rabbi});
  assert.ok(changes.entries.some(e=>e.change_id===policy1&&e.undone));
  await ok('/person-session?action=logout',{token,body:{}});
  await status(me,{token},401);
  assert.equal(rows("PRAGMA foreign_key_check").length,0);
 }finally{globalThis.fetch=previousFetch;sql.close()}
});

test('Directory saves work with D1 row keys in a different property order and no previous consent',async()=>{
 const {sql,env,db,rows}=createDirectoryFixture();
 try{
  sql.exec("DELETE FROM person_directory_preferences WHERE person_id='P00001'");
  sql.exec("UPDATE persons SET hebrew_given_name=NULL,public_biography=NULL WHERE person_id='P00001'");
  const originalPerson=rows("SELECT * FROM persons WHERE person_id='P00001'")[0];
  const order=row=>row&&Object.fromEntries(Object.entries(row).sort(([a],[b])=>a.localeCompare(b)));
  // D1 row object property ordering is not part of the SQL data contract.
  const wrap=stmt=>({...stmt,all:async()=>({results:(await stmt.all()).results.map(order)}),first:async()=>order(await stmt.first()),bind:(...args)=>wrap(stmt.bind(...args))});
  env.CTI_V2_DB={...db,prepare:q=>wrap(db.prepare(q))};
  const request=async(path,{token,body}={})=>worker.fetch(new Request('https://fixture.test'+path,{method:body?'POST':'GET',headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})}),env);
  const login=await request('/person-session',{body:{email:'p00001@example.test',passcode:env.CONGREGATION_PASSWORD}});
  assert.equal(login.status,200);
  const {token}=await login.json(),r=await (await request('/directory/me',{token})).json();
  assert.equal(r.consent,null);
  const {public_portrait,...values}=r.person;
  for(const k of ['hebrew_given_name','public_biography'])values[k]=''; // Blank fields are rendered as empty strings.
  const save=await request('/directory/me?action=save',{token,body:{expected:r.expected,values,optedIn:1,operations:[]}});
  assert.equal(save.status,200,await save.text());
  assert.equal(rows("SELECT opted_in FROM person_directory_preferences WHERE person_id='P00001'")[0].opted_in,1);
  assert.equal(rows("SELECT count(*) AS n FROM change_history WHERE entity_id='P00001' AND source='Directory'")[0].n,1);
  const people=await (await request('/directory/people',{token})).json();
  assert.ok(people.people.some(p=>p.display_name==='Fixture Owner'));
  assert.deepEqual(rows("SELECT * FROM persons WHERE person_id='P00001'")[0],originalPerson,'Consent-only save must not alter nullable Person fields');
  // A newly enabled group is included automatically, without a client allowlist.
  sql.exec("INSERT INTO person_groups(group_id,name,group_type,ordered,self_enrollment) VALUES('G-future','Future self-enrollment group','static',0,1)");
  const groups=await (await request('/directory/me?action=groups',{token})).json();
  assert.ok(groups.groups.some(g=>g.group_id==='G-future'));
  const relationships=await (await request('/directory/me?action=relationships',{token})).json();
  const fresh=await (await request('/directory/me',{token})).json();
  const second=await request('/directory/me?action=save',{token,body:{expected:fresh.expected,values,optedIn:1,operations:[
   {kind:'groups',expected:groups.expected,selected:['G-future']},
   {kind:'relationships',expected:relationships.expected,operation:'add',otherId:'P00004',type:'friend',label:'Family friend',reciprocalLabel:'Friend',notify:true}
  ]}});
  assert.equal(second.status,200,await second.text());
  assert.equal(rows("SELECT count(*) AS n FROM person_group_memberships WHERE person_id='P00001' AND group_id='G-future'")[0].n,1);
  assert.equal(rows("SELECT count(*) AS n FROM relationships WHERE person_id_1='P00001' AND person_id_2='P00004'")[0].n,1);

 }finally{sql.close()}
});

test('one member session works across Directory, Meldatho editing and preferences and revokes everywhere',async()=>{
 const {sql,env}=createDirectoryFixture();
 const request=(path,{token,body}={})=>worker.fetch(new Request('https://fixture.test'+path,{method:body===undefined?'GET':'POST',headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body!==undefined?{'Content-Type':'application/json'}:{})},...(body!==undefined?{body:JSON.stringify(body)}:{})}),env);
 try{
  sql.exec("INSERT INTO relationships VALUES('R1','P00001','P00004','friend','confirmed',NULL,NULL)");
  assert.equal((await request('/directory-session',{body:{email:'p00001@example.test',password:env.CONGREGATION_PASSWORD}})).status,401);
  assert.equal((await request('/person-session',{body:{email:'p00001@example.test',passcode:env.MELDADOS_PASSWORD}})).status,401);
  const login=await request('/person-session',{body:{email:'p00001@example.test',passcode:env.CONGREGATION_PASSWORD}});
  assert.equal(login.status,200);const {token,expiresIn}=await login.json();assert.equal(expiresIn,28800);
  const identity=await (await request('/person-session',{token})).json();assert.equal(identity.name,'Fixture Owner');
  assert.equal((await request('/directory/me',{token})).status,200);
  const edit=await request('/meldathos/update-request',{body:{personSession:token,action:'list'}});
  assert.equal(edit.status,200,await edit.clone().text());assert.deepEqual((await edit.json()).people.map(p=>p.id),['P00004']);
  assert.equal((await request('/meldathos/preferences',{body:{personSession:token}})).status,200);
  // A member's identity must never grant staff privileges.
  assert.equal((await request('/groups-editor',{token})).status,403);
  assert.equal((await request('/person-session?action=logout',{token,body:{}})).status,200);
  assert.equal((await request('/person-session',{token})).status,401);
  assert.equal((await request('/directory/me',{token})).status,401);
  assert.equal((await request('/meldathos/update-request',{body:{personSession:token,action:'list'}})).status,401);
  assert.equal((await request('/meldathos/preferences',{body:{personSession:token}})).status,401);
 }finally{sql.close()}
});

test('four privacy levels, new family members and confirmed history use the same guarded undo transaction',async()=>{
 const {sql,env,rows,batchState}=createDirectoryFixture();
 const request=(path,{token,body}={})=>worker.fetch(new Request('https://fixture.test'+path,{method:body===undefined?'GET':'POST',headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body!==undefined?{'Content-Type':'application/json'}:{})},body:body===undefined?undefined:JSON.stringify(body)}),env);
 const ok=async(path,opts)=>{const r=await request(path,opts);assert.equal(r.status,200,await r.clone().text());return r.json()};
 const status=async(path,opts,code)=>{const r=await request(path,opts);assert.equal(r.status,code,await r.text())};
 try{
  const {token}=await ok('/person-session',{body:{email:'p00001@example.test',passcode:env.CONGREGATION_PASSWORD}});
  const {token:staff}=await ok('/login',{body:{email:'p00001@example.test',password:env.ADMIN_PASSWORD}});
  const {token:other}=await ok('/person-session',{body:{email:'p00002@example.test',passcode:env.CONGREGATION_PASSWORD}});
  const me='/directory/me',save=me+'?action=save',people='/directory/people',profile=people+'?action=profile&id=P00001';
  const draft=async(privacy)=>{const r=await ok(me,{token});const {public_portrait,...values}=r.person;return {expected:r.expected,values,optedIn:privacy??r.consent?.opted_in??0,operations:[]}};
  const select=async n=>ok(save,{token,body:await draft(n)});
  await status(profile,{},401);
  await status(profile,{token:other},404);
  for(const n of [0,1,2,3]){
   await select(n);const l=await ok(people,{token:other}),p=l.people.find(p=>p.person_id==='P00001');
   if(n===0){assert.equal(p,undefined);await status(profile,{token:other},404);continue}
   assert.equal(p.privacy_level,n);assert.equal(p.email,n===1?'P00001@example.test':null);
   if(n===1){await status(profile,{token:other},404);continue}
   const d=(await ok(profile,{token:other})).person;
   if(n===2){assert.equal(d.contacts,undefined);assert.equal(d.address,undefined)}
   else {assert.ok(d.contacts.some(c=>c.method_type==='email'));assert.equal(d.address.street_address,'1 Fixture Street')}
  }
  await status(save,{token,body:await draft(4)},400);
  await status(save,{token,body:await draft(true)},400);
  await select(0);await status(profile,{token:other},404);
  const rel=()=>ok(me+'?action=relationships',{token});
  const family=async(givenName,familyName,inHousehold)=>({kind:'relationships',expected:(await rel()).expected,operation:'create',givenName,familyName,inHousehold,type:'parent',label:'Son',reciprocalLabel:'Parent',notify:false});
  const before=await draft(),child=await family('New','Child',true),outside=await family('Other','Child',false);
  await status(save,{token,body:{...before,operations:[await family('Fixture','Private',true)]}},409);
  // Commit rejection cannot leave a Person, relationship or household link behind.
  sql.exec("CREATE TRIGGER reject_family BEFORE INSERT ON relationships WHEN NEW.relationship_label='Son' BEGIN SELECT RAISE(ABORT,'test family failure'); END");
  await status(save,{token,body:{...before,operations:[child]}},409);
  assert.equal(rows("SELECT count(*) AS n FROM persons WHERE display_name='New Child'")[0].n,0);
  sql.exec("DROP TRIGGER reject_family");
  await ok(save,{token,body:{...before,operations:[child,outside]}});
  const newPerson=rows("SELECT person_id,membership_status FROM persons WHERE display_name='New Child'")[0],outsidePerson=rows("SELECT person_id,membership_status FROM persons WHERE display_name='Other Child'")[0];
  assert.equal(newPerson.membership_status,'Current');assert.equal(outsidePerson.membership_status,'Associate');
  assert.equal(rows('SELECT household_id FROM household_members WHERE person_id=?',newPerson.person_id)[0].household_id,'H1');
  assert.equal(rows('SELECT household_id FROM household_members WHERE person_id=?',outsidePerson.person_id).length,0);
  assert.equal(rows('SELECT opted_in FROM person_directory_preferences WHERE person_id=?',newPerson.person_id).length,0);
  const history=rows("SELECT * FROM change_history WHERE source='Directory' ORDER BY rowid DESC LIMIT 1")[0];
  assert.equal(JSON.parse(history.before_json).familyPersons.length,0);
  assert.equal(JSON.parse(history.after_json).familyPersons.length,2);
  const body={changeId:history.change_id,personSession:token};
  await status('/changes/confirm',{token,body},403);
  await status('/changes/confirm',{body:{changeId:history.change_id}},403);
  const confirmed=await ok('/changes/confirm',{token:staff,body});
  assert.equal(confirmed.confirmed_by_person_id,'P00001');
  assert.equal((await ok('/changes/confirm',{token:staff,body:{...body,personSession:other}})).confirmed_by_person_id,'P00001');
  assert.ok(!(await ok('/changes',{token:staff})).entries.some(e=>e.change_id===history.change_id));
  assert.ok((await ok('/changes?review=confirmed',{token:staff})).entries.some(e=>e.change_id===history.change_id&&e.confirmed_by_person_id==='P00001'));
  assert.ok((await ok('/changes?review=all',{token:staff})).entries.some(e=>e.change_id===history.change_id));
  await ok('/changes/undo',{token:staff,body});
  assert.equal(rows('SELECT person_id FROM persons WHERE person_id IN (?,?)',newPerson.person_id,outsidePerson.person_id).length,0);
  assert.equal(rows('PRAGMA foreign_key_check').length,0);
  // Existing member is never reclassified to Associate.
  const snapshot=await rel();
  await ok(save,{token,body:{...await draft(),operations:[{kind:'relationships',expected:snapshot.expected,operation:'add',otherId:'P00002',type:'sibling',label:'Sibling',reciprocalLabel:'Sibling',notify:false,inHousehold:false}]}});
  assert.equal(rows("SELECT membership_status FROM persons WHERE person_id='P00002'")[0].membership_status,'Current');
 }finally{sql.close()}
});


test('privacy schema conversion preserves identities and records legacy consent without expanding disclosure',()=>{
 const {sql,rows}=createDirectoryFixture();
 try{
  sql.exec("DROP TABLE person_directory_preferences; CREATE TABLE person_directory_preferences(person_id TEXT PRIMARY KEY REFERENCES persons(person_id),opted_in INTEGER NOT NULL DEFAULT 0 CHECK(opted_in IN (0,1)),consent_at TEXT); INSERT INTO person_directory_preferences VALUES('P00001',1,'2026-12-01T00:00:00Z'),('P00002',0,NULL)");
  assert.throws(()=>sql.exec("UPDATE person_directory_preferences SET opted_in=3 WHERE person_id='P00001'"));
  sql.exec(readFileSync(new URL('../cloudflare/directory-privacy-levels.sql',import.meta.url),'utf8'));
  assert.deepEqual(rows('SELECT opted_in FROM person_directory_preferences ORDER BY person_id').map(r=>r.opted_in),[0,0]);
  assert.equal(rows("SELECT count(*) AS n FROM change_history WHERE source='Directory Privacy Migration'")[0].n,1);
  assert.equal(JSON.parse(rows("SELECT before_json FROM change_history WHERE source='Directory Privacy Migration'")[0].before_json).consent_at,'2026-12-01T00:00:00Z');
  sql.exec("UPDATE person_directory_preferences SET opted_in=3 WHERE person_id='P00001'");
  assert.throws(()=>sql.exec("UPDATE person_directory_preferences SET opted_in=-1 WHERE person_id='P00001'"));
  assert.equal(rows('PRAGMA foreign_key_check').length,0);
 }finally{sql.close()}
});
