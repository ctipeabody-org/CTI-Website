// Living Directory portrait transactions. Private version bytes remain in the
// existing portrait_versions table; the journal only holds recovery pointers.
const eligible="life_status='living' AND membership_status='Current'";
const latestSql="SELECT h.change_id,a.replacement_sha256 FROM change_history h JOIN change_asset_history a ON a.change_id=h.change_id WHERE h.entity_type='Person' AND h.entity_id=? AND a.asset_slot='portrait' ORDER BY h.changed_at DESC,h.rowid DESC LIMIT 1";
const canonical=id=>'assets/portraits/'+id+'.jpg';
const identity=id=>{if(!/^P[0-9]+$/.test(id))throw Error('Invalid Person ID')};
const digest=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');
const hashOf=async file=>file?digest(file.bytes):null;
const journal=(db,id)=>db.prepare('SELECT * FROM directory_portrait_recovery WHERE person_id=?').bind(id).first();
const guard=sql=>'SELECT CASE WHEN '+sql+' THEN 1 ELSE abs(-9223372036854775808) END';

export function validatePortraitJpeg(bytes){
 // Inspect the actual JPEG frame, not the client-supplied MIME or extension.
 if(!(bytes instanceof Uint8Array)||bytes.length<20||bytes.length>675000||bytes[0]!==255||bytes[1]!==216||bytes.at(-2)!==255||bytes.at(-1)!==217)throw Error('Select a normalized 600 × 800 JPEG portrait');
 let i=2,frame=false;
 while(i<bytes.length-2){
  if(bytes[i++]!==255)throw Error('Invalid JPEG');
  while(bytes[i]===255)i++;
  const marker=bytes[i++];if(marker===0xda){if(!frame||i+2>bytes.length)throw Error('Invalid JPEG frame');const n=(bytes[i]<<8)|bytes[i+1];if(n<2||i+n>=bytes.length-2)throw Error('Invalid JPEG scan');return}
  if(marker===0xd9||marker===0||marker===0xd8||i+2>bytes.length)throw Error('Invalid JPEG marker');
  const len=(bytes[i]<<8)|bytes[i+1];if(len<2||i+len>bytes.length-2)throw Error('Invalid JPEG segment');
  if([0xc0,0xc1,0xc2].includes(marker)){
   if(frame||len<8||bytes[i+2]!==8)throw Error('Invalid JPEG frame');
   const height=(bytes[i+3]<<8)|bytes[i+4],width=(bytes[i+5]<<8)|bytes[i+6];
   if(width!==600||height!==800)throw Error('Portrait must be 600 × 800 pixels');frame=true;
  }
  i+=len;
 }
 throw Error('Invalid JPEG scan');
}

async function baseState(db,id,requireCurrent=true){
 identity(id);
 const p=await db.prepare('SELECT public_portrait FROM persons WHERE person_id=?'+(requireCurrent?' AND '+eligible:'')).bind(id).first();
 if(!p)throw Error('Current living Person required');
 const latest=await db.prepare(latestSql).bind(id).first();
 return {path:p.public_portrait,revision:latest?.change_id??null,hash:latest?.replacement_sha256??null};
}
export async function portraitState(db,id){
 const state=await baseState(db,id),pending=await journal(db,id);
 const versions=(await db.prepare("SELECT DISTINCT v.filename,v.version_number,v.archived_at FROM portrait_versions v JOIN change_asset_history a ON a.previous_version_path=v.filename AND a.asset_slot='portrait' JOIN change_history h ON h.change_id=a.change_id AND h.entity_type='Person' AND h.entity_id=v.person_id WHERE v.person_id=? ORDER BY v.version_number DESC LIMIT 30").bind(id).all()).results;
 return {path:state.path,revision:state.revision,versions,recovery:pending?{state:pending.state,canRecover:pending.state==='recovery_required'||pending.started_epoch<=Math.floor(Date.now()/1000)-600}:null};
}
async function version(db,id,filename,successfulOnly=false){
 if(typeof filename!=='string'||!/^P[0-9]+-v[0-9]+\.jpg$/.test(filename))throw Error('Invalid portrait version');
 const r=await db.prepare("SELECT v.filename,v.jpeg_bytes,v.sha256 FROM portrait_versions v WHERE v.person_id=? AND v.filename=?"+(successfulOnly?" AND EXISTS(SELECT 1 FROM change_asset_history a JOIN change_history h ON h.change_id=a.change_id WHERE a.previous_version_path=v.filename AND a.asset_slot='portrait' AND h.entity_type='Person' AND h.entity_id=v.person_id)":"")).bind(id,filename).first();
 if(!r)throw Error('Private portrait version unavailable');
 const bytes=new Uint8Array(r.jpeg_bytes);
 if(await digest(bytes)!==r.sha256)throw Error('Private portrait version integrity check failed');
 return {filename:r.filename,bytes,hash:r.sha256};
}
export const previousPortrait=async(db,id,filename)=>(await version(db,id,filename,true)).bytes;

