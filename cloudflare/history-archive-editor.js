// Archive editing uses canonical V2 records, never JSON indexes.
export async function listArchives(db,actor){
 const admin=['rabbi','secretary'].includes(actor.role);
 if(!admin&&!actor.personId)throw Error('Authentication required');
 const sql="SELECT a.collection_id AS archive_id,a.collection_type,a.title,a.description,a.date_label,a.cover_item_id,a.key_item_id,a.publication_status,a.appear_on_timeline FROM item_collections a WHERE a.collection_type IN ('archive','album')";
 const q=db.prepare(sql+(admin?"":" AND EXISTS(SELECT 1 FROM archive_creators c WHERE c.collection_id=a.collection_id AND c.person_id=?)")+" ORDER BY a.title");
 return (await (admin?q:q.bind(actor.personId)).all()).results;
}
export async function archiveDetail(db,actor,id){
 const a=(await listArchives(db,actor)).find(x=>x.archive_id===id);
 if(!a)return null;
 const members=(await db.prepare("SELECT m.item_id,m.display_order,i.title,i.item_type,i.publication_status FROM item_collection_memberships m JOIN items i ON i.item_id=m.item_id WHERE m.collection_id=? ORDER BY m.display_order,m.item_id").bind(id).all()).results;
 const creators=(await db.prepare("SELECT c.person_id,p.display_name FROM archive_creators c JOIN persons p ON p.person_id=c.person_id WHERE c.collection_id=? ORDER BY c.created_at,c.person_id").bind(id).all()).results;
 return {...a,members,creators};
}
export function validateArchive(a){
 if(!['archive','album'].includes(a.collection_type)||typeof a.title!=='string'||!a.title.trim())throw Error('Archive type and title required');
 if(!Array.isArray(a.item_ids)||a.item_ids.some(id=>typeof id!=='string')||new Set(a.item_ids).size!==a.item_ids.length)throw Error('Provide unique Items in explicit display order');
 for(const id of [a.cover_item_id,a.key_item_id])if(id&&!a.item_ids.includes(id))throw Error('Cover and Key Items must belong to the Archive');
 if(a.collection_type==='album'&&a.key_item_id)throw Error('Albums cannot have a Key Item');
 if(a.publication_status==='published'&&(!a.cover_item_id||!a.description?.trim()||(a.collection_type==='archive'&&!a.key_item_id)))throw Error('Complete Archive metadata before publication');
}
