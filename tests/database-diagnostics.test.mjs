import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {databaseDiagnostics} from '../cloudflare/database-diagnostics.js';
function fixture(){
 const sqlite=new DatabaseSync(':memory:');
 sqlite.exec(`CREATE TABLE persons(person_id TEXT PRIMARY KEY,display_name TEXT);
 CREATE TABLE contact_methods(person_id TEXT,value TEXT);
 CREATE TABLE relationships(person_id_1 TEXT,person_id_2 TEXT);
 CREATE TABLE person_groups(group_id TEXT PRIMARY KEY);
 CREATE TABLE person_group_memberships(person_id TEXT,group_id TEXT);
 CREATE TABLE households(household_id TEXT PRIMARY KEY);
 CREATE TABLE household_members(person_id TEXT,household_id TEXT);
 CREATE TABLE change_history(change_id TEXT PRIMARY KEY);
 INSERT INTO persons VALUES('P00001','Fixture Private Name');
 INSERT INTO person_groups VALUES('G1');
 INSERT INTO person_group_memberships VALUES('P00001','G1');
 INSERT INTO contact_methods VALUES('P00001','fixture@example.invalid');
 INSERT INTO households VALUES('H1');
 INSERT INTO household_members VALUES('P00001','H1');`);
 const db={prepare(sql){assert.match(sql,/^(SELECT|PRAGMA (?:foreign_key_check|quick_check)$)/i);const s=sqlite.prepare(sql);return {first:async()=>s.get(),all:async()=>({results:s.all()})}}};
 return {sqlite,db};
}
test('Clean canonical database returns only aggregate data',async()=>{
 const {sqlite,db}=fixture();
 try{const r=await databaseDiagnostics(db);assert.equal(r.ok,true);assert.equal(r.readOnly,true);assert.equal(r.counts.find(c=>c.table==='persons').count,1);assert.ok(r.checks.every(c=>c.status==='pass'));assert.doesNotMatch(JSON.stringify(r),/Fixture Private Name|fixture@example.invalid|P00001/)}finally{sqlite.close()}
});
test('Corruption indicators and missing tables fail closed without changing records',async()=>{
 const {sqlite,db}=fixture();
 try{sqlite.exec("INSERT INTO persons VALUES('BAD',''); INSERT INTO contact_methods VALUES('MISSING','private'); INSERT INTO relationships VALUES('P00001','P00001'); INSERT INTO household_members VALUES('P00001','H2'); DROP TABLE change_history;");
 const r=await databaseDiagnostics(db);assert.equal(r.ok,false);assert.equal(r.checks.find(c=>c.key==='invalidPersonIds').count,1);assert.equal(r.checks.find(c=>c.key==='missingNames').count,1);assert.equal(r.checks.find(c=>c.key==='orphanContacts').count,1);assert.equal(r.checks.find(c=>c.key==='selfRelationships').count,1);assert.equal(r.checks.find(c=>c.key==='multipleHouseholds').count,1);assert.equal(r.counts.find(c=>c.table==='change_history').status,'missing');assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM persons').get().n,2)}finally{sqlite.close()}
});
test('Unavailable integrity checks are never reported as passed',async()=>{
 const {sqlite,db}=fixture();
 try{const blocked={prepare(sql){if(sql.startsWith('PRAGMA'))throw Error('Unavailable');return db.prepare(sql)}};const r=await databaseDiagnostics(blocked);assert.equal(r.ok,false);assert.equal(r.checks.find(c=>c.key==='quickCheck').status,'unavailable');assert.equal(r.checks.find(c=>c.key==='foreignKeys').status,'unavailable')}finally{sqlite.close()}
});
