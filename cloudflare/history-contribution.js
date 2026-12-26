import {requireHistoryActor,historyAdmin} from './history-editor-auth.js';
import {createDraftItem} from './history-item-editor.js';
import {archiveDetail,listArchives,saveArchive} from './history-archive-editor.js';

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
// Creates a draft through the shared Item backend, then associates it.
// If association fails, the draft remains accessible in My Items.
export async function createArchiveItem(db,actor,archiveId,input){
 requireHistoryActor(actor);
 const archive=await archiveDetail(db,actor,archiveId);
 if(!archive||archive.publication_status!=='draft')throw Error('Editable draft Archive required');
 const item=await createDraftItem(db,actor,input);
 const ids=archive.members.map(m=>m.item_id);
 const position=input.position===undefined?ids.length:input.position;
 if(!Number.isInteger(position)||position<0||position>ids.length)return {item,archive:null,error:'Invalid insertion position; Item saved in My Items'};
 ids.splice(position,0,item.item_id);
 try{
  const saved=await saveArchive(db,actor,{...archive,item_ids:ids,appear_on_timeline:!!archive.appear_on_timeline});
  return {item,archive:saved};
 }catch(e){return {item,archive:null,error:'Item saved in My Items; Archive association failed: '+e.message}}
}
