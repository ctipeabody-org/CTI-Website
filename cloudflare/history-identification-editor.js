import {readEditableItem} from './history-item-editor.js';
import {historyAdmin} from './history-editor-auth.js';
const statuses=new Set(['confirmed','tentative','identified','caption_supported']);
const publicNameRule="(life_status='deceased' OR membership_status='Current' OR NULLIF(trim(public_biography),'') IS NOT NULL OR NULLIF(trim(public_portrait),'') IS NOT NULL)";
const list=async(db,sql,...args)=>(await db.prepare(sql).bind(...args).all()).results;
async function snapshot(db,id){
 const known=await list(db,'SELECT person_id,display_order,identification_status,notes FROM item_persons WHERE item_id=? ORDER BY person_id',id);
 const unknown=await list(db,'SELECT row_label,display_order,notes FROM item_unknown_positions WHERE item_id=? ORDER BY row_label,display_order',id);
 return {known,unknown};
}
function order(s){
 return [...s.known.map(k=>({...k,row_label:'',kind:'person'})),...s.unknown.map(k=>({...k,person_id:null,identification_status:'unknown',kind:'unknown'}))].sort((a,b)=>(a.display_order??Number.MAX_SAFE_INTEGER)-(b.display_order??Number.MAX_SAFE_INTEGER)||String(a.person_id||a.row_label).localeCompare(String(b.person_id||b.row_label)));
}
export async function readIdentifications(db,actor,id){
 const item=await readEditableItem(db,actor,id),s=await snapshot(db,id);
 const names=await list(db,'SELECT p.person_id,p.display_name FROM persons p JOIN item_persons ip ON ip.person_id=p.person_id WHERE ip.item_id=?',id);
 const byId=new Map(names.map(p=>[p.person_id,p.display_name]));
 return {positions:order(s).map(p=>({...p,display_name:p.person_id?byId.get(p.person_id):null})),version:JSON.stringify(s),editable:historyAdmin(actor)||item.publication_status==='draft'};
}
export async function searchIdentificationPersons(db,actor,id,query){
 const item=await readEditableItem(db,actor,id);
 if(!historyAdmin(actor)&&item.publication_status!=='draft')throw Error('Published changes require administrative review');
 const q=String(query||'').trim();
 if(q.length<2||q.length>100)return [];
 return list(db,"SELECT person_id,display_name FROM persons WHERE "+publicNameRule+" AND instr(lower(display_name),lower(?))>0 ORDER BY display_name,person_id LIMIT 30",q);
}
const fieldsKnown=['person_id','display_order','identification_status','notes'],fieldsUnknown=['row_label','display_order','notes'];
function exactSet(table,fields){
 return "(SELECT count(*) FROM "+table+" WHERE item_id=?)=json_array_length(?) AND NOT EXISTS(SELECT 1 FROM "+table+" r WHERE r.item_id=? AND NOT EXISTS(SELECT 1 FROM json_each(?) j WHERE "+fields.map(k=>"json_extract(j.value,'$."+k+"') IS r."+k).join(' AND ')+"))";
}
export async function saveIdentifications(db,actor,id,input){
 const item=await readEditableItem(db,actor,id),admin=historyAdmin(actor);
 if(!admin&&item.publication_status!=='draft')throw Error('Published changes require administrative review');
 const before=await snapshot(db,id);
 if(input.expected_version!==JSON.stringify(before))throw Error('Identifications changed; reload before saving');
 if(!Array.isArray(input.positions)||input.positions.length>200)throw Error('Invalid identification positions');
 const known=[],unknown=[],ids=new Set();
 for(const [i,p] of input.positions.entries()){
  if(!p||typeof p!=='object'||(p.notes!=null&&(typeof p.notes!=='string'||p.notes.length>4000)))throw Error('Invalid identification notes');
  const notes=p.notes?.trim()||null,display_order=i+1;
  if(p.kind==='unknown'){
   const row_label=p.row_label??'';
   if(typeof row_label!=='string'||row_label.length>80)throw Error('Invalid row label');
   unknown.push({row_label,display_order,notes});continue;
  }
  const person_id=p.person_id,identification_status=p.identification_status;
  if(p.kind!=='person'||typeof person_id!=='string'||ids.has(person_id))throw Error('Select each Person at most once');
  const old=before.known.find(k=>k.person_id===person_id);
  if(!statuses.has(identification_status)&&old?.identification_status!==identification_status)throw Error('Invalid identification status');
  if(!old&&!await db.prepare('SELECT 1 FROM persons WHERE person_id=? AND '+publicNameRule).bind(person_id).first())throw Error('Person unavailable');
  ids.add(person_id);known.push({person_id,display_order,identification_status,notes});
 }
 const after={known:known.sort((a,b)=>a.person_id.localeCompare(b.person_id)),unknown:unknown.sort((a,b)=>a.row_label.localeCompare(b.row_label)||a.display_order-b.display_order)};
 const jK=JSON.stringify(before.known),jU=JSON.stringify(before.unknown),nextK=JSON.stringify(after.known),nextU=JSON.stringify(after.unknown);
 const auditId=crypto.randomUUID(),marker="EXISTS(SELECT 1 FROM change_history WHERE change_id=?)";
 // Guard against stale rows, ownership changes and a concurrent publication inside
 // one batch transaction. Preserve all other columns of existing Person associations.
 const permission=admin?'1':"publication_status='draft' AND creator_person_id=?";
 const audit=db.prepare("INSERT INTO change_history(change_id,entity_type,entity_id,changed_by_person_id,before_json,after_json,operation,changed_by_role,source,summary) SELECT ?,'item_identifications',item_id,?,?,?,'update',?,'history-editor','Update ordered Item Person identifications' FROM items WHERE item_id=? AND publication_status IS ? AND creator_person_id IS ? AND "+permission+" AND "+exactSet('item_persons',fieldsKnown)+" AND "+exactSet('item_unknown_positions',fieldsUnknown)).bind(auditId,actor.personId,JSON.stringify(before),JSON.stringify(after),actor.role||'congregant',id,item.publication_status,item.creator_person_id,...(admin?[]:[actor.personId]),id,jK,id,jK,id,jU,id,jU);
 await db.batch([
  audit,
  db.prepare("DELETE FROM item_persons WHERE item_id=? AND "+marker+" AND NOT EXISTS(SELECT 1 FROM json_each(?) j WHERE json_extract(j.value,'$.person_id')=item_persons.person_id)").bind(id,auditId,nextK),
  db.prepare("INSERT INTO item_persons(item_id,person_id,display_order,identification_status,notes) SELECT ?,json_extract(j.value,'$.person_id'),json_extract(j.value,'$.display_order'),json_extract(j.value,'$.identification_status'),json_extract(j.value,'$.notes') FROM json_each(?) j WHERE "+marker+" ON CONFLICT(item_id,person_id) DO UPDATE SET display_order=excluded.display_order,identification_status=excluded.identification_status,notes=excluded.notes").bind(id,nextK,auditId),
  db.prepare("DELETE FROM item_unknown_positions WHERE item_id=? AND "+marker).bind(id,auditId),
  db.prepare("INSERT INTO item_unknown_positions(item_id,row_label,display_order,notes) SELECT ?,json_extract(j.value,'$.row_label'),json_extract(j.value,'$.display_order'),json_extract(j.value,'$.notes') FROM json_each(?) j WHERE "+marker).bind(id,nextU,auditId)
 ]);
 if(!await db.prepare('SELECT 1 FROM change_history WHERE change_id=?').bind(auditId).first())throw Error('Identifications changed; reload before saving');
 const saved=await readIdentifications(db,actor,id);
 const normalize=s=>JSON.stringify({known:[...s.known].sort((a,b)=>a.person_id.localeCompare(b.person_id)),unknown:[...s.unknown].sort((a,b)=>a.row_label.localeCompare(b.row_label)||a.display_order-b.display_order)});
 if(normalize(JSON.parse(saved.version))!==normalize(after))throw Error('Identifications saved but readback differs; reload before retrying');
 return saved;
}
