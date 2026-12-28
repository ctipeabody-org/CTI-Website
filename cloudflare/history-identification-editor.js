import {readEditableItem} from './history-item-editor.js';
import {historyAdmin,requireHistoryActor} from './history-editor-auth.js';
import {approvalPredicate,approvalWrites,verifyApproval} from './history-review-guard.js';
const statuses=new Set(['confirmed','tentative','identified','caption_supported']);
const publicNameRule="(life_status='deceased' OR membership_status='Current' OR NULLIF(trim(public_biography),'') IS NOT NULL OR NULLIF(trim(public_portrait),'') IS NOT NULL)";
const list=async(db,sql,...args)=>(await db.prepare(sql).bind(...args).all()).results;
const stable=s=>JSON.stringify(s);
const knownFields=['person_id','display_order','identification_status','notes'];
const unknownFields=['row_label','display_order','notes'];
const layoutFields=['person_id','row_label','identified_by_person_id'];
const safeCol=k=>{if(!/^[a-zA-Z_][a-zA-Z_0-9]*$/.test(k))throw Error('Invalid identification schema');return '"'+k+'"'};
export async function identificationSnapshot(db,id){
 const cols=(await list(db,'PRAGMA table_info(item_persons)')).map(c=>c.name);
 const known=await list(db,'SELECT * FROM item_persons WHERE item_id=? ORDER BY person_id'+(cols.includes('role')?',role':''),id);
 const unknown=await list(db,'SELECT row_label,display_order,notes FROM item_unknown_positions WHERE item_id=? ORDER BY row_label,display_order',id);
 const layout=await list(db,'SELECT person_id,row_label,identified_by_person_id FROM history_identification_layout WHERE item_id=? ORDER BY person_id',id);
 return {snapshot_version:2,known,unknown,layout};
}
async function version(s){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(stable(s)))),b=>b.toString(16).padStart(2,'0')).join('')}
function order(s){
 const labels=new Map(s.layout.map(k=>[k.person_id,k]));
 return [...s.known.map(k=>({...Object.fromEntries(knownFields.map(f=>[f,k[f]])),...(Object.hasOwn(k,'role')?{role:k.role}:{}),row_label:labels.get(k.person_id)?.row_label||'',identified_by_person_id:labels.get(k.person_id)?.identified_by_person_id||null,kind:'person'})),...s.unknown.map(k=>({...k,person_id:null,identification_status:'unknown',kind:'unknown'}))].sort((a,b)=>(a.display_order??Number.MAX_SAFE_INTEGER)-(b.display_order??Number.MAX_SAFE_INTEGER)||String(a.person_id||a.row_label).localeCompare(String(b.person_id||b.row_label)));
}
export async function readIdentifications(db,actor,id){
 const item=await readEditableItem(db,actor,id),s=await identificationSnapshot(db,id);
 const names=await list(db,'SELECT p.person_id,p.display_name FROM persons p JOIN item_persons ip ON ip.person_id=p.person_id WHERE ip.item_id=?',id);
 const byId=new Map(names.map(p=>[p.person_id,p.display_name]));
 return {positions:order(s).map(p=>({...p,display_name:p.person_id?byId.get(p.person_id):null})),version:await version(s),editable:historyAdmin(actor)||item.publication_status==='draft'};
}
export async function searchPublicIdentificationPersons(db,actor,query){
 requireHistoryActor(actor);const q=String(query||'').trim();
 if(q.length<2||q.length>100)return [];
 return list(db,"SELECT person_id,display_name FROM persons WHERE "+publicNameRule+" AND instr(lower(display_name),lower(?))>0 ORDER BY display_name,person_id LIMIT 30",q);
}
export async function searchIdentificationPersons(db,actor,id,query){
 const item=await readEditableItem(db,actor,id);
 if(!historyAdmin(actor)&&item.publication_status!=='draft')throw Error('Published changes require administrative review');
 return searchPublicIdentificationPersons(db,actor,query);
}
function exactSet(table,fields){
 return "(SELECT count(*) FROM "+table+" WHERE item_id=?)=json_array_length(?) AND NOT EXISTS(SELECT 1 FROM "+table+" r WHERE r.item_id=? AND NOT EXISTS(SELECT 1 FROM json_each(?) j WHERE "+fields.map(k=>"json_extract(j.value,'$."+k+"') IS r."+safeCol(k)).join(' AND ')+"))";
}
function ordered(s){return {snapshot_version:2,known:[...s.known].sort((a,b)=>a.person_id.localeCompare(b.person_id)||String(a.role||'').localeCompare(String(b.role||''))),unknown:[...s.unknown].sort((a,b)=>a.row_label.localeCompare(b.row_label)||a.display_order-b.display_order),layout:[...s.layout].sort((a,b)=>a.person_id.localeCompare(b.person_id))}}
function snapshotSql(cols){
 const jsonRow=fields=>'json_object('+fields.map(k=>"'"+k+"',"+safeCol(k)).join(',')+')';
 const array=(table,fields,sort)=>"(SELECT coalesce(json_group_array(json(r)),'[]') FROM (SELECT "+jsonRow(fields)+" AS r FROM "+table+" WHERE item_id=? ORDER BY "+sort+"))";
 return "json_object('snapshot_version',2,'known',json("+array('item_persons',cols,cols.includes('role')?'person_id,role':'person_id')+"),'unknown',json("+array('item_unknown_positions',unknownFields,'row_label,display_order')+"),'layout',json("+array('history_identification_layout',layoutFields,'person_id')+"))";
}
async function writeSnapshot(db,actor,item,before,after,{undoOf=null,proposal=null,restore=false}={}){
 const id=item.item_id,admin=historyAdmin(actor),auditId=crypto.randomUUID(),marker="EXISTS(SELECT 1 FROM change_history WHERE change_id=?)";
 const schema=await list(db,'PRAGMA table_info(item_persons)'),cols=schema.map(c=>c.name),pk=schema.filter(c=>c.pk).sort((a,b)=>a.pk-b.pk).map(c=>c.name);cols.forEach(safeCol);
 if(!pk.includes('item_id')||!pk.includes('person_id'))throw Error('Identification primary key unavailable');
 const editableFields=[...knownFields,...(cols.includes('role')?['role']:[])];
 const jK=stable(before.known),jU=stable(before.unknown),jL=stable(before.layout);
 const permission=admin?'1':"publication_status='draft' AND creator_person_id=?";
 const guard=(undoOf?" AND NOT EXISTS(SELECT 1 FROM change_history WHERE undo_of_change_id=?)":"")+(proposal?" AND "+approvalPredicate:"");
 const audit=db.prepare("INSERT INTO change_history(change_id,entity_type,entity_id,changed_by_person_id,before_json,after_json,operation,changed_by_role,source,summary,undo_of_change_id) SELECT ?,'item_identifications',item_id,?,?,?, ?,?,'history-editor',?,? FROM items WHERE item_id=? AND publication_status IS ? AND creator_person_id IS ? AND "+permission+" AND "+exactSet('item_persons',cols)+" AND "+exactSet('item_unknown_positions',unknownFields)+" AND "+exactSet('history_identification_layout',layoutFields)+guard).bind(auditId,actor.personId,stable(before),stable(after),undoOf?'undo':'update',actor.role||'congregant',undoOf?'Restore Item Person identifications':'Update ordered Item Person identifications',undoOf,id,item.publication_status,item.creator_person_id,...(admin?[]:[actor.personId]),id,jK,id,jK,id,jU,id,jU,id,jL,id,jL,...(undoOf?[undoOf]:[]),...(proposal?[proposal.id]:[]));
 const insertCols=restore?cols:['item_id',...editableFields];
 if(restore&&after.known.some(r=>cols.some(k=>!Object.hasOwn(r,k))))throw Error('Exact historical association snapshot unavailable');
 const selectCols=insertCols.map(k=>k==='item_id'?'?':"json_extract(j.value,'$."+k+"')").join(',');
 const updateCols=insertCols.filter(k=>!pk.includes(k)).map(k=>safeCol(k)+'=excluded.'+safeCol(k)).join(',');
 await db.batch([
  audit,
  db.prepare("DELETE FROM history_identification_layout WHERE item_id=? AND "+marker).bind(id,auditId),
  db.prepare("DELETE FROM item_persons WHERE item_id=? AND "+marker+" AND NOT EXISTS(SELECT 1 FROM json_each(?) j WHERE "+pk.filter(k=>k!=='item_id').map(k=>"json_extract(j.value,'$."+k+"') IS item_persons."+safeCol(k)).join(' AND ')+")").bind(id,auditId,stable(after.known)),
  db.prepare("INSERT INTO item_persons("+insertCols.map(safeCol).join(',')+") SELECT "+selectCols+" FROM json_each(?) j WHERE "+marker+" ON CONFLICT("+pk.map(safeCol).join(',')+") DO UPDATE SET "+updateCols).bind(id,stable(after.known),auditId),
  db.prepare("INSERT INTO history_identification_layout(item_id,person_id,row_label,identified_by_person_id) SELECT ?,json_extract(j.value,'$.person_id'),json_extract(j.value,'$.row_label'),json_extract(j.value,'$.identified_by_person_id') FROM json_each(?) j WHERE "+marker).bind(id,stable(after.layout),auditId),
  db.prepare("DELETE FROM item_unknown_positions WHERE item_id=? AND "+marker).bind(id,auditId),
  db.prepare("INSERT INTO item_unknown_positions(item_id,row_label,display_order,notes) SELECT ?,json_extract(j.value,'$.row_label'),json_extract(j.value,'$.display_order'),json_extract(j.value,'$.notes') FROM json_each(?) j WHERE "+marker).bind(id,stable(after.unknown),auditId),
  db.prepare("UPDATE change_history SET after_json="+snapshotSql(cols)+" WHERE change_id=?").bind(id,id,id,auditId),
  ...approvalWrites(db,actor,proposal,auditId)
 ]);
 const recorded=await db.prepare('SELECT after_json FROM change_history WHERE change_id=?').bind(auditId).first();
 if(!recorded)throw Error('Identifications changed; reload before saving');
 await verifyApproval(db,proposal,auditId);
 const saved=await identificationSnapshot(db,id);
 if(stable(saved)!==stable(JSON.parse(recorded.after_json)))throw Error('Identification audit readback differs');
 if(restore&&stable(ordered(saved))!==stable(ordered(after)))throw Error('Restored identification readback differs');
 const projection=s=>({known:s.known.map(k=>Object.fromEntries(editableFields.map(f=>[f,k[f]]))),unknown:s.unknown,layout:s.layout});
 if(stable(projection(ordered(saved)))!==stable(projection(ordered(after))))throw Error('Identifications saved but readback differs');
 return readIdentifications(db,actor,id);
}
export async function saveIdentifications(db,actor,id,input,options={}){
 const item=await readEditableItem(db,actor,id),admin=historyAdmin(actor);
 if(!admin&&(item.publication_status!=='draft'||options.proposal))throw Error('Published changes require administrative review');
 const before=await identificationSnapshot(db,id);
 if(input.expected_version!==await version(before))throw Error('Identifications changed; reload before saving');
 if(!Array.isArray(input.positions)||input.positions.length>200)throw Error('Invalid identification positions');
 const known=[],unknown=[],layout=[],ids=new Set();
 const hasRole=(await list(db,'PRAGMA table_info(item_persons)')).some(c=>c.name==='role');
 // Existing role-specific metadata must not be collapsed into a single position.
 if(new Set(before.known.map(p=>p.person_id)).size!==before.known.length)throw Error('Multiple roles for one Person require role-specific staff review');
 const newRole=['photo','photograph'].includes(item.item_type)?'pictured':item.item_type==='object'?'associated':'subject';
 for(const [i,p] of input.positions.entries()){
  if(!p||typeof p!=='object'||(p.notes!=null&&(typeof p.notes!=='string'||p.notes.length>4000)))throw Error('Invalid identification notes');
  const notes=p.notes?.trim()||null,display_order=i+1,row_label=p.row_label??'';
  if(typeof row_label!=='string'||row_label.length>80)throw Error('Invalid row label');
  if(p.kind==='unknown'){unknown.push({row_label,display_order,notes});continue}
  const person_id=p.person_id,identification_status=p.identification_status;
  if(p.kind!=='person'||typeof person_id!=='string'||ids.has(person_id))throw Error('Select each Person at most once');
  const old=before.known.find(k=>k.person_id===person_id),prior=before.layout.find(k=>k.person_id===person_id);
  if(!statuses.has(identification_status)&&old?.identification_status!==identification_status)throw Error('Invalid identification status');
  if(!old&&!await db.prepare('SELECT 1 FROM persons WHERE person_id=? AND '+publicNameRule).bind(person_id).first())throw Error('Person unavailable');
  ids.add(person_id);known.push({person_id,display_order,identification_status,notes,...(hasRole?{role:old?.role||newRole}:{})});
  const changed=!old||old.identification_status!==identification_status||old.notes!==notes||(prior?.row_label||'')!==row_label;
  layout.push({person_id,row_label,identified_by_person_id:changed?(options.proposal?.submittedBy||actor.personId):(prior?.identified_by_person_id||null)});
 }
 return writeSnapshot(db,actor,item,before,ordered({known,unknown,layout}),options);
}
export async function undoIdentification(db,actor,original){
 if(!historyAdmin(actor))throw Error('Administrative Undo permission required');
 const item=await readEditableItem(db,actor,original.entity_id),current=await identificationSnapshot(db,item.item_id);
 const before=JSON.parse(original.before_json),after=JSON.parse(original.after_json);
 if(before.snapshot_version!==2||after.snapshot_version!==2)throw Error('Older identification history lacks an exact snapshot');
 if(stable(current)!==stable(after))throw Error('Identifications changed; restore the latest change first');
 return {verified:true,identifications:await writeSnapshot(db,actor,item,current,before,{undoOf:original.change_id,restore:true})};
}
