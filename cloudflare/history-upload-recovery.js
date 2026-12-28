import {requireHistoryActor} from './history-editor-auth.js';
const validKey=k=>typeof k==='string'&&/^[a-f0-9-]{36}$/i.test(k);
const parse=r=>r?{...r,payload:JSON.parse(r.payload_json)}:null;
export async function recoveryByKey(db,actor,type,key){
 requireHistoryActor(actor);if(!validKey(key))throw Error('Invalid upload key');
 return parse(await db.prepare('SELECT * FROM history_upload_recovery WHERE actor_person_id=? AND upload_type=? AND client_key=?').bind(actor.personId,type,key).first());
}
export async function recoveryByTicket(db,actor,type,ticket){
 requireHistoryActor(actor);if(!validKey(ticket))throw Error('Invalid upload ticket');
 // A ticket is not authentication; every lookup is bound to its original actor.
 const installed=await db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='history_upload_recovery'").bind().first();
 if(!installed)return null;
 return parse(await db.prepare('SELECT * FROM history_upload_recovery WHERE ticket=? AND actor_person_id=? AND upload_type=?').bind(ticket,actor.personId,type).first());
}
export async function reserveRecovery(db,actor,type,key,ticket,payload){
 const path=(payload.original||payload.enhanced).path;
 await db.prepare("INSERT INTO history_upload_recovery(ticket,client_key,actor_person_id,upload_type,item_id,asset_path,payload_json) VALUES(?,?,?,?,?,?,?) ON CONFLICT DO NOTHING").bind(ticket,key,actor.personId,type,payload.id,path,JSON.stringify(payload)).run();
 const entry=await recoveryByKey(db,actor,type,key);
 if(!entry)throw Error('Upload reservation conflict; retry');
 return entry;
}
export function completeRecovery(db,entry,auditId){
 return entry?[db.prepare("UPDATE history_upload_recovery SET state='complete' WHERE ticket=? AND state='pending' AND EXISTS(SELECT 1 FROM change_history WHERE change_id=?)").bind(entry.ticket,auditId)]:[];
}
export async function recoveryList(db,actor){
 requireHistoryActor(actor);
 const rows=(await db.prepare("SELECT r.ticket,r.client_key,r.upload_type,r.item_id,r.payload_json,r.state,r.created_at,a.state AS asset_state FROM history_upload_recovery r LEFT JOIN history_private_assets a ON a.path=r.asset_path WHERE r.actor_person_id=? AND r.state='pending' ORDER BY r.created_at DESC LIMIT 100").bind(actor.personId).all()).results;
 return rows.map(({payload_json,...r})=>{const p=JSON.parse(payload_json);return {...r,title:p.title||p.id,item_type:p.item_type||null,archive_id:p.archive_id||null}});
}
export async function detachRecoveryArchive(db,actor,ticket){
 const r=await recoveryByTicket(db,actor,'original',ticket);
 if(!r||r.state!=='pending')throw Error('Pending original unavailable');
 const payload={...r.payload,archive_id:null};
 const changed=await db.prepare("UPDATE history_upload_recovery SET payload_json=? WHERE ticket=? AND actor_person_id=? AND state='pending' AND payload_json=?").bind(JSON.stringify(payload),ticket,actor.personId,r.payload_json).run();
 if(changed.meta.changes!==1)throw Error('Upload changed; reload');
 return {verified:true};
}
export async function resumeUpload(db,actor,type,ticket,storage){
 const r=await recoveryByTicket(db,actor,type,ticket);
 if(!r)throw Error('Upload unavailable');
 if(r.state==='complete')return {completed:true,item_id:r.item_id};
 const file=r.payload.original||r.payload.enhanced;
 const verified=await storage.readVerified(file.path,file.sha256);
 if(verified.length!==file.size_bytes)throw Error('Stored upload differs');
 return {ticket:r.ticket,item_id:r.item_id,path:file.path,sha256:file.sha256,verified};
}
