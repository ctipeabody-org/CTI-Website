import {requireHistoryActor,canEditHistoryItem} from './history-editor-auth.js';
const fields=['title','caption','description','date_label','provenance','transcript'];
export async function readEditableItem(db,actor,id){
 requireHistoryActor(actor);
 if(!await canEditHistoryItem(db,actor,id))throw Error('Item not found or access denied');
 return db.prepare('SELECT item_id,item_type,publication_status,creator_person_id,'+fields.join(',')+' FROM items WHERE item_id=?').bind(id).first();
}
export async function saveItemMetadata(db,actor,id,input){
 const before=await readEditableItem(db,actor,id);
 if(before.publication_status!=='draft')throw Error('Only draft metadata may be edited until review is implemented');
 if(JSON.stringify(input.expected)!==JSON.stringify(before))throw Error('Item changed; reload before saving');
 const values=fields.map(k=>{
  const v=input.values?.[k];
  if(v!==null&&(typeof v!=='string'||v.length>50000))throw Error('Invalid '+k);
  return v;
 });
 if(!values[0]?.trim())throw Error('Title required');
 const after={...before,...Object.fromEntries(fields.map((k,i)=>[k,values[i]]))};
 // Guard the update and audit insert together; a stale update cannot create an audit row.
 const auditId=crypto.randomUUID();
 const result=await db.batch([
  db.prepare('UPDATE items SET '+fields.map(k=>k+'=?').join(',')+' WHERE item_id=? AND publication_status=? AND creator_person_id IS ? AND '+fields.map(k=>k+' IS ?').join(' AND ')).bind(...values,id,before.publication_status,before.creator_person_id,...fields.map(k=>before[k])),
  db.prepare('INSERT INTO history_editor_audit(audit_id,entity_type,entity_id,actor_person_id,before_json,after_json) SELECT ?,?,?,?,?,? WHERE changes()=1').bind(auditId,'item',id,actor.personId,JSON.stringify(before),JSON.stringify(after))
 ]);
 if(result[0].meta.changes!==1||result[1].meta.changes!==1)throw Error('Item changed; reload before saving');
 const saved=await readEditableItem(db,actor,id);
 if(JSON.stringify(saved)!==JSON.stringify(after))throw Error('Saved Item differs from requested values');
 return saved;
}
