import {historyAdmin} from './history-editor-auth.js';
import {readEditableItem} from './history-item-editor.js';
const all=async(db,q,...args)=>(await db.prepare(q).bind(...args).all()).results;
const fields=['role','sequence','revision','github_path','sha256','size_bytes','width','height','verification_status'];
const rows=async(db,id)=>all(db,"SELECT "+fields.join(',')+" FROM item_files WHERE item_id=? AND role IN ('original','enhanced','thumbnail') ORDER BY role,sequence,revision",id);
const withdrawn=async(db,id)=>all(db,'SELECT github_path,change_id FROM history_withdrawn_derivatives WHERE item_id=? ORDER BY github_path',id);
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const sortRows=a=>[...a].sort((x,y)=>x.role.localeCompare(y.role)||x.sequence-y.sequence||x.revision-y.revision);
export async function undoEnhancement(db,actor,original){
 if(!historyAdmin(actor))throw Error('Administrative Undo permission required');
 const id=original.entity_id,item=await readEditableItem(db,actor,id),registered=await rows(db,id),old=await withdrawn(db,id);
 const before=JSON.parse(original.before_json),after=JSON.parse(original.after_json);
 let targets,restore=false;
 if(original.summary==='Add verified enhanced Item and regenerated thumbnail'){
  if(!Array.isArray(before)||!Array.isArray(after.new_files)||after.new_files.length!==2)throw Error('Exact enhancement snapshot unavailable');
  const added=after.new_files.map(f=>({role:f.role,sequence:1,revision:after.revision,github_path:f.path,sha256:f.sha256,size_bytes:f.size_bytes,width:f.width,height:f.height,verification_status:'verified'}));
  const expected=[...before,...added],expectedPaths=new Set(expected.map(f=>f.github_path));
  if(!equal(sortRows(registered.filter(f=>expectedPaths.has(f.github_path))),sortRows(expected))||registered.some(f=>!expectedPaths.has(f.github_path)&&!old.some(w=>w.github_path===f.github_path))||added.some(f=>!['enhanced','thumbnail'].includes(f.role)))throw Error('Later asset change exists; restore latest version first');
  targets=added.map(f=>f.github_path);
  if(targets.some(p=>old.some(w=>w.github_path===p)))throw Error('Enhancement already withdrawn');
  const prior=registered.filter(f=>!targets.includes(f.github_path)&&!old.some(w=>w.github_path===f.github_path));
  if(!prior.some(f=>f.role==='thumbnail'&&f.verification_status==='verified'&&((f.width===800&&f.height===600)||(f.width===600&&f.height===800))))throw Error('No verified previous thumbnail; regenerate one before withdrawal');
 }else if(original.summary==='Withdraw enhanced Item version'||original.summary==='Restore enhanced Item version'){
  if(!equal(registered,after.registered)||!equal(old,after.withdrawn))throw Error('Asset selection changed; restore latest change first');
  targets=after.targets;restore=original.summary==='Withdraw enhanced Item version';
  if(!Array.isArray(targets)||targets.length!==2||targets.some(p=>!registered.some(f=>f.github_path===p&&['enhanced','thumbnail'].includes(f.role))))throw Error('Invalid restoration snapshot');
 }else throw Error('Unsupported asset history');
 const auditId=crypto.randomUUID(),marker="EXISTS(SELECT 1 FROM change_history WHERE change_id=?)";
 const next=restore?old.filter(w=>!targets.includes(w.github_path)):[...old,...targets.map(github_path=>({github_path,change_id:auditId}))].sort((a,b)=>a.github_path.localeCompare(b.github_path));
 const current={registered,withdrawn:old,targets},wanted={registered,withdrawn:next,targets};
 const match="(SELECT count(*) FROM item_files WHERE item_id=? AND role IN ('original','enhanced','thumbnail'))=json_array_length(?) AND NOT EXISTS(SELECT 1 FROM item_files f WHERE f.item_id=? AND f.role IN ('original','enhanced','thumbnail') AND NOT EXISTS(SELECT 1 FROM json_each(?) j WHERE "+fields.map(k=>"json_extract(j.value,'$."+k+"') IS f."+k).join(' AND ')+"))";
 const exact="(SELECT count(*) FROM history_withdrawn_derivatives WHERE item_id=?)=json_array_length(?) AND NOT EXISTS(SELECT 1 FROM history_withdrawn_derivatives w WHERE w.item_id=? AND NOT EXISTS(SELECT 1 FROM json_each(?) j WHERE json_extract(j.value,'$.github_path')=w.github_path AND json_extract(j.value,'$.change_id')=w.change_id))";
 const audit=db.prepare("INSERT INTO change_history(change_id,entity_type,entity_id,changed_by_person_id,before_json,after_json,operation,changed_by_role,source,summary,undo_of_change_id) SELECT ?,'item_files',item_id,?,?,?,'undo',?,'history-editor',?,? FROM items WHERE item_id=? AND publication_status IS ? AND NOT EXISTS(SELECT 1 FROM change_history WHERE undo_of_change_id=?) AND "+match+" AND "+exact).bind(auditId,actor.personId,JSON.stringify(current),JSON.stringify(wanted),actor.role,restore?'Restore enhanced Item version':'Withdraw enhanced Item version',original.change_id,id,item.publication_status,original.change_id,id,JSON.stringify(registered),id,JSON.stringify(registered),id,JSON.stringify(old),id,JSON.stringify(old));
 const writes=restore?targets.map(p=>db.prepare("DELETE FROM history_withdrawn_derivatives WHERE item_id=? AND github_path=? AND "+marker).bind(id,p,auditId)):targets.map(p=>db.prepare("INSERT INTO history_withdrawn_derivatives(item_id,github_path,change_id) SELECT ?,?,? WHERE "+marker).bind(id,p,auditId,auditId));
 const revision=await db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='history_cache_revision'").bind().first();
 await db.batch([audit,...writes,...(revision?[db.prepare("UPDATE history_cache_revision SET revision=revision+1 WHERE id=1 AND "+marker).bind(auditId)]:[])]);
 if(!await db.prepare('SELECT 1 FROM change_history WHERE change_id=?').bind(auditId).first()||!equal(await withdrawn(db,id),next)||!equal(await rows(db,id),registered))throw Error('Asset Undo could not be verified; reload');
 return {verified:true,item_id:id,withdrawn:next.map(w=>w.github_path)};
}
