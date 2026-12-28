import {requireHistoryActor,historyAdmin,canEditHistoryItem} from './history-editor-auth.js';
const LIMIT=20*1024*1024,CHUNK=1024*1024;
const validPath=p=>typeof p==='string'&&/^assets\/(originals|thumbnails|enhanced)\/ITM[0-9]{6}-[A-Z]{3}-[0-9]+\.[a-z]+$/.test(p);
const hash=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),n=>n.toString(16).padStart(2,'0')).join('');
const mimeFor=path=>path.endsWith('.pdf')?'application/pdf':path.endsWith('.png')?'image/png':path.endsWith('.gif')?'image/gif':path.endsWith('.webp')?'image/webp':'image/jpeg';
const bytesOf=x=>x instanceof Uint8Array?x:new Uint8Array(x);
async function metadata(db,path){
 if(!validPath(path))throw Error('Invalid private asset path');
 return db.prepare('SELECT path,sha256,size_bytes,created_by_person_id,state FROM history_private_assets WHERE path=?').bind(path).first();
}
async function readBytes(db,m){
 if(!m||m.state==='replicated'||!Number.isInteger(m.size_bytes)||m.size_bytes<1||m.size_bytes>LIMIT)throw Error('Private asset unavailable');
 const chunks=Math.ceil(m.size_bytes/CHUNK),bytes=new Uint8Array(m.size_bytes);
 for(let i=0;i<chunks;i+=2){
  const rows=(await db.prepare('SELECT chunk_number,content FROM history_private_asset_chunks WHERE path=? AND chunk_number>=? AND chunk_number<? ORDER BY chunk_number').bind(m.path,i,Math.min(chunks,i+2)).all()).results;
  if(rows.length!==Math.min(2,chunks-i))throw Error('Private asset chunks missing');
  for(const [offset,row] of rows.entries()){
   const n=i+offset,data=bytesOf(row.content);
   if(row.chunk_number!==n||data.length!==Math.min(CHUNK,m.size_bytes-n*CHUNK))throw Error('Private asset chunk differs');
   bytes.set(data,n*CHUNK);
  }
 }
 if(await hash(bytes)!==m.sha256)throw Error('Private asset readback differs');
 return bytes;
}
// This is physical storage for pending draft originals, not KV: no expiry and no
// public GitHub write until an administrator has actually published the Item.
export function historyPrivateStorage(db,actor){
 requireHistoryActor(actor);
 return {
  async putImmutable(path,bytes,sha){
   if(!validPath(path)||!(bytes instanceof Uint8Array)||bytes.length<1||bytes.length>LIMIT||await hash(bytes)!==sha)throw Error('Invalid private asset');
   await db.prepare("INSERT INTO history_private_assets(path,sha256,size_bytes,created_by_person_id) VALUES(?,?,?,?) ON CONFLICT(path) DO NOTHING").bind(path,sha,bytes.length,actor.personId).run();
   const m=await metadata(db,path);
   if(!m||m.created_by_person_id!==actor.personId||m.sha256!==sha||m.size_bytes!==bytes.length||m.state==='replicated')throw Error('Existing private asset not overwritten');
   if(m.state==='ready'){await readBytes(db,m);return}
   for(let i=0;i<bytes.length;i+=CHUNK){
    await db.prepare("INSERT INTO history_private_asset_chunks(path,chunk_number,content) VALUES(?,?,?) ON CONFLICT(path,chunk_number) DO NOTHING").bind(path,i/CHUNK,bytes.slice(i,i+CHUNK).buffer).run();
   }
   await readBytes(db,m);
   await db.prepare("UPDATE history_private_assets SET state='ready' WHERE path=? AND state='writing' AND sha256=? AND created_by_person_id=?").bind(path,sha,actor.personId).run();
   if((await metadata(db,path))?.state!=='ready')throw Error('Private asset registration failed');
  },
  async readExisting(path){
   const m=await metadata(db,path);
   if(!m||m.created_by_person_id!==actor.personId||m.state!=='ready')return null;
   return readBytes(db,m);
  },
  async readVerified(path,sha){
   const m=await metadata(db,path);
   if(!m||m.state!=='ready'||m.sha256!==sha||m.created_by_person_id!==actor.personId)throw Error('Private asset unavailable');
   return readBytes(db,m);
  }
 };
}
// The public read route can serve bytes only if the canonical Item was published,
// never because someone guessed a storage path or has an unconfirmed draft ticket.
export async function publishedPrivateAsset(db,path){
 if(!validPath(path))return null;
 const withdrawn=await db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='history_withdrawn_derivatives'").bind().first();
 if(withdrawn&&await db.prepare('SELECT 1 FROM history_withdrawn_derivatives WHERE github_path=?').bind(path).first())return null;
 const m=await db.prepare("SELECT a.path,a.sha256,a.size_bytes,a.created_by_person_id,a.state FROM history_private_assets a JOIN item_files f ON f.github_path=a.path JOIN items i ON i.item_id=f.item_id WHERE a.path=? AND a.state IN ('ready','replicated') AND f.verification_status='verified' AND i.publication_status='published'").bind(path).first();
 if(!m)return null;
 let data;
 if(m.state==='ready'){
  try{data=await readBytes(db,m)}catch(e){
   const current=await metadata(db,path);if(current?.state!=='replicated')throw e;
  }
 }
 // Recheck publication after reading all chunks.
 if(!await db.prepare("SELECT 1 FROM item_files f JOIN items i ON i.item_id=f.item_id WHERE f.github_path=? AND f.verification_status='verified' AND i.publication_status='published'").bind(path).first())return null;
 if(withdrawn&&await db.prepare('SELECT 1 FROM history_withdrawn_derivatives WHERE github_path=?').bind(path).first())return null;
 if(!data)return {redirectPath:path,sha256:m.sha256};
 return {bytes:data,sha256:m.sha256,mime:mimeFor(path)};
}
// Owned drafts and staff can inspect verified registered files without placing
// a private draft URL on the public site. The requested path must belong to the Item.
export async function editorHistoryAsset(db,actor,id,path){
 if(!await canEditHistoryItem(db,actor,id))return null;
 if(typeof path!=='string'||!/^assets\/(originals|thumbnails|enhanced)\/[a-zA-Z0-9_. -]+$/.test(path)||path.includes('..'))return null;
 if(!await db.prepare("SELECT 1 FROM item_files WHERE item_id=? AND github_path=? AND verification_status='verified' AND role IN ('original','enhanced','thumbnail')").bind(id,path).first())return null;
 const m=validPath(path)?await metadata(db,path):null;
 if(m?.state==='ready'){
  try{return {bytes:await readBytes(db,m),mime:mimeFor(path)}}catch(e){
   if((await metadata(db,path))?.state!=='replicated')throw e;
  }
 }
 if(m&&m.state!=='replicated'&&(await metadata(db,path))?.state!=='replicated')return null;
 return {redirectPath:path};
}
// Replication is AFTER publication and staff approval. A failed replica never
// deletes the verified private copy: the publication-gated route is the fallback.
export async function replicatePublishedAssets(db,actor,id,publicStorage){
 if(!historyAdmin(actor))throw Error('Administrative publication permission required');
 const installed=await db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='history_withdrawn_derivatives'").bind().first();
 const rows=(await db.prepare("SELECT a.path,a.sha256,a.size_bytes,a.created_by_person_id,a.state FROM history_private_assets a JOIN item_files f ON f.github_path=a.path JOIN items i ON i.item_id=f.item_id WHERE i.item_id=? AND i.publication_status='published' AND a.state='ready' AND f.verification_status='verified'"+(installed?" AND NOT EXISTS(SELECT 1 FROM history_withdrawn_derivatives w WHERE w.item_id=i.item_id AND w.github_path=a.path)":"")).bind(id).all()).results;
 for(const m of rows){
  const file=await publishedPrivateAsset(db,m.path);
  if(!file)throw Error('Publication changed before replication');
  if(file.redirectPath)continue;
  await publicStorage.putImmutable(m.path,file.bytes,m.sha256);
  const checked=await publicStorage.readVerified(m.path,m.sha256);
  if(checked.length!==m.size_bytes||await hash(checked)!==m.sha256)throw Error('Public asset verification failed');
  const hasRevision=await db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='history_cache_revision'").bind().first();
  await db.batch([
   db.prepare("UPDATE history_private_assets SET state='replicated' WHERE path=? AND sha256=? AND state='ready'").bind(m.path,m.sha256),
   db.prepare("DELETE FROM history_private_asset_chunks WHERE path=? AND EXISTS(SELECT 1 FROM history_private_assets WHERE path=? AND state='replicated' AND sha256=?)").bind(m.path,m.path,m.sha256),
   ...(hasRevision?[db.prepare('UPDATE history_cache_revision SET revision=revision+1 WHERE id=1').bind()]:[])
  ]);
  if((await metadata(db,m.path))?.state!=='replicated')throw Error('Replication state readback failed');
 }
 return rows.length;
}
