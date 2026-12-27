import {requireHistoryActor,historyAdmin} from './history-editor-auth.js';
import {inspectHistoryFile} from './history-file-intake.js';
import {archiveDetail} from './history-archive-editor.js';
// KV holds only temporary upload tickets; canonical metadata is committed last.
export async function beginHistoryIntake(db,kv,actor,input,bytes,storage){
 requireHistoryActor(actor);
 const title=String(input.title||'').trim();
 if(!title||title.length>500||!['photograph','article','document','object'].includes(input.item_type))throw Error('Invalid Item metadata');
 if(input.archive_id){const a=await archiveDetail(db,actor,input.archive_id);if(!a||a.publication_status!=='draft')throw Error('Editable Archive required')}
 const original=await inspectHistoryFile(bytes,'original');
 // Derive ID from a cryptographically random ticket, and reject existing IDs.
 // Immutable GitHub path verification is an additional collision safeguard.
 let id;
 for(let i=0;i<20;i++){
  const candidate='ITM'+String(crypto.getRandomValues(new Uint32Array(1))[0]%1000000).padStart(6,'0');
  if(!await db.prepare('SELECT 1 FROM items WHERE item_id=?').bind(candidate).first()&&!await kv.get('history-intake-id:'+candidate)){id=candidate;break}
 }
 if(!id)throw Error('No available Item ID');
 const ticket=crypto.randomUUID(),path='assets/originals/'+id+'-ORG-1.'+original.extension;
 await kv.put('history-intake-id:'+id,ticket,{expirationTtl:86400});
 await storage.putImmutable(path,bytes,original.sha256);
 const verified=await storage.readVerified(path,original.sha256);
 if(verified.length!==original.size_bytes)throw Error('Original size differs');
 await kv.put('history-intake:'+ticket,JSON.stringify({id,actor:actor.personId,title,item_type:input.item_type,archive_id:input.archive_id||null,original:{...original,path}}),{expirationTtl:86400});
 return {ticket,item_id:id,path,sha256:original.sha256,verified};
}
export async function finishHistoryIntake(db,kv,actor,ticket,thumbnail,storage){
 requireHistoryActor(actor);
 const t=await kv.get('history-intake:'+ticket,'json');
 if(!t||t.actor!==actor.personId)throw Error('Upload ticket expired or access denied');
 const original=await storage.readVerified(t.original.path,t.original.sha256);
 if(original.length!==t.original.size_bytes)throw Error('Original verification failed');
 const thumb=await inspectHistoryFile(thumbnail,'thumbnail');
 const {jpegDimensions}=await import('./history-file-intake.js');
 const dim=jpegDimensions(thumbnail);
 if(!((dim.width===800&&dim.height===600)||(dim.width===600&&dim.height===800)))throw Error('Thumbnail dimensions invalid');
 const path='assets/thumbnails/'+t.id+'-THM-1.jpg';
 await storage.putImmutable(path,thumbnail,thumb.sha256);
 const checked=await storage.readVerified(path,thumb.sha256);
 const actual=jpegDimensions(checked);
 if(checked.length!==thumb.size_bytes||actual.width!==dim.width||actual.height!==dim.height)throw Error('Thumbnail verification failed');
 if(t.archive_id){const a=await archiveDetail(db,actor,t.archive_id);if(!a||a.publication_status!=='draft')throw Error('Archive no longer editable')}
 const files=[{...t.original,width:null,height:null},{...thumb,path,...actual}];
 const auditId=crypto.randomUUID(),marker="EXISTS(SELECT 1 FROM change_history WHERE change_id=?)";
 // Check Archive ownership/publication in the same transaction as Item creation.
 // A concurrent publication cannot introduce a draft member into a public Archive.
 const permitted=historyAdmin(actor)?'1':"EXISTS(SELECT 1 FROM archive_creators c WHERE c.collection_id=a.collection_id AND c.person_id=?)";
 const guard="NOT EXISTS(SELECT 1 FROM items WHERE item_id=?) AND (? IS NULL OR EXISTS(SELECT 1 FROM item_collections a WHERE a.collection_id=? AND a.publication_status='draft' AND "+permitted+"))";
 const statements=[db.prepare("INSERT INTO change_history(change_id,entity_type,entity_id,changed_by_person_id,before_json,after_json,operation,changed_by_role,source,summary) SELECT ?,'item',?,?,'null',?,'create',?,'history-editor','Register verified historical Item' WHERE "+guard).bind(auditId,t.id,actor.personId,JSON.stringify({title:t.title,files,archive_id:t.archive_id,intake_status:'complete'}),actor.role||'congregant',t.id,t.archive_id,t.archive_id,...(historyAdmin(actor)?[]:[actor.personId]))];
 statements.push(db.prepare("INSERT INTO items(item_id,title,item_type,publication_status,creator_person_id) SELECT ?,?,?,'draft',? WHERE "+marker).bind(t.id,t.title,t.item_type,actor.personId,auditId));
 for(const f of files)statements.push(db.prepare("INSERT INTO item_files(item_id,role,sequence,github_path,source_path,sha256,size_bytes,width,height,verification_status) SELECT ?,?,1,?,?,?,?,?,?,'verified' WHERE "+marker).bind(t.id,f.role,f.path,f.path,f.sha256,f.size_bytes,f.width,f.height,auditId));
 statements.push(db.prepare("UPDATE items SET intake_status='complete' WHERE item_id=? AND "+marker).bind(t.id,auditId));
 if(t.archive_id)statements.push(db.prepare("INSERT INTO item_collection_memberships(collection_id,item_id,display_order) SELECT ?,?,(SELECT coalesce(max(display_order),0)+1 FROM item_collection_memberships WHERE collection_id=?) WHERE "+marker).bind(t.archive_id,t.id,t.archive_id,auditId));
 await db.batch(statements);
 if(!await db.prepare('SELECT 1 FROM change_history WHERE change_id=?').bind(auditId).first())throw Error('Item or Archive changed; reload before saving');
 const item=await db.prepare('SELECT item_id,title,item_type,creator_person_id,intake_status FROM items WHERE item_id=?').bind(t.id).first();
 const saved=(await db.prepare('SELECT role,github_path,sha256,size_bytes,width,height FROM item_files WHERE item_id=?').bind(t.id).all()).results;
 if(!item||item.title!==t.title||item.creator_person_id!==actor.personId||item.intake_status!=='complete'||!files.every(f=>saved.some(s=>s.role===f.role&&s.github_path===f.path&&s.sha256===f.sha256&&s.size_bytes===f.size_bytes&&s.width===f.width&&s.height===f.height)))throw Error('Database readback failed');
 if(t.archive_id&&!await db.prepare('SELECT 1 FROM item_collection_memberships WHERE collection_id=? AND item_id=?').bind(t.archive_id,t.id).first())throw Error('Archive association verification failed');
 await kv.delete('history-intake:'+ticket);
 await kv.delete('history-intake-id:'+t.id);
 return {item,files:saved};
}

