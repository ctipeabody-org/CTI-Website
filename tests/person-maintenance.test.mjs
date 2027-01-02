import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {personMaintenance,providerAddressReview} from '../cloudflare/person-maintenance.js';
function fixture(){
 const sqlite=new DatabaseSync(':memory:');
 sqlite.exec(`CREATE TABLE persons(person_id TEXT PRIMARY KEY,display_name TEXT,membership_status TEXT,life_status TEXT);
 CREATE TABLE contact_methods(person_id TEXT,method_type TEXT,value TEXT);
 CREATE TABLE household_members(person_id TEXT,household_id TEXT);
 CREATE TABLE relationships(person_id_1 TEXT,person_id_2 TEXT);
 CREATE TABLE comm_delivery_history(delivery_id TEXT PRIMARY KEY,recipient TEXT);
 CREATE TABLE comm_provider_outcomes(delivery_id TEXT,last_event TEXT);
 INSERT INTO persons VALUES ('P00001','Fixture Name','Current','living'),('P00002',' fixture  name ','Former','living'),('P00003','Other','Current','living'),('P00004','Memorial','Current','deceased'),('BAD','',NULL,'living');
 INSERT INTO contact_methods VALUES('P00001','email',' shared@example.invalid '),('P00002','email','Shared@example.invalid');
 INSERT INTO household_members VALUES('P00001','H1'),('P00001','H2');
 INSERT INTO relationships VALUES('P00001','P00001');
 INSERT INTO comm_delivery_history VALUES('one','Shared@example.invalid'),('two','shared@example.invalid'),('three','unlinked@example.invalid'),('four','good@example.invalid');
 INSERT INTO comm_provider_outcomes VALUES('one','bounced'),('two','complained'),('three','bounced'),('four','delivered');`);
 return {sqlite,db:{prepare(sql){assert.match(sql,/^(SELECT|WITH)/);const s=sqlite.prepare(sql);return {all:async()=>({results:s.all()})}}}};
}
test('Review reports candidates without modifying any Person or disclosing email values',async()=>{
 const {sqlite,db}=fixture();try{const r=await personMaintenance(db);assert.equal(r.reviewed,5);assert.equal(r.readOnly,true);assert.equal(r.duplicateNames.length,1);assert.equal(r.duplicateNames[0].length,2);assert.deepEqual(r.missingEmail.map(x=>x.personId),['P00003']);assert.equal(r.invalidIds[0].personId,'BAD');assert.equal(r.missingNames.length,1);assert.equal(r.multipleHouseholds[0].personId,'P00001');assert.equal(r.selfRelationships[0].personId,'P00001');assert.doesNotMatch(JSON.stringify(r),/shared@example/);assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM persons').get().n,5)}finally{sqlite.close()}
});
test('Provider review groups normalized addresses, preserves both kinds of evidence and identifies existing contact records',async()=>{
 const {sqlite,db}=fixture();try{const r=await providerAddressReview(db);assert.equal(r.readOnly,true);assert.equal(r.rows.length,2);assert.equal(r.rows[0].email,'shared@example.invalid');assert.equal(r.rows[0].reason,'Bounced / Complained');assert.deepEqual(r.rows[0].people.map(x=>x.personId),['P00001','P00002']);assert.equal(r.rows[1].people.length,0);assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM comm_provider_outcomes').get().n,4)}finally{sqlite.close()}
});
