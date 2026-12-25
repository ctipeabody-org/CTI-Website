import {historyThumbnail} from './history-thumbnail.js';
const $=id=>document.getElementById(id);
const base='https://cti-admin-api.congregation-tifereth-israel.workers.dev';
const prefix='/v2/history-editor/';
const key='ctiHistoryPersonSession';
let token=sessionStorage.getItem(key)||'';
const status=s=>{$('history-status').textContent=s};
async function api(path,body){
 const r=await fetch(base+path,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:body===undefined?undefined:JSON.stringify(body)});
 const data=await r.json();if(!r.ok)throw Error(data.error||'Request failed');return data;
}
function node(tag,text,parent){const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(parent)parent.append(n);return n}
function button(parent,text,fn){const b=node('button',text,parent);b.type='button';b.onclick=()=>run(fn,b);return b}
async function run(fn,b){if(b)b.disabled=true;try{status('');await fn()}catch(e){status(e.message)}finally{if(b)b.disabled=false}}
function field(parent,label,value='',options=null,multi=false){
 const l=node('label',label,parent),el=node(options?'select':multi?'textarea':'input',undefined,l);
 if(options)for(const [v,t] of options){const o=node('option',t,el);o.value=v}
 el.value=value??'';return el;
}
async function workspace(){
 const w=await api(prefix+'workspace');$('history-login').hidden=true;$('history-editor').hidden=false;$('history-actor').textContent='Editing as '+w.name;
 for(const [id,records,open] of [['my-archives',w.archives,async a=>archiveForm((await api(prefix+'archive?id='+encodeURIComponent(a.archive_id))).archive)],['my-items',w.items,async i=>itemForm((await api(prefix+'item?id='+encodeURIComponent(i.item_id))).item)]]){
  const root=$(id);root.replaceChildren();if(!records.length)node('p','No records yet.',root);
  for(const record of records)button(root,record.title+' ('+record.publication_status+')',()=>open(record));
 }
}
$('history-login').onsubmit=e=>{e.preventDefault();run(async()=>{const f=new FormData(e.target);const r=await api('/person-session',{email:f.get('email'),passcode:f.get('passcode')});token=r.token;sessionStorage.setItem(key,token);await workspace();e.target.reset()})};
$('new-archive').onclick=()=>archiveForm(null);
$('new-item').onclick=()=>itemForm(null);
function archiveForm(a){
 const p=$('history-edit-panel');p.replaceChildren();node('h3',a?'Edit Archive or Album':'Create Archive or Album',p);
 const type=field(p,'Type',a?.collection_type||'archive',[['archive','Historical Archive'],['album','Album']]);
 const title=field(p,'Title',a?.title),desc=field(p,'Description',a?.description,null,true),date=field(p,'Date or date range',a?.date_label);
 let members=[...(a?.members||[])],cover=a?.cover_item_id||'',keyItem=a?.key_item_id||'';
 const list=node('div',undefined,p),selectors=node('div',undefined,p);
 function draw(){
  list.replaceChildren();selectors.replaceChildren();node('h4','Items in display order',list);
  members.forEach((m,i)=>{const row=node('div',undefined,list);row.className='history-member';node('span',m.title,row);
   const up=button(row,'↑',()=>{[members[i-1],members[i]]=[members[i],members[i-1]];draw()});up.disabled=i===0;
   const down=button(row,'↓',()=>{[members[i+1],members[i]]=[members[i],members[i+1]];draw()});down.disabled=i===members.length-1;
   button(row,'Remove',()=>{members.splice(i,1);if(cover===m.item_id)cover='';if(keyItem===m.item_id)keyItem='';draw()});
  });
  const opts=[['','Not selected'],...members.map(m=>[m.item_id,m.title])];
  const c=field(selectors,'Cover Item',cover,opts);c.onchange=()=>cover=c.value;
  if(type.value==='archive'){const k=field(selectors,'Key Item',keyItem,opts);k.onchange=()=>keyItem=k.value}else keyItem='';
 }
 type.onchange=draw;draw();
 const save=async()=>{const r=await api(prefix+'archive',{archive_id:a?.archive_id,collection_type:type.value,title:title.value,description:desc.value,date_label:date.value,item_ids:members.map(m=>m.item_id),cover_item_id:cover||null,key_item_id:keyItem||null});a=r.archive;await workspace();return a};
 button(p,'Save Archive draft',async()=>{archiveForm(await save());status('Archive saved and verified.')});
 const search=field(p,'Find existing Items'),results=node('div',undefined,p);
 button(p,'Search Items',async()=>{const r=await api(prefix+'search?q='+encodeURIComponent(search.value));results.replaceChildren();for(const m of r.items){const b=button(results,m.title,()=>{if(!members.some(x=>x.item_id===m.item_id)){members.push(m);draw()}b.disabled=true});b.disabled=members.some(x=>x.item_id===m.item_id)}});
 button(p,'Create new Item in this Archive',async()=>{const saved=await save();itemForm(null,saved)});
 const upload=field(p,'Add multiple photographs');upload.type='file';upload.multiple=true;upload.accept='image/jpeg,image/png,image/webp,image/gif';
 button(p,'Upload photographs to Archive',async()=>{
  const files=Array.from(upload.files);if(!files.length)throw Error('Select photographs first');
  const saved=await save();let count=0;const failures=[];
  for(const file of files){
   let item;
   try{
    status('Uploading '+(count+failures.length+1)+' of '+files.length+': '+file.name);
    const r=await api(prefix+'archive-item?id='+encodeURIComponent(saved.archive_id),{title:file.name.replace(/\\.[^.]+$/,''),item_type:'photograph'});item=r.item;
    await uploadOriginal(item,file);
    if(r.error)throw Error(r.error);
    count++;
   }catch(e){failures.push(file.name+(item?' ('+item.item_id+')':'')+': '+e.message)}
  }
  await workspace();archiveForm((await api(prefix+'archive?id='+encodeURIComponent(saved.archive_id))).archive);
  status(count+' of '+files.length+' photographs uploaded. '+failures.join('; '));
 });
}
async function uploadOriginal(item,file){
 const thumb=await historyThumbnail(file);
 const form=new FormData();form.append('original',file);form.append('thumbnail',thumb,'thumbnail.jpg');
 const r=await fetch(base+prefix+'upload?id='+encodeURIComponent(item.item_id),{method:'POST',headers:{Authorization:'Bearer '+token},body:form});
 const data=await r.json();if(!r.ok)throw Error(data.error||'Upload failed');return data;
}
function itemForm(item,archive=null){
 const p=$('history-edit-panel');p.replaceChildren();node('h3',item?'Edit Item':'Create Item',p);
 const title=field(p,'Title',item?.title);
 const type=field(p,'Item type',item?.item_type||'photograph',[['photograph','Photograph'],['article','Article'],['document','Document'],['object','Object']]);type.disabled=!!item;
 const original=field(p,'Original photograph');original.type='file';original.accept='image/jpeg,image/png,image/webp,image/gif';
 const fields={};for(const [k,l] of [['caption','Caption'],['description','Description'],['date_label','Date'],['provenance','Source / provenance'],['transcript','Transcript']])fields[k]=field(p,l,item?.[k],null,k!=='date_label');
 button(p,'Save Item draft',async()=>{
  if(!item){const r=await api(prefix+(archive?'archive-item?id='+encodeURIComponent(archive.archive_id):'create-item'),{title:title.value,item_type:type.value});item=r.item;if(r.archive)archive=r.archive;if(r.error)status(r.error)}
  const values={title:title.value,...Object.fromEntries(Object.entries(fields).map(([k,e])=>[k,e.value||null]))};
  const r=await api(prefix+'item?id='+encodeURIComponent(item.item_id),{expected:item,values});item=r.item;if(original.files[0])await uploadOriginal(item,original.files[0]);await workspace();itemForm(item,archive);status('Item saved and verified.');
 });
 if(archive)button(p,'Return to Archive',async()=>archiveForm((await api(prefix+'archive?id='+encodeURIComponent(archive.archive_id))).archive));
}
if(token)workspace().catch(()=>{sessionStorage.removeItem(key);token='';status('Please authenticate to continue.')});
