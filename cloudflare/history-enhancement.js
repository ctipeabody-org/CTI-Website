import {recoveryByKey,recoveryByTicket,reserveRecovery,completeRecovery} from './history-upload-recovery.js';
import {historyAdmin} from './history-editor-auth.js';
import {readEditableItem} from './history-item-editor.js';
import {inspectHistoryFile,jpegDimensions} from './history-file-intake.js';

async function editable(db,actor,id){
 const item=await readEditableItem(db,actor,id);
 if(!historyAdmin(actor)&&item.publication_status!=='draft')throw Error('Published changes require administrative review');
 return item;
}
const fileRows=async(db,id)=>(await db.prepare("SELECT role,sequence,revision,github_path,sha256,size_bytes,width,height,verification_status FROM item_files WHERE item_id=? AND role IN ('original','enhanced','thumbnail') ORDER BY role,sequence,revision").bind(id).all()).results;
export async function enhancementStatus(db,actor,id){
 const item=await readEditableItem(db,actor,id),files=await fileRows(db,id);
 const installed=await db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='history_withdrawn_derivatives'").bind().first();
 const withdrawn=installed?(await db.prepare('SELECT github_path FROM history_withdrawn_derivatives WHERE item_id=?').bind(id).all()).results.map(f=>f.github_path):[];
 return {files:files.map(f=>({...f,withdrawn:withdrawn.includes(f.github_path)})),editable:(historyAdmin(actor)||item.publication_status==='draft')&&files.filter(f=>f.role==='original'&&f.verification_status==='verified').length===1};
}
export async function beginEnhancement(db,kv,actor,id,bytes,storage,key=null){
 const item=await editable(db,actor,id),before=await fileRows(db,id);
 if(before.filter(f=>f.role==='original'&&f.verification_status==='verified').length!==1)throw Error('A single verified original is required; multi-source selection is not automated');
 const enhanced=await inspectHistoryFile(bytes,'enhanced');
 if(key){
  const r=await recoveryByKey(db,actor,'enhancement',key);
  if(r){
   if(r.item_id!==id||r.payload.enhanced.sha256!==enhanced.sha256)throw Error('Reselected enhancement differs');
   if(r.state==='complete')return {completed:true,item_id:id};
   const f=r.payload.enhanced;
   await storage.putImmutable(f.path,bytes,f.sha256);const verified=await storage.readVerified(f.path,f.sha256);
   return {ticket:r.ticket,path:f.path,sha256:f.sha256,verified};
  }
 }
 const max=before.reduce((n,f)=>Math.max(n,Number(f.revision)||0),0);
 let revision=max+1;
 // Do not reuse an abandoned private version or overwrite any historical bytes.
 while(await db.prepare("SELECT 1 FROM history_private_assets WHERE path LIKE ? OR path LIKE ? LIMIT 1").bind('assets/enhanced/'+id+'-ENH-'+revision+'.%','assets/thumbnails/'+id+'-THM-'+revision+'.%').first()||(key&&await db.prepare("SELECT 1 FROM history_upload_recovery WHERE asset_path LIKE ? LIMIT 1").bind('assets/enhanced/'+id+'-ENH-'+revision+'.%').first())){
  if(++revision>max+200)throw Error('Too many reserved versions');
 }
 let path='assets/enhanced/'+id+'-ENH-'+revision+'.'+enhanced.extension,ticket=crypto.randomUUID(),payload={id,actor:actor.personId,publication_status:item.publication_status,creator_person_id:item.creator_person_id,before,revision,enhanced:{...enhanced,path}};
 if(key){
  const r=await reserveRecovery(db,actor,'enhancement',key,ticket,payload);
  if(r.item_id!==id||r.payload.enhanced.sha256!==enhanced.sha256)throw Error('Enhancement reservation differs');
  if(r.state==='complete')return {completed:true,item_id:id};
  payload=r.payload;ticket=r.ticket;path=payload.enhanced.path;
 }
 await storage.putImmutable(path,bytes,enhanced.sha256);
 const verified=await storage.readVerified(path,enhanced.sha256);
 if(verified.length!==enhanced.size_bytes)throw Error('Enhanced file size differs');
 await kv.put('history-enhancement:'+ticket,JSON.stringify(payload),{expirationTtl:86400});
 return {ticket,path,sha256:enhanced.sha256,verified};
}
export async function finishEnhancement(db,kv,actor,ticket,thumbnail,storage){
 const recovery=await recoveryByTicket(db,actor,'enhancement',ticket);
 if(recovery?.state==='complete'){
  const item=await readEditableItem(db,actor,recovery.item_id),files=await fileRows(db,recovery.item_id);
  if(!files.some(f=>f.github_path===recovery.payload.enhanced.path&&f.sha256===recovery.payload.enhanced.sha256))throw Error('Completed enhancement readback differs');
  return {item_id:item.item_id,publication_status:item.publication_status,files};
 }
 const t=recovery?.payload||await kv.get('history-enhancement:'+ticket,'json');
 if(!t||t.actor!==actor.personId)throw Error('Enhancement ticket expired or access denied');
 const item=await editable(db,actor,t.id);
 if(item.publication_status!==t.publication_status||item.creator_person_id!==t.creator_person_id||JSON.stringify(await fileRows(db,t.id))!==JSON.stringify(t.before))throw Error('Item files changed; reload before saving');
 const enhanced=await storage.readVerified(t.enhanced.path,t.enhanced.sha256);
 if(enhanced.length!==t.enhanced.size_bytes)throw Error('Enhanced file verification failed');
 const path='assets/thumbnails/'+t.id+'-THM-'+t.revision+'.jpg';
 if(recovery&&storage.readExisting){const prior=await storage.readExisting(path);if(prior)thumbnail=prior}
 const thumb=await inspectHistoryFile(thumbnail,'thumbnail'),dim=jpegDimensions(thumbnail);
 if(!((dim.width===800&&dim.height===600)||(dim.width===600&&dim.height===800)))throw Error('Thumbnail dimensions invalid');
 await storage.putImmutable(path,thumbnail,thumb.sha256);
 const checked=await storage.readVerified(path,thumb.sha256),actual=jpegDimensions(checked);
 if(checked.length!==thumb.size_bytes||actual.width!==dim.width||actual.height!==dim.height)throw Error('Thumbnail verification failed');
 const files=[{...t.enhanced,width:null,height:null},{...thumb,path,...actual}],auditId=crypto.randomUUID(),before=JSON.stringify(t.before);
 const fkeys=['role','sequence','revision','github_path','sha256','size_bytes','width','height','verification_status'];
 const match="(SELECT count(*) FROM item_files WHERE item_id=items.item_id AND role IN ('original','enhanced','thumbnail'))=json_array_length(?) AND NOT EXISTS(SELECT 1 FROM item_files f WHERE f.item_id=items.item_id AND f.role IN ('original','enhanced','thumbnail') AND NOT EXISTS(SELECT 1 FROM json_each(?) j WHERE "+fkeys.map(k=>"json_extract(j.value,'$."+k+"') IS f."+k).join(' AND ')+"))";
 const permissions=historyAdmin(actor)?'1':"publication_status='draft' AND creator_person_id=?";
 const audit=db.prepare("INSERT INTO change_history(change_id,entity_type,entity_id,changed_by_person_id,before_json,after_json,operation,changed_by_role,source,summary) SELECT ?,'item_files',item_id,?,?,?,'update',?,'history-editor','Add verified enhanced Item and regenerated thumbnail' FROM items WHERE item_id=? AND publication_status IS ? AND creator_person_id IS ? AND "+permissions+" AND "+match).bind(auditId,actor.personId,before,JSON.stringify({previous:t.before,new_files:files,revision:t.revision}),actor.role||'congregant',t.id,t.publication_status,t.creator_person_id,...(historyAdmin(actor)?[]:[actor.personId]),before,before);
 const writes=files.map(f=>db.prepare("INSERT INTO item_files(item_id,role,sequence,revision,github_path,source_path,sha256,size_bytes,width,height,verification_status) SELECT ?,?,1,?,?,?,?,?,?,?,'verified' WHERE EXISTS(SELECT 1 FROM change_history WHERE change_id=?)").bind(t.id,f.role,t.revision,f.path,f.path,f.sha256,f.size_bytes,f.width,f.height,auditId));
 await db.batch([audit,...writes,...completeRecovery(db,recovery,auditId)]);
 if(!await db.prepare('SELECT 1 FROM change_history WHERE change_id=?').bind(auditId).first())throw Error('Item files changed; reload before saving');
 const saved=await fileRows(db,t.id);
 for(const f of files)if(!saved.some(s=>s.role===f.role&&s.revision===t.revision&&s.github_path===f.path&&s.sha256===f.sha256&&s.size_bytes===f.size_bytes&&s.width===f.width&&s.height===f.height))throw Error('Enhanced file readback differs');
 if(!t.before.every(f=>saved.some(s=>JSON.stringify(s)===JSON.stringify(f))))throw Error('Previous asset readback differs');
 await kv.delete('history-enhancement:'+ticket);
 return {item_id:t.id,publication_status:item.publication_status,files:saved};
}
