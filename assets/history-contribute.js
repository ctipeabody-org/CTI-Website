import {historyThumbnail} from './history-thumbnail.js?v=20261225-orientation';
const $=id=>document.getElementById(id);
const base='https://cti-admin-api.congregation-tifereth-israel.workers.dev';
const prefix='/v2/history-editor/';
const key='ctiHistoryPersonSession';
let token=sessionStorage.getItem(key)||'';
const staff=new URLSearchParams(location.search).get('admin')==='1'?sessionStorage.getItem('ctiInstitutionalAdminSession'):null;
const staffHeaders=staff?{'X-CTI-Staff-Session':staff}:{};
let role='congregant';
const status=s=>{$('history-status').textContent=s};
async function api(path,body){
 const r=await fetch(base+path,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token,...staffHeaders},body:body===undefined?undefined:JSON.stringify(body)});
 const data=await r.json();if(!r.ok)throw Error(data.error||'Request failed');return data;
}
function node(tag,text,parent){const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(parent)parent.append(n);return n}
function button(parent,text,fn){const b=node('button',text,parent);b.type='button';b.onclick=()=>run(fn,b);return b}
async function run(fn,b){if(b)b.disabled=true;try{status('');await fn()}catch(e){status(e.message)}finally{if(b&&b.isConnected&&b.dataset.selected!=='true')b.disabled=false}}
function field(parent,label,value='',options=null,multi=false){
 const l=node('label',label,parent),el=node(options?'select':multi?'textarea':'input',undefined,l);
 if(options)for(const [v,t] of options){const o=node('option',t,el);o.value=v}
 el.value=value??'';return el;
}
async function workspace(){
 const w=await api(prefix+'workspace');role=w.role||'congregant';$('history-login').hidden=true;$('history-editor').hidden=false;$('history-actor').textContent='Editing as '+w.name;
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
 const flag=node('label','Obituary ',p),obit=node('input',undefined,flag);obit.type='checkbox';obit.checked=!!a?.obituary_person_id;
 const subjectBox=node('div',undefined,p);subjectBox.hidden=!obit.checked;
 let subject=a?.obituaryPerson||null;
 const selected=node('p',subject?.display_name||'No deceased Person selected',subjectBox);
 const query=field(subjectBox,'Find deceased Person'),matches=node('div',undefined,subjectBox);
 button(subjectBox,'Search deceased Persons',async()=>{const r=await api(prefix+'obituary-persons?q='+encodeURIComponent(query.value));matches.replaceChildren();for(const person of r.persons)button(matches,person.display_name,()=>{subject=person;selected.textContent=person.display_name;matches.replaceChildren();draw()})});
 obit.onchange=()=>{subjectBox.hidden=!obit.checked;draw()};
 const admin=['rabbi','secretary'].includes(role);
 const publication=admin?field(p,'Publication',a?.publication_status||'draft',[['draft','Draft'],['published','Published']]):null;
 const timeline=admin?field(p,'Appear on Timeline',a?.appear_on_timeline?'yes':'no',[['no','No'],['yes','Yes']]):null;
 let members=[...(a?.members||[])],cover=a?.cover_item_id||a?.cover_person_id||'',keyItem=a?.key_item_id||'';
 const list=node('div',undefined,p),selectors=node('div',undefined,p);
 function draw(){
  if(obit.checked){type.value='archive';if(timeline)timeline.value='no'}type.disabled=obit.checked;if(timeline)timeline.disabled=obit.checked;
  list.replaceChildren();selectors.replaceChildren();node('h4','Items in display order',list);
  members.forEach((m,i)=>{const row=node('div',undefined,list);row.className='history-member';node('span',m.title,row);
   const up=button(row,'↑',()=>{[members[i-1],members[i]]=[members[i],members[i-1]];draw()});up.disabled=i===0;
   const down=button(row,'↓',()=>{[members[i+1],members[i]]=[members[i],members[i+1]];draw()});down.disabled=i===members.length-1;
   button(row,'Remove',()=>{members.splice(i,1);if(cover===m.item_id)cover='';if(keyItem===m.item_id)keyItem='';draw()});
  });
  const opts=[['','Not selected'],...members.map(m=>[m.item_id,m.title])];
  const c=field(selectors,'Cover',cover,[...opts,...Array.from(new Map([...(a?.coverPersons||[]),...(obit.checked&&subject?.public_portrait?[subject]:[])].map(p=>[p.person_id,p])).values()).map(p=>[p.person_id,p.display_name+' (portrait)'])]);c.onchange=()=>cover=c.value;
  if(type.value==='archive'){const k=field(selectors,'Key Item',keyItem,opts);k.onchange=()=>keyItem=k.value}else keyItem='';
 }
 type.onchange=draw;draw();
 const save=async()=>{if(obit.checked&&!subject)throw Error('Select the deceased Person');const r=await api(prefix+'archive',{archive_id:a?.archive_id,obituary_person_id:obit.checked?subject.person_id:null,publication_status:publication?.value,appear_on_timeline:timeline?.value==='yes',collection_type:type.value,title:title.value,description:desc.value,date_label:date.value,item_ids:members.map(m=>m.item_id),cover_item_id:members.some(m=>m.item_id===cover)?cover:null,cover_person_id:Array.from(new Map([...(a?.coverPersons||[]),...(obit.checked&&subject?.public_portrait?[subject]:[])].map(p=>[p.person_id,p])).values()).some(p=>p.person_id===cover)?cover:null,key_item_id:keyItem||null});a=r.archive;await workspace();return a};
 button(p,admin?'Save Archive':'Save Archive draft',async()=>{archiveForm(await save());status('Archive saved and verified.')});
 const search=field(p,'Find existing Items'),results=node('div',undefined,p);
 button(p,'Search Items',async()=>{const r=await api(prefix+'search?q='+encodeURIComponent(search.value));results.replaceChildren();for(const m of r.items){const b=button(results,m.title,()=>{if(!members.some(x=>x.item_id===m.item_id)){members.push(m);draw()}b.dataset.selected='true';b.disabled=true});b.disabled=members.some(x=>x.item_id===m.item_id)}});
 if(a?.archive_id){
  node('h4','Archive creators',p);
  const creators=node('div',undefined,p);for(const c of a.creators||[])node('p',c.display_name,creators);
  const person=field(p,'Find a congregant to add as co-creator'),matches=node('div',undefined,p);
  button(p,'Search congregants',async()=>{const r=await api(prefix+'co-creators?id='+encodeURIComponent(a.archive_id)+'&q='+encodeURIComponent(person.value));matches.replaceChildren();if(!r.persons.length)node('p','No matching eligible congregants.',matches);for(const c of r.persons)button(matches,'Add '+c.display_name,async()=>{await save();const r=await api(prefix+'co-creators?id='+encodeURIComponent(a.archive_id),{person_id:c.person_id});archiveForm(r.archive);status('Co-creator added and verified.')})});
 }
 button(p,'Create new Item in this Archive',async()=>{const saved=await save();itemForm(null,saved)});
 const upload=field(p,'Add multiple photographs');upload.type='file';upload.multiple=true;upload.accept='image/jpeg,image/png,image/webp,image/gif';
 button(p,'Upload photographs to Archive',async()=>{
  const files=Array.from(upload.files);if(!files.length)throw Error('Select photographs first');
  const saved=await save();let count=0;const failures=[];
  for(const file of files){
   let item;
   try{
    status('Uploading '+(count+failures.length+1)+' of '+files.length+': '+file.name);
    const r=await uploadOriginal({title:file.name.replace(/\.[^.]+$/,''),item_type:'photograph',archive_id:saved.archive_id},file);item=r.item;
    count++;
   }catch(e){failures.push(file.name+(item?' ('+item.item_id+')':'')+': '+e.message)}
  }
  await workspace();archiveForm((await api(prefix+'archive?id='+encodeURIComponent(saved.archive_id))).archive);
  status(count+' of '+files.length+' photographs uploaded. '+failures.join('; '));
 });
}
async function uploadOriginal(metadata,file){
 const send=async(action,form)=>{
  const r=await fetch(base+prefix+action,{method:'POST',headers:{Authorization:'Bearer '+token,...staffHeaders},body:form});
  const data=await r.json();if(!r.ok)throw Error(data.error||'Upload failed');return data;
 };
 const form=new FormData();form.append('file',file);form.append('metadata',JSON.stringify(metadata));
 status('Uploading and verifying original in GitHub…');
 const first=await send('upload-original',form);
 const bytes=Uint8Array.from(atob(first.verified),c=>c.charCodeAt(0));
 const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),n=>n.toString(16).padStart(2,'0')).join('');
 if(hash!==first.sha256)throw Error('Verified original transfer differs');
 status('Generating thumbnail from verified original…');
 const mime=first.path.endsWith('.pdf')?'application/pdf':file.type;
 const thumb=await historyThumbnail(new Blob([bytes],{type:mime}));
 const next=new FormData();next.append('file',thumb,'thumbnail.jpg');next.append('ticket',first.ticket);
 status('Verifying thumbnail and registering Item…');
 return send('upload-thumbnail',next);
}
function itemForm(item,archive=null){
 const p=$('history-edit-panel');p.replaceChildren();node('h3',item?'Edit Item':'Create Item',p);
 const title=field(p,'Title',item?.title);
 const type=field(p,'Item type',item?.item_type||'photograph',[['photograph','Photograph'],['article','Article'],['document','Document'],['object','Object']]);type.disabled=!!item;
 const original=field(p,'Original image or PDF');original.type='file';original.accept='image/jpeg,image/png,image/webp,image/gif,application/pdf';original.disabled=!!item;
 const fields={};for(const [k,l] of [['caption','Caption'],['description','Description'],['date_label','Date'],['provenance','Source / provenance'],['transcript','Transcript']])fields[k]=field(p,l,item?.[k],null,k!=='date_label');
 const admin=['rabbi','secretary'].includes(role);
 const publication=admin?field(p,'Publication',item?.publication_status||'draft',[['draft','Draft'],['published','Published']]):null;
 button(p,admin?'Save Item':'Save Item draft',async()=>{
  if(!item){if(!title.value.trim())throw Error('Enter an Item title');if(!original.files[0])throw Error('Select an original file');const r=await uploadOriginal({title:title.value,item_type:type.value,archive_id:archive?.archive_id},original.files[0]);item=(await api(prefix+'item?id='+encodeURIComponent(r.item.item_id))).item;}
  const values={title:title.value,...Object.fromEntries(Object.entries(fields).map(([k,e])=>[k,e.value||null]))};
  const r=await api(prefix+'item?id='+encodeURIComponent(item.item_id),{expected:item,values,publication_status:publication?.value});item=r.item;await workspace();itemForm(item,archive);status('Item saved and verified.');
 });
 if(archive)button(p,'Return to Archive',async()=>archiveForm((await api(prefix+'archive?id='+encodeURIComponent(archive.archive_id))).archive));
}
if(token)workspace().catch(()=>{sessionStorage.removeItem(key);token='';status('Please authenticate to continue.')});
