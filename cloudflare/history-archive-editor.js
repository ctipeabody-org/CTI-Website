import {approvalPredicate,approvalWrites,verifyApproval} from './history-review-guard.js';
// Archive editing uses canonical V2 records, never JSON indexes.
import {requireHistoryActor,historyAdmin} from './history-editor-auth.js';
const archiveFields=['collection_type','title','description','date_label','cover_item_id','cover_person_id','key_item_id','publication_status','appear_on_timeline','obituary_person_id'];
const version=a=>JSON.stringify([archiveFields.map(k=>a[k]),a.members.map(m=>[m.item_id,m.display_order,m.notes??null])]);
export async function membershipHasNotes(db){return (await db.prepare("PRAGMA table_info(item_collection_memberships)").all()).results.some(c=>c.name==='notes')}
const memberGuard=hasNotes=>"(SELECT count(*) FROM item_collection_memberships WHERE collection_id=?)=json_array_length(?) AND NOT EXISTS(SELECT 1 FROM item_collection_memberships m WHERE m.collection_id=? AND NOT EXISTS(SELECT 1 FROM json_each(?) j WHERE json_extract(j.value,'$[0]')=m.item_id AND json_extract(j.value,'$[1]') IS m.display_order AND json_extract(j.value,'$[2]') IS "+(hasNotes?'m.notes':'NULL')+"))";

export async function listArchives(db,actor){
 const admin=historyAdmin(actor);
 const sql="SELECT a.collection_id AS archive_id,a.presentation_type AS collection_type,a.title,a.description,a.date_label,a.cover_item_id,a.cover_person_id,a.key_item_id,a.publication_status,a.appear_on_timeline,a.obituary_person_id FROM item_collections a WHERE a.presentation_type IN ('archive','album')";
 const q=db.prepare(sql+(admin?"":" AND EXISTS(SELECT 1 FROM archive_creators c WHERE c.collection_id=a.collection_id AND c.person_id=?)")+" ORDER BY a.title");
 return (await (admin?q:q.bind(actor.personId)).all()).results;
}
export async function archiveDetail(db,actor,id){
 const a=(await listArchives(db,actor)).find(x=>x.archive_id===id);
 if(!a)return null;
 const hasNotes=await membershipHasNotes(db);
 const members=(await db.prepare("SELECT m.item_id,m.display_order,"+(hasNotes?"m.notes":"NULL AS notes")+",i.title,i.item_type,i.publication_status FROM item_collection_memberships m JOIN items i ON i.item_id=m.item_id WHERE m.collection_id=? ORDER BY m.display_order,m.item_id").bind(id).all()).results;
 const creators=(await db.prepare("SELECT c.person_id,p.display_name FROM archive_creators c JOIN persons p ON p.person_id=c.person_id WHERE c.collection_id=? ORDER BY c.created_at,c.person_id").bind(id).all()).results;
 const coverPersons=(await db.prepare("SELECT DISTINCT p.person_id,p.display_name FROM persons p WHERE (p.person_id=? OR EXISTS(SELECT 1 FROM item_persons ip JOIN item_collection_memberships m ON m.item_id=ip.item_id WHERE m.collection_id=? AND ip.person_id=p.person_id)) AND p.public_portrait IS NOT NULL AND trim(p.public_portrait)<>'' ORDER BY p.display_name").bind(a.cover_person_id,id).all()).results;
 const obituaryPerson=a.obituary_person_id?await db.prepare('SELECT person_id,display_name,public_portrait FROM persons WHERE person_id=?').bind(a.obituary_person_id).first():null;
 const detail={...a,members,creators,coverPersons,obituaryPerson};
 return {...detail,version:version(detail)};
}
export function validateArchive(a){
 if(!['archive','album'].includes(a.collection_type)||typeof a.title!=='string'||!a.title.trim())throw Error('Archive type and title required');
 if(!Array.isArray(a.item_ids)||a.item_ids.some(id=>typeof id!=='string')||new Set(a.item_ids).size!==a.item_ids.length)throw Error('Provide unique Items in explicit display order');
 for(const id of [a.cover_item_id,a.key_item_id])if(id&&!a.item_ids.includes(id))throw Error('Cover and Key Items must belong to the Archive');
 if(a.cover_item_id&&a.cover_person_id)throw Error('Select one Cover');
 if(a.collection_type==='album'&&a.key_item_id)throw Error('Albums cannot have a Key Item');
 if(a.publication_status==='published'&&(!(a.cover_item_id||a.cover_person_id)||!a.description?.trim()||(a.collection_type==='archive'&&!a.key_item_id)))throw Error('Complete Archive metadata before publication');
}