async function removeJournal(db,id,op){await db.prepare('DELETE FROM directory_portrait_recovery WHERE person_id=? AND operation_id=?').bind(id,op).run()}
async function readRemote(remote,path){return remote.get(path)}
async function matches(file,stored){return (await hashOf(file))===(stored?.hash??null)}
async function rollback(db,remote,row){
 const id=row.person_id,path=canonical(id),currentState=await baseState(db,id,false);
 if(currentState.path!==row.expected_path||currentState.revision!==row.expected_revision)throw Error('Person portrait changed independently; office review required');
 const prior=row.prior_version?await version(db,id,row.prior_version):null;
 const next=row.next_version?await version(db,id,row.next_version):null;
 const current=await readRemote(remote,path);
 if(!await matches(current,prior)){
  if(!await matches(current,next))throw Error('Canonical portrait changed independently; office review required');
  if(prior)await remote.put(path,prior.bytes,current?.sha);
  else if(current)await remote.remove(path,current.sha);
 }
 if(!await matches(await readRemote(remote,path),prior))throw Error('Previous portrait could not be verified');
 await removeJournal(db,id,row.operation_id);
}
export async function recoverPortrait({db,remote,id}){
 const row=await journal(db,id);if(!row)return {ok:true,recovered:false};
 const claimed=await db.prepare("UPDATE directory_portrait_recovery SET state='recovering',started_epoch=unixepoch('now') WHERE person_id=? AND operation_id=? AND (state='recovery_required' OR started_epoch<=unixepoch('now')-600)").bind(id,row.operation_id).run();
 if(claimed.meta.changes!==1)throw Error('Portrait operation is still in progress; try again later');
 try{
  // A preparing journal has no version pointers and cannot have started an
  // external write; its CAS transition to ready is now blocked.
  if(!row.prior_version&&!row.next_version)await removeJournal(db,id,row.operation_id);
  else await rollback(db,remote,row);
  return {ok:true,recovered:true};
 }catch(e){await db.prepare("UPDATE directory_portrait_recovery SET state='recovery_required' WHERE person_id=? AND operation_id=?").bind(id,row.operation_id).run();throw e}
}

