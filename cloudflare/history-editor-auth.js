// Actor must be resolved by the server from a verified Person session.
export function requireHistoryActor(actor){
 if(!actor||typeof actor.personId!=='string'||!/^P[0-9]+$/.test(actor.personId))throw Error('Authenticated Person required');
 return actor;
}
export function historyAdmin(actor){
 requireHistoryActor(actor);
 return ['rabbi','secretary'].includes(actor.role);
}
export async function canEditHistoryItem(db,actor,id){
 if(historyAdmin(actor))return !!await db.prepare('SELECT 1 FROM items WHERE item_id=?').bind(id).first();
 return !!await db.prepare('SELECT 1 FROM items WHERE item_id=? AND creator_person_id=?').bind(id,actor.personId).first();
}
export async function canEditHistoryArchive(db,actor,id){
 if(historyAdmin(actor))return !!await db.prepare('SELECT 1 FROM item_collections WHERE collection_id=?').bind(id).first();
 return !!await db.prepare('SELECT 1 FROM archive_creators WHERE collection_id=? AND person_id=?').bind(id,actor.personId).first();
}