export async function saveArchive(db,actor,input,undoOf=null,options={}){
 const admin=historyAdmin(actor),proposal=options.proposal||null,restore=options.restore||null;
 if((proposal||restore)&&!admin)throw Error('Administrative permission required');
 if(undoOf&&(!admin||!input.archive_id))throw Error('Administrative Undo permission required');
 const existing=input.archive_id?await archiveDetail(db,actor,input.archive_id):null;
 if(input.archive_id&&!existing)throw Error('Archive not found or access denied');
 if(existing&&input.expected_version!==existing.version)throw Error('Archive changed; reload before saving');
 // Published congregant edits remain blocked until review workflow is implemented.
 if(!admin&&existing?.publication_status==='published')throw Error('Published changes require administrative review');
 const {expected_version,...requested}=input;
 const a={...requested,publication_status:admin?(input.publication_status||existing?.publication_status||'draft'):'draft',appear_on_timeline:admin?Number(input.appear_on_timeline===true):Number(existing?.appear_on_timeline||0)};
 if(!['draft','published'].includes(a.publication_status))throw Error('Invalid publication status');
 if(a.obituary_person_id){
  const p=await db.prepare("SELECT person_id,public_portrait FROM persons WHERE person_id=? AND life_status='deceased'").bind(a.obituary_person_id).first();
  if(!p)throw Error('Select a deceased Person');
  a.collection_type='archive';a.appear_on_timeline=0;
  if(!a.cover_item_id&&!a.cover_person_id){
   for(const id of a.item_ids){const photo=await db.prepare("SELECT item_id FROM items WHERE item_id=? AND lower(item_type) IN ('photo','photograph')").bind(id).first();if(photo){a.cover_item_id=id;break}}
   if(!a.cover_item_id){if(p.public_portrait)a.cover_person_id=p.person_id;else a.cover_item_id=a.key_item_id||a.item_ids[0]||null}
  }
 }
 validateArchive(a);
 if(a.cover_person_id){const p=await db.prepare("SELECT person_id FROM persons WHERE person_id=? AND public_portrait IS NOT NULL AND trim(public_portrait)<>''").bind(a.cover_person_id).first();if(!p)throw Error('Cover Person must have a public portrait');}
 if(a.appear_on_timeline&&!String(a.date_label||'').trim())throw Error('Timeline date required');
 for(const id of a.item_ids){
  const item=await db.prepare("SELECT publication_status,creator_person_id FROM items WHERE item_id=?").bind(id).first();
  if(!item||(!admin&&item.publication_status!=='published'&&item.creator_person_id!==actor.personId&&!existing?.members.some(m=>m.item_id===id)))throw Error('Item unavailable');
  if(a.publication_status==='published'&&item.publication_status!=='published')throw Error('All Archive Items must be published');
  if(a.publication_status==='published'&&id===a.key_item_id&&item.publication_status!=='published')throw Error('Key Item must be published');
 }
 if(a.publication_status==='published'&&a.collection_type==='archive'){
  const t=await db.prepare("SELECT 1 FROM items WHERE item_id=? AND length(trim(coalesce(transcript,'')))>0").bind(a.key_item_id).first();
  if(!t)throw Error('Verified Key Item transcript required');
 }
 const id=existing?.archive_id||'CTI-'+crypto.randomUUID();
 const statements=[],auditId=crypto.randomUUID(),hasNotes=await membershipHasNotes(db);
 const membership_snapshot=a.item_ids.map((item_id,i)=>{
  const prior=restore?.find(m=>m.item_id===item_id)||existing?.members.find(m=>m.item_id===item_id);
  return {item_id,display_order:restore?prior.display_order:i+1,notes:prior?.notes??null};
 });
 a.membership_snapshot=membership_snapshot;
 const auditSql="INSERT INTO change_history(change_id,entity_type,entity_id,changed_by_person_id,before_json,after_json,operation,changed_by_role,source,summary,undo_of_change_id)";
 const auditArgs=[auditId,id,actor.personId,existing?JSON.stringify(existing):'null',JSON.stringify(a),undoOf?'undo':existing?'update':'create',actor.role||'congregant',undoOf?'Restore historical Archive metadata':'Save historical Archive',undoOf];
 const marker="EXISTS(SELECT 1 FROM change_history WHERE change_id=?)";
 if(existing){
  // Acquire an optimistic write guard INSIDE the D1 batch transaction. All dependent
  // mutations are conditioned on the same audit record so a losing writer changes nothing.
  const snapshot=JSON.stringify(existing.members.map(m=>[m.item_id,m.display_order,m.notes??null]));
  const scalar=archiveFields.map(k=>(k==='collection_type'?'presentation_type':k)+' IS ?').join(' AND ');
  const permission=admin?'1':"publication_status='draft' AND EXISTS(SELECT 1 FROM archive_creators c WHERE c.collection_id=item_collections.collection_id AND c.person_id=?)";
  const available="NOT EXISTS(SELECT 1 FROM json_each(?) j LEFT JOIN items i ON i.item_id=j.value WHERE i.item_id IS NULL OR (?='published' AND i.publication_status<>'published') "+(admin?'':"OR (i.publication_status<>'published' AND i.creator_person_id IS NOT ? AND NOT EXISTS(SELECT 1 FROM item_collection_memberships m WHERE m.collection_id=item_collections.collection_id AND m.item_id=i.item_id))")+")";
  const transcriptGuard="(?<>'published' OR ?<>'archive' OR EXISTS(SELECT 1 FROM items WHERE item_id=? AND length(trim(coalesce(transcript,'')))>0))";
  statements.push(db.prepare(auditSql+" SELECT ?,'archive',?,?,?,?,?,?,'history-editor',?,? FROM item_collections WHERE collection_id=? AND "+scalar+" AND "+memberGuard(hasNotes)+" AND "+permission+" AND "+available+" AND "+transcriptGuard+(undoOf?" AND NOT EXISTS(SELECT 1 FROM change_history WHERE undo_of_change_id=?)":"")+(proposal?" AND "+approvalPredicate:"")).bind(...auditArgs,id,...archiveFields.map(k=>existing[k]),id,snapshot,id,snapshot,...(admin?[]:[actor.personId]),JSON.stringify(a.item_ids),a.publication_status,...(admin?[]:[actor.personId]),a.publication_status,a.collection_type,a.key_item_id||null,...(undoOf?[undoOf]:[]),...(proposal?[proposal.id]:[])));
  statements.push(db.prepare("UPDATE item_collections SET key_item_id=NULL,cover_item_id=NULL,cover_person_id=NULL WHERE collection_id=? AND "+marker).bind(id,auditId));
 }else{
  // New Archives receive the same transaction-time availability/publication check.
  const available="NOT EXISTS(SELECT 1 FROM json_each(?) j LEFT JOIN items i ON i.item_id=j.value WHERE i.item_id IS NULL OR (?='published' AND i.publication_status<>'published') "+(admin?'':"OR (i.publication_status<>'published' AND i.creator_person_id IS NOT ?)")+")";
  const transcriptGuard="(?<>'published' OR ?<>'archive' OR EXISTS(SELECT 1 FROM items WHERE item_id=? AND length(trim(coalesce(transcript,'')))>0))";
  statements.push(db.prepare(auditSql+" SELECT ?,'archive',?,?,?,?,?,?,'history-editor',?,? WHERE "+available+" AND "+transcriptGuard).bind(...auditArgs,JSON.stringify(a.item_ids),a.publication_status,...(admin?[]:[actor.personId]),a.publication_status,a.collection_type,a.key_item_id||null));
  statements.push(db.prepare("INSERT INTO item_collections(collection_id,collection_type,presentation_type,title,publication_status,original_creator_person_id) SELECT ?,'archive',?,?,'draft',? WHERE "+marker).bind(id,a.collection_type,a.title.trim(),actor.personId,auditId));
  statements.push(db.prepare("INSERT INTO archive_creators(collection_id,person_id,added_by_person_id) SELECT ?,?,? WHERE "+marker).bind(id,actor.personId,actor.personId,auditId));
 }
 for(const m of existing?.members||[])if(!a.item_ids.includes(m.item_id))statements.push(db.prepare("DELETE FROM item_collection_memberships WHERE collection_id=? AND item_id=? AND "+marker).bind(id,m.item_id,auditId));
 for(const m of membership_snapshot){
  if(!hasNotes&&m.notes!=null)throw Error('Association notes cannot be restored to this schema');
  statements.push(db.prepare("INSERT INTO item_collection_memberships(collection_id,item_id,display_order"+(hasNotes?",notes":"")+") SELECT ?,?,?"+(hasNotes?",?":"")+" WHERE "+marker+" ON CONFLICT(collection_id,item_id) DO UPDATE SET display_order=excluded.display_order"+(hasNotes?",notes=excluded.notes":"")).bind(id,m.item_id,m.display_order,...(hasNotes?[m.notes]:[]),auditId));
 }
 statements.push(db.prepare("UPDATE item_collections SET presentation_type=?,title=?,description=?,date_label=?,cover_item_id=?,cover_person_id=?,key_item_id=?,publication_status=?,appear_on_timeline=?,obituary_person_id=? WHERE collection_id=? AND "+marker).bind(a.collection_type,a.title.trim(),a.description||null,a.date_label||null,a.cover_item_id||null,a.cover_person_id||null,a.key_item_id||null,a.publication_status,a.appear_on_timeline,a.obituary_person_id||null,id,auditId));
 statements.push(...approvalWrites(db,actor,proposal,auditId));
 await db.batch(statements);
 await verifyApproval(db,proposal,auditId);
 if(!await db.prepare('SELECT 1 FROM change_history WHERE change_id=?').bind(auditId).first())throw Error('Archive changed; reload before saving');
 const saved=await archiveDetail(db,actor,id);
 if(!saved||saved.obituary_person_id!==(a.obituary_person_id||null)||saved.publication_status!==a.publication_status||Number(saved.appear_on_timeline)!==a.appear_on_timeline||saved.description!==(a.description||null)||saved.date_label!==(a.date_label||null)||saved.title!==a.title.trim()||saved.collection_type!==a.collection_type||saved.cover_item_id!==(a.cover_item_id||null)||saved.cover_person_id!==(a.cover_person_id||null)||saved.key_item_id!==(a.key_item_id||null)||JSON.stringify(saved.members.map(m=>m.item_id))!==JSON.stringify(a.item_ids))throw Error('Saved Archive differs from requested values');
 if(JSON.stringify(saved.members.map(m=>({item_id:m.item_id,display_order:m.display_order,notes:m.notes??null})))!==JSON.stringify(membership_snapshot))throw Error('Archive membership readback differs');
 return saved;
}
export async function searchCoCreators(db,actor,id,query){
 const a=await archiveDetail(db,actor,id);
 if(!a||a.publication_status!=='draft')throw Error('Editable Archive required');
 const q=String(query||'').trim();
 if(q.length<2||q.length>100)return [];
 return (await db.prepare("SELECT person_id,display_name FROM persons WHERE life_status='living' AND membership_status='Current' AND instr(lower(display_name),lower(?))>0 AND NOT EXISTS(SELECT 1 FROM archive_creators c WHERE c.collection_id=? AND c.person_id=persons.person_id) ORDER BY display_name LIMIT 30").bind(q,id).all()).results;
}
export async function addCoCreator(db,actor,id,personId){
 const before=await archiveDetail(db,actor,id);
 if(!actor.personId||!before||before.publication_status!=='draft')throw Error('Access denied');
 const p=await db.prepare("SELECT person_id FROM persons WHERE person_id=? AND life_status='living' AND membership_status='Current'").bind(personId).first();
 if(!p)throw Error('Eligible Person not found');
 if(before.creators.some(c=>c.person_id===personId))return before;
 await db.batch([
 db.prepare("INSERT INTO archive_creators(collection_id,person_id,added_by_person_id) SELECT ?,?,? WHERE EXISTS(SELECT 1 FROM item_collections WHERE collection_id=? AND publication_status='draft') AND EXISTS(SELECT 1 FROM persons WHERE person_id=? AND life_status='living' AND membership_status='Current') AND (?=1 OR EXISTS(SELECT 1 FROM archive_creators WHERE collection_id=? AND person_id=?)) ON CONFLICT(collection_id,person_id) DO NOTHING").bind(id,personId,actor.personId,id,personId,historyAdmin(actor)?1:0,id,actor.personId),
 db.prepare("INSERT INTO change_history(change_id,entity_type,entity_id,changed_by_person_id,before_json,after_json,operation,changed_by_role,source,summary) SELECT ?,'archive',?,?,?,?,'update',?,'history-editor','Add Archive co-creator' WHERE changes()=1").bind(crypto.randomUUID(),id,actor.personId,JSON.stringify(before),JSON.stringify({...before,creators:[...before.creators,{person_id:personId}]}),actor.role||'congregant')
 ]);
 const saved=await archiveDetail(db,actor,id);
 if(!saved?.creators.some(c=>c.person_id===personId))throw Error('Co-creator readback failed');
 return saved;
}