export async function replaceLivingPortrait({db,remote,archive,id,actorId,role,bytes,expectedPath,expectedRevision,undoOf=null,restoreVersion=null,expectedRestoreHash=null}){
 const state=await baseState(db,id);
 if(state.path!==expectedPath||state.revision!==expectedRevision)throw Error('Portrait changed; reload');
 if(undoOf&&undoOf!==state.revision)throw Error('A newer portrait change exists');
 if(state.path&&state.path!==canonical(id))throw Error('Noncanonical portrait requires office review');
 if(restoreVersion){bytes=await previousPortrait(db,id,restoreVersion);if(expectedRestoreHash&&await digest(bytes)!==expectedRestoreHash)throw Error('Archived portrait does not match the audited version')}
 else if(bytes)validatePortraitJpeg(bytes);
 if(bytes===undefined)throw Error('Missing portrait');
 const op=crypto.randomUUID(),path=canonical(id);
 // Atomic per-Person lock. No GitHub mutation until both versions are durable.
 try{await db.prepare("INSERT INTO directory_portrait_recovery(person_id,operation_id,expected_path,expected_revision,state) VALUES(?,?,?,?,'preparing')").bind(id,op,state.path,state.revision).run()}catch{throw Error('An unfinished portrait operation exists; recover it before retrying')}
 let armed=false;
 try{
  const verifiedState=await baseState(db,id);
  if(verifiedState.path!==state.path||verifiedState.revision!==state.revision)throw Error('Portrait changed; reload');
  const current=await readRemote(remote,path);
  if(Boolean(current)!==Boolean(state.path))throw Error('Canonical reference and file differ; office review required');
  const priorHash=await hashOf(current),newHash=bytes?await digest(bytes):null;
  if(state.revision&&priorHash!==state.hash)throw Error('Canonical portrait changed independently; office review required');
  if(priorHash===newHash){await removeJournal(db,id,op);return {ok:true,verified:true,unchanged:true,revision:state.revision}}
  const prior=current?await archive(id,actorId,current.bytes):null;
  const next=bytes?await archive(id,actorId,bytes):null;
  const ready=await db.prepare("UPDATE directory_portrait_recovery SET prior_version=?,next_version=?,state='ready',started_epoch=unixepoch('now') WHERE person_id=? AND operation_id=? AND state='preparing'").bind(prior?.filename??null,next?.filename??null,id,op).run();
  if(ready.meta.changes!==1)throw Error('Portrait recovery interrupted the operation');
  armed=true;
  if(bytes)await remote.put(path,bytes,current?.sha);else if(current)await remote.remove(path,current.sha);
  if((await hashOf(await readRemote(remote,path)))!==newHash)throw Error('Published portrait verification failed');
  const after=bytes?path:null;
  const stmt=db.prepare(guard("EXISTS(SELECT 1 FROM directory_portrait_recovery WHERE person_id=? AND operation_id=? AND state='ready') AND EXISTS(SELECT 1 FROM persons WHERE person_id=? AND "+eligible+" AND public_portrait IS ?) AND (SELECT change_id FROM ("+latestSql+")) IS ? AND (? IS NULL OR NOT EXISTS(SELECT 1 FROM change_history WHERE undo_of_change_id=?))")).bind(id,op,id,state.path,id,state.revision,undoOf,undoOf);
  await db.batch([stmt,
   db.prepare("INSERT INTO change_history(change_id,entity_type,entity_id,operation,changed_by_person_id,changed_by_role,source,before_json,after_json,undo_of_change_id,summary) VALUES(?,'Person',?,?,?,?,?,?,?,?,?)").bind(op,id,undoOf?'undo':'update',actorId,role,'Portrait',JSON.stringify({public_portrait:state.path}),JSON.stringify({public_portrait:after}),undoOf,undoOf||restoreVersion?'Portrait restored':'Portrait updated'),
   db.prepare('INSERT INTO change_asset_history(asset_change_id,change_id,asset_slot,canonical_path,previous_version_path,replacement_version_path,previous_sha256,replacement_sha256) VALUES(?,?,?,?,?,?,?,?)').bind(crypto.randomUUID(),op,'portrait',path,prior?.filename??null,next?.filename??null,priorHash,newHash),
   db.prepare('UPDATE persons SET public_portrait=? WHERE person_id=?').bind(after,id),
   db.prepare('DELETE FROM directory_portrait_recovery WHERE person_id=? AND operation_id=?').bind(id,op)]);
  return {ok:true,verified:true,changeId:op,revision:op};
 }catch(e){
  if(!armed){await db.prepare("DELETE FROM directory_portrait_recovery WHERE person_id=? AND operation_id=? AND state='preparing'").bind(id,op).run();throw e}
  // A commit response can be lost even after D1 commits. Never roll back a
  // committed change, nor overwrite a remote file with an unrelated hash.
  const row=await journal(db,id);
  if(!row&&await db.prepare('SELECT change_id FROM change_history WHERE change_id=?').bind(op).first())return {ok:true,verified:true,changeId:op,revision:op};
  if(!row||row.operation_id!==op||row.state!=='ready')throw Error('Portrait outcome uncertain; reload and contact the office if needed');
  try{await rollback(db,remote,row)}catch{await db.prepare("UPDATE directory_portrait_recovery SET state='recovery_required' WHERE person_id=? AND operation_id=?").bind(id,op).run();throw Error('Portrait upload incomplete; restore the previous portrait using Recover portrait before retrying')}
  throw Error('Portrait not saved; previous portrait verified and retained. '+e.message);
 }
}
