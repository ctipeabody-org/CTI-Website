// Public history read model. Only explicit public fields leave D1.
export async function readHistory(db) {
  const all = async sql => (await db.prepare(sql).all()).results;
  const columns = new Set((await all('PRAGMA table_info(item_collections)')).map(c=>c.name));
  const itemColumns = new Set((await all('PRAGMA table_info(items)')).map(c=>c.name));
  const dateField=columns.has('date_label')?'date_label':'NULL AS date_label';
  const timelineField=columns.has('appear_on_timeline')?'appear_on_timeline':'0 AS appear_on_timeline';
  const transcriptField=itemColumns.has('transcript')?',transcript':'';
  const archives = await all(`SELECT collection_id AS archive_id,title,description,presentation_type AS collection_type,cover_item_id,key_item_id,${columns.has('obituary_person_id')?'obituary_person_id':'NULL AS obituary_person_id'},${columns.has('cover_person_id')?'cover_person_id':'NULL AS cover_person_id'},${dateField},${timelineField}
    FROM item_collections WHERE presentation_type IN ('archive','album') AND publication_status='published'`);
  const items = await all(`SELECT item_id,title,item_type,COALESCE(NULLIF(trim(caption),''),original_caption) AS caption,description,date_label${transcriptField} FROM items WHERE publication_status='published'`);
  const memberships = await all(`SELECT m.collection_id AS archive_id,m.item_id,m.display_order
    FROM item_collection_memberships m JOIN item_collections a ON a.collection_id=m.collection_id
    JOIN items i ON i.item_id=m.item_id WHERE a.presentation_type IN ('archive','album')
    AND a.publication_status='published' AND i.publication_status='published' ORDER BY m.display_order,m.item_id`);
  const allFiles = await all(`SELECT f.item_id,f.role,f.github_path,f.sequence,f.revision,f.width,f.height FROM item_files f JOIN items i ON i.item_id=f.item_id
    WHERE i.publication_status='published' AND f.verification_status='verified' AND f.github_path IS NOT NULL
    AND f.role IN ('original','enhanced','thumbnail','transcription') ORDER BY CASE WHEN f.role='thumbnail' AND ((f.width=800 AND f.height=600) OR (f.width=600 AND f.height=800)) THEN 0 ELSE 1 END,f.sequence,f.revision DESC`);
  // Keep distinct sequences, but only the current public derivative revision
  // for each sequence. Older revisions remain registered and immutable in D1/GitHub.
  const withdrawn=(await all("SELECT name FROM sqlite_master WHERE type='table' AND name='history_withdrawn_derivatives'")).length?new Set((await all('SELECT item_id,github_path FROM history_withdrawn_derivatives')).map(f=>f.item_id+':'+f.github_path)):new Set();
  const seen=new Set(),files=allFiles.filter(f=>{
   if(withdrawn.has(f.item_id+':'+f.github_path))return false;
   if(!['enhanced','thumbnail'].includes(f.role))return true;
   const key=[f.item_id,f.role,f.sequence].join(':');if(seen.has(key))return false;seen.add(key);return true;
  });
  // Pending bytes never leave the private store. An explicitly published Item
  // can be served from D1 while its verified public GitHub replica is being made.
  if((await all("SELECT name FROM sqlite_master WHERE type='table' AND name='history_private_assets'")).length){
   const privatePaths=new Set((await all("SELECT a.path FROM history_private_assets a JOIN item_files f ON f.github_path=a.path JOIN items i ON i.item_id=f.item_id WHERE a.state='ready' AND i.publication_status='published'")).map(x=>x.path));
   for(const f of files)if(privatePaths.has(f.github_path))f.asset_url='https://cti-admin-api.congregation-tifereth-israel.workers.dev/public/history-asset/'+f.github_path;
  }
  const sources = await all(`SELECT s.item_id,s.citation,s.acknowledgment FROM item_sources s JOIN items i ON i.item_id=s.item_id WHERE i.publication_status='published'`);
  const personColumns=new Set((await all('PRAGMA table_info(persons)')).map(c=>c.name));
  const identifications=personColumns.has('public_biography')?await all(`SELECT ip.item_id,p.person_id,p.display_name,${personColumns.has('public_portrait')?'p.public_portrait':'NULL AS public_portrait'},ip.display_order FROM item_persons ip JOIN persons p ON p.person_id=ip.person_id JOIN items i ON i.item_id=ip.item_id WHERE i.publication_status='published' AND ip.identification_status IN ('identified','caption_supported','confirmed') ORDER BY ip.display_order,p.display_name`):[];
  const coverPortraits=personColumns.has('public_portrait')?await all(`SELECT person_id,public_portrait FROM persons WHERE public_portrait IS NOT NULL AND trim(public_portrait)<>''`):[];
  for(const a of archives){const p=coverPortraits.find(p=>p.person_id===a.cover_person_id);const f=files.find(f=>f.item_id===a.cover_item_id&&f.role==='thumbnail');a.cover_image=a.cover_person_id?(p?.public_portrait||null):(f?.asset_url||f?.github_path||null);}
  const assigned = await all(`SELECT DISTINCT m.item_id FROM item_collection_memberships m JOIN item_collections a ON a.collection_id=m.collection_id WHERE a.presentation_type IN ('archive','album')`);
  const hidden = new Set(assigned.map(x=>x.item_id));
  const visible = new Set(memberships.map(m=>m.item_id));
  return {archives,items:items.filter(i=>!hidden.has(i.item_id)||visible.has(i.item_id)).map(i=>({...i,standalone:!hidden.has(i.item_id),files:files.filter(f=>f.item_id===i.item_id),sources:sources.filter(s=>s.item_id===i.item_id),identifications:identifications.filter(p=>p.item_id===i.item_id)})),memberships};
}

// A database revision is checked before serving any cached snapshot. Old KV
// entries cannot be selected after a committed change, even across edge regions.
export async function cachedHistory(env) {
 const db=env.CTI_V2_DB,kv=env.CTI_PRIVATE_SETTINGS;
 if(!kv) return readHistory(db);
 const revision=async()=>Number((await db.prepare('SELECT revision FROM history_cache_revision WHERE id=1').first()).revision);
 for(let attempt=0;attempt<3;attempt++){
  const version=await revision(),key='public-history:v7:'+version;
  let cached;
  try{cached=await kv.get(key,'json')}catch(e){console.warn('History cache read failed',String(e))}
  if(cached&&cached.revision===version&&cached.data&&await revision()===version)return cached.data;
  const data=await readHistory(db);
  if(await revision()!==version)continue;
  try{await kv.put(key,JSON.stringify({revision:version,data}),{expirationTtl:86400})}catch(e){console.warn('History cache write failed',String(e))}
  if(await revision()===version)return data;
 }
 throw new Error('History changed during snapshot generation; retry');
}

