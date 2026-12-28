import {undoIdentification} from './history-identification-editor.js';
import {undoEnhancement} from './history-enhancement-undo.js';
import {historyAdmin} from './history-editor-auth.js';
import {readEditableItem,saveItemMetadata} from './history-item-editor.js';
import {archiveDetail,saveArchive} from './history-archive-editor.js';
const itemFields=['title','caption','description','date_label','provenance','transcript'];
const archiveFields=['collection_type','title','description','date_label','cover_item_id','cover_person_id','key_item_id','publication_status','appear_on_timeline','obituary_person_id'];
const jsonEqual=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const normalized=a=>({collection_type:a.collection_type,title:a.title?.trim(),description:a.description||null,date_label:a.date_label||null,cover_item_id:a.cover_item_id||null,cover_person_id:a.cover_person_id||null,key_item_id:a.key_item_id||null,publication_status:a.publication_status,appear_on_timeline:Number(a.appear_on_timeline||0),obituary_person_id:a.obituary_person_id||null});
export async function undoHistoryMetadata(db,actor,original){
 if(!historyAdmin(actor)||!original||!['update','undo'].includes(original.operation)||original.source!=='history-editor')throw Error('Historical metadata Undo requires Rabbi or Secretary');
 if(await db.prepare('SELECT 1 FROM change_history WHERE undo_of_change_id=?').bind(original.change_id).first())throw Error('This change has already been undone');
 if(original.entity_type==='item_identifications')return undoIdentification(db,actor,original);
 if(original.entity_type==='item_files')return undoEnhancement(db,actor,original);
 const previous=JSON.parse(original.before_json),after=JSON.parse(original.after_json),id=original.entity_id;
 if(original.entity_type==='item'&&['Update historical Item','Restore historical Item metadata'].includes(original.summary)){
  const current=await readEditableItem(db,actor,id);
  if(!jsonEqual(current,after))throw Error('Item changed since this edit; reload or restore the latest change first');
  const item=await saveItemMetadata(db,actor,id,{expected:current,values:Object.fromEntries(itemFields.map(k=>[k,previous[k]])),publication_status:previous.publication_status},original.change_id);
  return {verified:true,item};
 }
 if(original.entity_type==='archive'&&['Save historical Archive','Restore historical Archive metadata'].includes(original.summary)){
  const current=await archiveDetail(db,actor,id);
  if(!current||!Array.isArray(previous?.members)||!Array.isArray(after?.item_ids)||!jsonEqual(normalized(current),normalized(after))||!jsonEqual(current.members.map(m=>m.item_id),after.item_ids))throw Error('Archive changed since this edit; restore the latest change first');
  const beforeIds=previous.members.map(m=>m.item_id);
  // Older audit snapshots do not capture removed association notes. Restore metadata
  // and order only if the membership set is unchanged; never guess missing links.
  const exact=Array.isArray(after.membership_snapshot)&&previous.members.every(m=>Object.hasOwn(m,'notes'));
  const memberRows=a=>a.members.map(m=>({item_id:m.item_id,display_order:m.display_order,notes:m.notes??null}));
  if(exact&&!jsonEqual(memberRows(current),after.membership_snapshot))throw Error('Archive membership changed since this edit');
  if(!exact&&!jsonEqual([...beforeIds].sort(),[...after.item_ids].sort()))throw Error('Older membership addition/removal lacks a complete snapshot; review it manually');
  const archive=await saveArchive(db,actor,{archive_id:id,expected_version:current.version,...Object.fromEntries(archiveFields.map(k=>[k,previous[k]])),appear_on_timeline:!!previous.appear_on_timeline,item_ids:beforeIds},original.change_id,{restore:exact?memberRows(previous):null});
  return {verified:true,archive};
 }
 throw Error('This historical change requires administrative review; no assets or links were removed');
}
