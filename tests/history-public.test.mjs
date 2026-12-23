import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {readHistory} from '../cloudflare/history-public.js';
test('public history visibility, order and asset selection without changing source records',async()=>{
 const sql=new DatabaseSync(':memory:');
 sql.exec('CREATE TABLE persons(person_id TEXT PRIMARY KEY)');
 sql.exec(readFileSync(new URL('../cloudflare/operational-v2-items.sql',import.meta.url),'utf8'));
 sql.exec(readFileSync(new URL('../cloudflare/history-archive-fields.sql',import.meta.url),'utf8'));
 sql.exec(`INSERT INTO items(item_id,title,item_type,publication_status) VALUES
 ('ID000001','Shared','Photograph','published'),('ID000002','Standalone','Photograph','published'),
 ('ID000003','Hidden','Photograph','published'),('ID000004','Draft','Photograph','draft');
 INSERT INTO item_collections(collection_id,collection_type,title,publication_status,appear_on_timeline,cover_item_id,key_item_id) VALUES
 ('COL1','archive','Public archive','published',1,'ID000001','ID000001'),
 ('COL2','album','Private album','draft',0,NULL,NULL),
 ('COL3','album','Public album','published',0,'ID000001',NULL);
 INSERT INTO item_collection_memberships(collection_id,item_id,display_order) VALUES
 ('COL1','ID000001',2),('COL1','ID000004',1),('COL2','ID000003',1),('COL3','ID000001',1);
 INSERT INTO item_files(file_id,item_id,role,sequence,github_path,verification_status,width,height) VALUES
 ('F1','ID000001','thumbnail',1,'assets/old.jpg','verified',1200,800),
 ('F2','ID000001','thumbnail',2,'assets/new.jpg','verified',800,600),
 ('F3','ID000004','original',1,'assets/private.jpg','verified',NULL,NULL);`);
 const db={prepare(query){return {async all(){return {results:sql.prepare(query).all()}}}}};
 const before=sql.prepare('SELECT * FROM items ORDER BY item_id').all();
 const data=await readHistory(db);
 assert.deepEqual(data.archives.map(a=>a.archive_id).sort(),['COL1','COL3']);
 assert.deepEqual(data.items.map(i=>i.item_id).sort(),['ID000001','ID000002']);
 assert.equal(data.items.find(i=>i.item_id==='ID000002').standalone,true);
 const shared=data.items.find(i=>i.item_id==='ID000001');
 assert.equal(shared.standalone,false);
 assert.equal(shared.files[0].github_path,'assets/new.jpg');
 assert.equal(data.memberships.length,2);
 assert.equal(data.archives.find(a=>a.archive_id==='COL1').key_item_id,'ID000001');
 assert.deepEqual(sql.prepare('SELECT * FROM items ORDER BY item_id').all(),before);
 sql.close();
});
