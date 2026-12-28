import {approvalPredicate,approvalWrites,verifyApproval} from './history-review-guard.js';
import {requireHistoryActor,canEditHistoryItem,historyAdmin} from './history-editor-auth.js';
const fields=['title','caption','description','date_label','provenance','transcript'];
export async function readEditableItem(db,actor,id){
 requireHistoryActor(actor);
 if(!await canEditHistoryItem(db,actor,id))throw Error('Item not found or access denied');
 return db.prepare('SELECT item_id,item_type,publication_status,creator_person_id,'+fields.join(',')+' FROM items WHERE item_id=?').bind(id).first();
}
export async function saveItemMetadata(db,actor,id,input,undoOf=null,proposal=null){
 if((undoOf||proposal)&&!historyAdmin(actor))throw Error('Administrative Undo permission required');
 const before=await readEditableItem(db,actor,id);
 if(!historyAdmin(actor)&&before.publication_status!=='draft')throw Error('Only draft metadata may be edited until review is implemented');
 if(JSON.stringify(input.expected)!==JSON.stringify(before))throw Error('Item changed; reload before saving');
 const values=fields.map(k=>{
  const v=input.values?.[k];
  if(v!==null&&(typeof v!=='string'||v.length>50000))throw Error('Invalid '+k);
  return v;
 });
 if(!values[0]?.trim())throw Error('Title required');
 const publication=input.publication_status??before.publication_status;
 if(!['draft','published'].includes(publication)||(!historyAdmin(actor)&&publication!==before.publication_status))throw Error('Administrative publication permission required');
 if(publication==='published'&&before.publication_status!=='published'){
  const ready=await db.prepare("SELECT 1 FROM items WHERE item_id=? AND intake_status='complete'").bind(id).first();
  if(!ready)throw Error('Verified original and thumbnail required before publication');
 }
 if(publication==='draft'&&before.publication_status==='published'){
  const used=await db.prepare("SELECT 1 FROM item_collection_memberships m JOIN item_collections a ON a.collection_id=m.collection_id WHERE m.item_id=? AND a.publication_status='published'").bind(id).first();
  if(used)throw Error('Remove Item from published Archives before unpublishing');
 }
 if(publication==='published'&&!values[fields.indexOf('transcript')]?.trim()){
  const keyUsed=await db.prepare("SELECT 1 FROM item_collections WHERE key_item_id=? AND publication_status='published' AND presentation_type='archive'").bind(id).first();
  if(keyUsed)throw Error('A published Archive requires the Key Item transcript');
 }
 const after={...before,publication_status:publication,...Object.fromEntries(fields.map((k,i)=>[k,values[i]]))};
 // Guard the update and audit insert together; a stale update cannot create an audit row.
 const auditId=crypto.randomUUID();
 // Repeat dependencies inside the write transaction, not just in preliminary reads.
 const extra=[],extraArgs=[];
 if(proposal){extra.push(approvalPredicate);extraArgs.push(proposal.id)}
 if(undoOf){extra.push("NOT EXISTS(SELECT 1 FROM change_history WHERE undo_of_change_id=?)");extraArgs.push(undoOf)}
 if(publication==='published'&&before.publication_status!=='published')extra.push("intake_status='complete'");
 if(publication==='draft'&&before.publication_status==='published'){extra.push("NOT EXISTS(SELECT 1 FROM item_collection_memberships m JOIN item_collections a ON a.collection_id=m.collection_id WHERE m.item_id=items.item_id AND a.publication_status='published')")}
 if(publication==='published'&&!values[fields.indexOf('transcript')]?.trim())extra.push("NOT EXISTS(SELECT 1 FROM item_collections a WHERE a.key_item_id=items.item_id AND a.publication_status='published' AND a.presentation_type='archive')");
 const result=await db.batch([
  db.prepare('UPDATE items SET '+fields.map(k=>k+'=?').join(',')+',publication_status=? WHERE item_id=? AND publication_status=? AND creator_person_id IS ? AND '+fields.map(k=>k+' IS ?').join(' AND ')+(extra.length?' AND '+extra.join(' AND '):'')).bind(...values,publication,id,before.publication_status,before.creator_person_id,...fields.map(k=>before[k]),...extraArgs),
  db.prepare("INSERT INTO change_history(change_id,entity_type,entity_id,changed_by_person_id,before_json,after_json,operation,changed_by_role,source,summary,undo_of_change_id) SELECT ?,?,?,?,?,?,?,?,'history-editor',?,? WHERE changes()=1").bind(auditId,'item',id,actor.personId,JSON.stringify(before),JSON.stringify(after),undoOf?'undo':'update',actor.role||'congregant',undoOf?'Restore historical Item metadata':'Update historical Item',undoOf),
  ...approvalWrites(db,actor,proposal,auditId)
 ]);
 if(result[0].meta.changes!==1||result[1].meta.changes!==1)throw Error('Item changed; reload before saving');
 await verifyApproval(db,proposal,auditId);
 const saved=await readEditableItem(db,actor,id);
 if(JSON.stringify(saved)!==JSON.stringify(after))throw Error('Saved Item differs from requested values');
 return saved;
}

// Allocate IDs using the verified live ITM plus six digit constraint.
// INSERT is the uniqueness authority; never overwrite an existing Item.
export async function createDraftItem(db,actor,input){
 requireHistoryActor(actor);
 const title=typeof input.title==='string'?input.title.trim():'';
 if(!title||title.length>500||!['photograph','article','document','object'].includes(input.item_type))throw Error('Valid title and Item type required');
 for(let attempt=0;attempt<20;attempt++){
  const digits=String(crypto.getRandomValues(new Uint32Array(1))[0]%1000000).padStart(6,'0');
  const id='ITM'+digits;
  const after={item_id:id,title,item_type:input.item_type,publication_status:'draft',creator_person_id:actor.personId};
  const result=await db.batch([
   db.prepare("INSERT INTO items(item_id,title,item_type,publication_status,creator_person_id) VALUES (?,?,?,'draft',?) ON CONFLICT(item_id) DO NOTHING").bind(id,title,input.item_type,actor.personId),
   db.prepare("INSERT INTO change_history(change_id,entity_type,entity_id,changed_by_person_id,before_json,after_json,operation,changed_by_role,source,summary) SELECT ?,'item',?,?,'null',?,'create','congregant','history-editor','Create historical Item' WHERE changes()=1").bind(crypto.randomUUID(),id,actor.personId,JSON.stringify(after))
  ]);
  if(result[0].meta.changes===0)continue;
  if(result[1].meta.changes!==1)throw Error('Item audit missing');
  const saved=await readEditableItem(db,actor,id);
  for(const [k,v] of Object.entries(after))if(saved[k]!==v)throw Error('Created Item differs from requested values');
  return saved;
 }
 throw Error('Unable to allocate unique Item ID');
}

