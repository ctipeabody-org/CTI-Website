import {requireHistoryActor,historyAdmin} from './history-editor-auth.js';
import {readHistory} from './history-public.js';
import {readEditableItem,saveItemMetadata} from './history-item-editor.js';
import {archiveDetail,saveArchive,validateArchive,membershipHasNotes} from './history-archive-editor.js';
import {identificationSnapshot,readIdentifications,saveIdentifications} from './history-identification-editor.js';
const itemFields=['title','caption','description','date_label','transcript'];
const archiveFields=['title','description','date_label','cover_item_id','key_item_id','item_ids'];
const fullItemFields=['item_id','item_type','publication_status','creator_person_id','title','caption','description','date_label','provenance','transcript'];
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const pick=(x,keys)=>Object.fromEntries(keys.map(k=>[k,x[k]??null]));
const all=async(db,q,...args)=>(await db.prepare(q).bind(...args).all()).results;
async function publicRecord(db,kind,id,data=null){
 const h=data||await readHistory(db);
 if(kind==='archive'){
  const a=h.archives.find(x=>x.archive_id===id);if(!a)throw Error('Published Archive unavailable');
  const members=h.memberships.filter(m=>m.archive_id===id).map(m=>({item_id:m.item_id,title:h.items.find(i=>i.item_id===m.item_id)?.title||m.item_id}));
  return {...pick(a,['archive_id','collection_type','title','description','date_label','cover_item_id','cover_person_id','key_item_id']),item_ids:members.map(m=>m.item_id),members};
 }
 if(!['item','identification'].includes(kind))throw Error('Invalid proposal type');
 const i=h.items.find(x=>x.item_id===id);if(!i)throw Error('Published Item unavailable');
 return {...pick(i,['item_id',...itemFields]),...(kind==='identification'?{identifications:i.identifications.map(p=>pick(p,['person_id','display_name','display_order']))}:{})};
}
async function canonicalExpected(db,kind,id){
 if(kind==='item')return db.prepare('SELECT '+fullItemFields.join(',')+' FROM items WHERE item_id=?').bind(id).first();
 if(kind==='identification')return identificationSnapshot(db,id);
 const scalar=await db.prepare("SELECT collection_id,presentation_type,title,description,date_label,cover_item_id,cover_person_id,key_item_id,publication_status,appear_on_timeline,obituary_person_id FROM item_collections WHERE collection_id=?").bind(id).first();
 return {scalar,members:await all(db,'SELECT item_id,display_order,'+(await membershipHasNotes(db)?'notes':'NULL AS notes')+' FROM item_collection_memberships WHERE collection_id=? ORDER BY display_order,item_id',id)};
}
export async function proposalRecord(db,actor,kind,id){requireHistoryActor(actor);return publicRecord(db,kind,id)}
export async function submitProposal(db,actor,input){
 requireHistoryActor(actor);
 const {kind,id}=input,reason=typeof input.reason==='string'?input.reason.trim():'';
 if(!reason||reason.length>4000)throw Error('Explain the correction');
 const h=await readHistory(db),before=await publicRecord(db,kind,id,h),expected=await canonicalExpected(db,kind,id);
 if(!equal(input.expected_public,before))throw Error('Published record changed; reload before submitting');
 const patch=input.patch;
 if(!patch||typeof patch!=='object'||Array.isArray(patch)||!Object.keys(patch).length)throw Error('No proposed changes');
 if(kind==='identification'){
  if(Object.keys(patch).some(k=>!['person_id','position','row_label'].includes(k)))throw Error('Invalid identification suggestion');
  if(typeof patch.person_id!=='string'||!await db.prepare("SELECT 1 FROM persons WHERE person_id=? AND (life_status='deceased' OR membership_status='Current' OR NULLIF(trim(public_biography),'') IS NOT NULL OR NULLIF(trim(public_portrait),'') IS NOT NULL)").bind(patch.person_id).first())throw Error('Person unavailable');
  if(expected.known.some(p=>p.person_id===patch.person_id))throw Error('Person already identified; contact the reviewer to correct an existing association');
  if(patch.position!=null&&(!Number.isInteger(patch.position)||patch.position<1||patch.position>201))throw Error('Invalid position');
  if(typeof(patch.row_label??'')!=='string'||(patch.row_label||'').length>80)throw Error('Invalid row');
 }else{
  const allowed=kind==='item'?itemFields:archiveFields;
  for(const [k,v] of Object.entries(patch)){
   if(!allowed.includes(k))throw Error('Invalid correction field');
   if(k==='item_ids'){
    if(!Array.isArray(v)||v.length>200||new Set(v).size!==v.length||v.some(id=>!h.items.some(i=>i.item_id===id)))throw Error('Only visible published Items may be proposed');
   }else if(v!==null&&(typeof v!=='string'||v.length>50000))throw Error('Invalid proposed text');
   if(k==='title'&&!v?.trim())throw Error('Title required');
  }
  if(Object.entries(patch).every(([k,v])=>equal(v,before[k])))throw Error('No changed values');
  if(kind==='archive'){
   const a={...before,...patch,publication_status:'published'};
   if(Object.hasOwn(patch,'cover_item_id')&&patch.cover_item_id)a.cover_person_id=null;
   validateArchive(a);
  }
 }
 const proposal_id=crypto.randomUUID();
 await db.prepare("INSERT INTO history_edit_proposals(proposal_id,kind,entity_id,submitted_by_person_id,public_before_json,expected_json,patch_json,reason) VALUES(?,?,?,?,?,?,?,?)").bind(proposal_id,kind,id,actor.personId,JSON.stringify(before),JSON.stringify(expected),JSON.stringify(patch),reason).run();
 const saved=await db.prepare("SELECT proposal_id,status,submitted_by_person_id,patch_json FROM history_edit_proposals WHERE proposal_id=?").bind(proposal_id).first();
 if(saved?.submitted_by_person_id!==actor.personId||saved.status!=='pending'||saved.patch_json!==JSON.stringify(patch))throw Error('Proposal readback failed');
 return {proposal_id,status:'pending'};
}
export async function listProposals(db,actor){
 const admin=historyAdmin(actor);
 const rows=await all(db,"SELECT q.proposal_id,q.kind,q.entity_id,q.submitted_at,q.status,q.public_before_json,q.patch_json,q.reason,q.review_note,q.reviewed_at,p.display_name AS submitted_by, suggestion.display_name AS proposed_person_name FROM history_edit_proposals q JOIN persons p ON p.person_id=q.submitted_by_person_id LEFT JOIN persons suggestion ON q.kind='identification' AND suggestion.person_id=json_extract(q.patch_json,'$.person_id') "+(admin?'':"WHERE q.submitted_by_person_id=? ")+"ORDER BY CASE q.status WHEN 'pending' THEN 0 ELSE 1 END,q.submitted_at DESC LIMIT 100",...(admin?[]:[actor.personId]));
 return rows.map(({public_before_json,patch_json,...p})=>({...p,before:JSON.parse(public_before_json),patch:JSON.parse(patch_json)}));
}
export async function reviewProposal(db,actor,id,input){
 if(!historyAdmin(actor))throw Error('Rabbi or Secretary approval required');
 const q=await db.prepare('SELECT * FROM history_edit_proposals WHERE proposal_id=?').bind(id).first();
 if(!q||q.status!=='pending')throw Error('Proposal already reviewed or unavailable');
 const note=typeof input.note==='string'?input.note.trim():'';
 if(note.length>4000)throw Error('Review note too long');
 if(input.decision==='reject'){
  const r=await db.prepare("UPDATE history_edit_proposals SET status='rejected',reviewed_by_person_id=?,reviewed_at=CURRENT_TIMESTAMP,review_note=? WHERE proposal_id=? AND status='pending'").bind(actor.personId,note||null,id).run();
  if(r.meta.changes!==1)throw Error('Proposal changed; reload');
 }else if(input.decision==='approve'){
  const before=JSON.parse(q.public_before_json),patch=JSON.parse(q.patch_json),expected=JSON.parse(q.expected_json);
  if(!equal(await publicRecord(db,q.kind,q.entity_id),before)||!equal(await canonicalExpected(db,q.kind,q.entity_id),expected))throw Error('Record changed after submission; reload and reject or request a new proposal');
  const proposal={id,note,submittedBy:q.submitted_by_person_id};
  if(q.kind==='item'){
   const current=await readEditableItem(db,actor,q.entity_id);
   if(!equal(current,expected))throw Error('Record changed; reload');
   await saveItemMetadata(db,actor,q.entity_id,{expected:current,values:{...pick(current,['title','caption','description','date_label','provenance','transcript']),...patch},publication_status:'published'},null,proposal);
  }else if(q.kind==='archive'){
   const a=await archiveDetail(db,actor,q.entity_id);
   if(!equal(await canonicalExpected(db,q.kind,q.entity_id),expected))throw Error('Record changed; reload');
   let changes={...patch};
   if(Object.hasOwn(patch,'cover_item_id')&&patch.cover_item_id)changes.cover_person_id=null;
   await saveArchive(db,actor,{archive_id:q.entity_id,expected_version:a.version,collection_type:a.collection_type,title:a.title,description:a.description,date_label:a.date_label,cover_item_id:a.cover_item_id,cover_person_id:a.cover_person_id,key_item_id:a.key_item_id,item_ids:a.members.map(m=>m.item_id),appear_on_timeline:!!a.appear_on_timeline,obituary_person_id:a.obituary_person_id,publication_status:'published',...changes},null,{proposal});
  }else{
   const current=await readIdentifications(db,actor,q.entity_id),positions=current.positions.map(x=>({...x}));
   if(!equal(await canonicalExpected(db,q.kind,q.entity_id),expected))throw Error('Record changed; reload');
   const n=patch.position==null?positions.length:patch.position-1;
   if(n>positions.length)throw Error('Suggested position unavailable; reviewer must correct directly');
   const row={kind:'person',person_id:patch.person_id,row_label:patch.row_label??'',identification_status:'confirmed',notes:q.reason};
   if(positions[n]?.kind==='unknown'){row.row_label=row.row_label||positions[n].row_label;positions[n]=row}
   else positions.splice(n,0,row);
   await saveIdentifications(db,actor,q.entity_id,{expected_version:current.version,positions},{proposal});
  }
 }else throw Error('Choose approval or rejection');
 const saved=await db.prepare('SELECT status,reviewed_by_person_id,review_note,change_id FROM history_edit_proposals WHERE proposal_id=?').bind(id).first();
 if(saved?.status!==(input.decision==='approve'?'approved':'rejected')||saved.reviewed_by_person_id!==actor.personId||(saved.status==='approved'&&!saved.change_id))throw Error('Review readback failed');
 return {verified:true,...saved};
}
