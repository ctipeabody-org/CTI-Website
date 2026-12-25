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
