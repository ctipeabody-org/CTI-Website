import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';
import assert from 'node:assert/strict';
import {beginHistoryIntake,finishHistoryIntake} from '../cloudflare/history-staged-intake.js';
const actor={personId:'P123',role:'congregant'};
const image=Uint8Array.from([255,216,255,192,0,8,8,2,88,3,32,1,255,217]);
function fixture(){
 const events=[],map=new Map(),files=new Map();
 const kv={get:async(k,type)=>type==='json'?JSON.parse(map.get(k)||'null'):map.get(k),put:async(k,v)=>map.set(k,v),delete:async k=>map.delete(k)};
 const db={prepare(sql){return {bind(){return {first:async()=>null}}}},batch:async()=>{events.push('database');throw Error('database boundary')}};
 const storage={async putImmutable(path,bytes){events.push('put:'+path.split('/')[1]);files.set(path,bytes)},async readVerified(path){events.push('read:'+path.split('/')[1]);return files.get(path)}};
 return {db,kv,storage,events};
}
test('original is uploaded and read back before any thumbnail or database mutation',async()=>{
 const f=fixture(),r=await beginHistoryIntake(f.db,f.kv,actor,{title:'Photo',item_type:'photograph'},image,f.storage);
 assert.deepEqual(f.events,['put:originals','read:originals']);
 assert.deepEqual(r.verified,image);
 await assert.rejects(finishHistoryIntake(f.db,f.kv,actor,r.ticket,image,f.storage),/database boundary/);
 assert.deepEqual(f.events,['put:originals','read:originals','read:originals','put:thumbnails','read:thumbnails','database']);
});
test('wrong thumbnail dimensions prevent database mutation',async()=>{
 const f=fixture(),r=await beginHistoryIntake(f.db,f.kv,actor,{title:'Photo',item_type:'photograph'},image,f.storage);
 const bad=image.slice();bad[8]=1;
 await assert.rejects(finishHistoryIntake(f.db,f.kv,actor,r.ticket,bad,f.storage),/dimensions/);
 assert.ok(!f.events.includes('database'));assert.ok(!f.events.includes('put:thumbnails'));
});
test('original readback failure stops intake',async()=>{
 const f=fixture();f.storage.readVerified=async()=>{throw Error('readback failed')};
 await assert.rejects(beginHistoryIntake(f.db,f.kv,actor,{title:'Photo',item_type:'photograph'},image,f.storage),/readback failed/);
 assert.ok(!f.events.includes('database'));
});

test('verified files commit canonical Item, audit and Album association in a real SQLite transaction',async()=>{
 const sql=new DatabaseSync(':memory:');
 sql.exec(`
 PRAGMA foreign_keys=ON;
 CREATE TABLE persons(person_id TEXT PRIMARY KEY,display_name TEXT,public_portrait TEXT);
 INSERT INTO persons(person_id,display_name) VALUES('P123','Test');
 CREATE TABLE items(item_id TEXT PRIMARY KEY,title TEXT,item_type TEXT,publication_status TEXT,creator_person_id TEXT REFERENCES persons,intake_status TEXT DEFAULT 'incomplete');
 CREATE TABLE item_files(item_id TEXT REFERENCES items,role TEXT,sequence INTEGER,github_path TEXT,source_path TEXT,sha256 TEXT,size_bytes INTEGER,width INTEGER,height INTEGER,verification_status TEXT,PRIMARY KEY(item_id,role,sequence));
 CREATE TABLE item_collections(collection_id TEXT PRIMARY KEY,obituary_person_id TEXT,presentation_type TEXT,title TEXT,description TEXT,date_label TEXT,cover_item_id TEXT,key_item_id TEXT,publication_status TEXT,appear_on_timeline INTEGER,cover_person_id TEXT);
 INSERT INTO item_collections(collection_id,presentation_type,title,description,date_label,cover_item_id,key_item_id,publication_status,appear_on_timeline) VALUES('CTI-TEST','album','Test album',NULL,NULL,NULL,NULL,'draft',0);
 CREATE TABLE archive_creators(collection_id TEXT,person_id TEXT,created_at TEXT);
 INSERT INTO archive_creators VALUES('CTI-TEST','P123','2026-12-25');
 CREATE TABLE item_persons(item_id TEXT,person_id TEXT);
 CREATE TABLE item_collection_memberships(collection_id TEXT REFERENCES item_collections,item_id TEXT REFERENCES items,display_order INTEGER,notes TEXT,PRIMARY KEY(collection_id,item_id));
 CREATE TABLE change_history(change_id TEXT PRIMARY KEY,entity_type TEXT,entity_id TEXT,changed_by_person_id TEXT,before_json TEXT,after_json TEXT,operation TEXT,changed_by_role TEXT,source TEXT,summary TEXT);
 CREATE TRIGGER complete_guard BEFORE UPDATE OF intake_status ON items WHEN NEW.intake_status='complete' AND (NOT EXISTS(SELECT 1 FROM item_files WHERE item_id=NEW.item_id AND role='original' AND verification_status='verified') OR NOT EXISTS(SELECT 1 FROM item_files WHERE item_id=NEW.item_id AND role='thumbnail' AND ((width=800 AND height=600) OR (width=600 AND height=800)) AND verification_status='verified')) BEGIN SELECT RAISE(ABORT,'Incomplete files'); END;
 `);
 let race=null;
 const db={prepare:q=>{const bind=(...args)=>({first:async()=>sql.prepare(q).get(...args),all:async()=>({results:sql.prepare(q).all(...args)}),execute:()=>sql.prepare(q).run(...args)});return {...bind(),bind}},batch:async ss=>{if(race){race();race=null}sql.exec('BEGIN');try{const r=ss.map(s=>s.execute());sql.exec('COMMIT');return r}catch(e){sql.exec('ROLLBACK');throw e}}};
 const f=fixture();
 const r=await beginHistoryIntake(db,f.kv,actor,{title:'Photo',item_type:'photograph',archive_id:'CTI-TEST'},image,f.storage);
 assert.equal(sql.prepare('SELECT count(*) n FROM items').get().n,0);
 const portrait=image.slice(); portrait[7]=3;portrait[8]=32;portrait[9]=2;portrait[10]=88;
 const done=await finishHistoryIntake(db,f.kv,actor,r.ticket,portrait,f.storage);
 assert.equal(done.files.find(f=>f.role==='thumbnail').width,600);
 assert.equal(done.files.find(f=>f.role==='thumbnail').height,800);
 assert.equal(done.item.intake_status,'complete');assert.equal(done.files.length,2);
 assert.equal(sql.prepare('SELECT item_id FROM item_collection_memberships').get().item_id,r.item_id);
 assert.equal(sql.prepare('SELECT count(*) n FROM change_history').get().n,1);
 const second=await beginHistoryIntake(db,f.kv,actor,{title:'Photo 2',item_type:'photograph',archive_id:'CTI-TEST'},image,f.storage);
 race=()=>sql.exec("UPDATE item_collections SET publication_status='published' WHERE collection_id='CTI-TEST'");
 await assert.rejects(()=>finishHistoryIntake(db,f.kv,actor,second.ticket,image,f.storage),/reload/);
 assert.equal(sql.prepare('SELECT count(*) n FROM items').get().n,1);
 assert.equal(sql.prepare('SELECT count(*) n FROM item_collection_memberships').get().n,1);
 assert.equal(sql.prepare('SELECT count(*) n FROM change_history').get().n,1);

 sql.close();
});

