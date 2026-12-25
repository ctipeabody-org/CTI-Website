import {readEditableItem} from './history-item-editor.js';
// Pure validation foundation; no public or private storage writes.
export async function inspectHistoryFile(bytes,role){
 if(!(bytes instanceof Uint8Array)||bytes.length===0||bytes.length>20*1024*1024)throw Error('File must contain 1 byte to 20 MiB');
 if(!['original','enhanced','thumbnail'].includes(role))throw Error('Invalid file role');
 const jpeg=bytes[0]===255&&bytes[1]===216&&bytes[2]===255;
 const png=bytes.length>=24&&[137,80,78,71,13,10,26,10].every((n,i)=>bytes[i]===n);
 const pdf=bytes.length>=5&&String.fromCharCode(...bytes.slice(0,5))==='%PDF-';
 const gif=bytes.length>=10&&['GIF87a','GIF89a'].includes(String.fromCharCode(...bytes.slice(0,6)));
 const webp=bytes.length>=12&&String.fromCharCode(...bytes.slice(0,4))==='RIFF'&&String.fromCharCode(...bytes.slice(8,12))==='WEBP';
 if(!(jpeg||png||pdf||gif||webp))throw Error('Unsupported file signature');
 if(role==='thumbnail'&&!jpeg)throw Error('Thumbnail must be JPEG');
 const sha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),n=>n.toString(16).padStart(2,'0')).join('');
 return {role,sha256,size_bytes:bytes.length,extension:jpeg?'jpg':png?'png':pdf?'pdf':gif?'gif':'webp'};
}

export function jpegDimensions(b){
 let i=2;
 while(i+4<b.length){
  if(b[i++]!==255)break;
  while(b[i]===255)i++;
  const m=b[i++];if(m===217||m===218)break;
  if(m===1||(m>=208&&m<=215))continue;
  const n=b[i]*256+b[i+1];if(n<2||i+n>b.length)break;
  if([192,193,194,195,197,198,199,201,202,203,205,206,207].includes(m)&&n>=8)return {height:b[i+3]*256+b[i+4],width:b[i+5]*256+b[i+6]};
  i+=n;
 }
 throw Error('Invalid JPEG dimensions');
}
export async function registerOriginalAndThumbnail(db,actor,id,original,thumbnail,storage){
 const item=await readEditableItem(db,actor,id);
 if(item.publication_status!=='draft')throw Error('Draft required');
 const o=await inspectHistoryFile(original,'original'),t=await inspectHistoryFile(thumbnail,'thumbnail');
 const dim=jpegDimensions(thumbnail);
 if(dim.width!==800||dim.height!==600)throw Error('Thumbnail must be 800 by 600');
 const files=[{...o,path:'assets/originals/'+id+'-ORG-1.'+o.extension,bytes:original,width:null,height:null},{...t,path:'assets/thumbnails/'+id+'-THM-1.jpg',bytes:thumbnail,...dim}];
 const existing=(await db.prepare("SELECT role,github_path,sha256 FROM item_files WHERE item_id=?").bind(id).all()).results;
 if(existing.length){
  if(files.every(f=>existing.some(e=>e.role===f.role&&e.github_path===f.path&&e.sha256===f.sha256)))return {files:existing};
  throw Error('Original files already registered');
 }
 for(const f of files)await storage.putImmutable(f.path,f.bytes,f.sha256);
 const statements=files.map(f=>db.prepare("INSERT INTO item_files(item_id,role,sequence,github_path,source_path,sha256,size_bytes,width,height,verification_status) VALUES(?,?,1,?,?,?,?,?,?,'verified')").bind(id,f.role,f.path,f.path,f.sha256,f.size_bytes,f.width,f.height));
 statements.push(db.prepare("UPDATE items SET intake_status='complete' WHERE item_id=? AND publication_status='draft'").bind(id));
 statements.push(db.prepare("INSERT INTO history_editor_audit(audit_id,entity_type,entity_id,actor_person_id,before_json,after_json) VALUES(?,'item',?,?,?,?)").bind(crypto.randomUUID(),id,actor.personId,JSON.stringify(item),JSON.stringify({files:files.map(({bytes,...f})=>f),intake_status:'complete'})));
 await db.batch(statements);
 const saved=(await db.prepare("SELECT role,github_path,sha256,size_bytes,width,height FROM item_files WHERE item_id=?").bind(id).all()).results;
 if(!files.every(f=>saved.some(s=>s.role===f.role&&s.github_path===f.path&&s.sha256===f.sha256&&s.size_bytes===f.size_bytes&&s.width===f.width&&s.height===f.height)))throw Error('File registration verification failed');
 if((await db.prepare("SELECT intake_status FROM items WHERE item_id=?").bind(id).first()).intake_status!=='complete')throw Error('Intake verification failed');
 return {files:saved};
}
