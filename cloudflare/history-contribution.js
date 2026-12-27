import {requireHistoryActor,historyAdmin} from './history-editor-auth.js';
import {listArchives} from './history-archive-editor.js';

export async function contributionWorkspace(db,actor){
 requireHistoryActor(actor);
 const q=db.prepare("SELECT item_id,title,item_type,publication_status FROM items"+(historyAdmin(actor)?"":" WHERE creator_person_id=?")+" ORDER BY title,item_id");
 const items=(await (historyAdmin(actor)?q:q.bind(actor.personId)).all()).results;
 return {archives:await listArchives(db,actor),items};
}
export async function selectableItems(db,actor,query=''){
 requireHistoryActor(actor);
 const term='%'+String(query).slice(0,200).replace(/[\\%_]/g,c=>'\\'+c)+'%';
 return (await db.prepare("SELECT item_id,title,item_type,publication_status FROM items WHERE (?=1 OR publication_status='published' OR creator_person_id=?) AND title LIKE ? ESCAPE '\\' ORDER BY title,item_id LIMIT 100").bind(Number(historyAdmin(actor)),actor.personId,term).all()).results;
}
