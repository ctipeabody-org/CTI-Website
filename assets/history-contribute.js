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
 if(a?.publication_status==='published'&&!['rabbi','secretary'].includes(role)){node('p','This Archive is published. Published changes require administrative review.',p);node('h4',a.title,p);node('p',a.description||'',p);for(const m of a.members||[])node('p',m.title,p);return}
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
 const save=async()=>{if(obit.checked&&!subject)throw Error('Select the deceased Person');const r=await api(prefix+'archive',{archive_id:a?.archive_id,expected_version:a?.version,obituary_person_id:obit.checked?subject.person_id:null,publication_status:publication?.value,appear_on_timeline:timeline?.value==='yes',collection_type:type.value,title:title.value,description:desc.value,date_label:date.value,item_ids:members.map(m=>m.item_id),cover_item_id:members.some(m=>m.item_id===cover)?cover:null,cover_person_id:Array.from(new Map([...(a?.coverPersons||[]),...(obit.checked&&subject?.public_portrait?[subject]:[])].map(p=>[p.person_id,p])).values()).some(p=>p.person_id===cover)?cover:null,key_item_id:keyItem||null});a=r.archive;await workspace();return a};
 button(p,admin?'Save Archive':'Save Archive draft',async()=>{archiveForm(await save());status('Archive saved and verified.')});
 const search=field(p,'Find existing Items'),results=node('div',undefined,p);
 const insertAt=field(p,'Insert selected Item at position',String(members.length+1));insertAt.type='number';insertAt.min='1';insertAt.step='1';
 function insertionIndex(){const n=Number(insertAt.value);if(!Number.isInteger(n)||n<1||n>members.length+1)throw Error('Enter an insertion position from 1 to '+(members.length+1));return n-1}

 button(p,'Search Items',async()=>{const r=await api(prefix+'search?q='+encodeURIComponent(search.value));results.replaceChildren();for(const m of r.items){const b=button(results,m.title,()=>{if(!members.some(x=>x.item_id===m.item_id)){members.splice(insertionIndex(),0,m);insertAt.value=String(members.length+1);draw()}b.dataset.selected='true';b.disabled=true});b.disabled=members.some(x=>x.item_id===m.item_id)}});
 if(a?.archive_id){
  node('h4','Archive creators',p);
  const creators=node('div',undefined,p);for(const c of a.creators||[])node('p',c.display_name,creators);
  if(a.publication_status==='draft'){
  const person=field(p,'Find a congregant to add as co-creator'),matches=node('div',undefined,p);
  button(p,'Search congregants',async()=>{const r=await api(prefix+'co-creators?id='+encodeURIComponent(a.archive_id)+'&q='+encodeURIComponent(person.value));matches.replaceChildren();if(!r.persons.length)node('p','No matching eligible congregants.',matches);for(const c of r.persons)button(matches,'Add '+c.display_name,async()=>{await save();const r=await api(prefix+'co-creators?id='+encodeURIComponent(a.archive_id),{person_id:c.person_id});archiveForm(r.archive);status('Co-creator added and verified.')})});
  }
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
 status('Uploading and verifying original privately…');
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
async function uploadEnhancement(id,file){
 const send=async(action,form)=>{
  const r=await fetch(base+prefix+action+'?id='+encodeURIComponent(id),{method:'POST',headers:{Authorization:'Bearer '+token,...staffHeaders},body:form});
  const data=await r.json();if(!r.ok)throw Error(data.error||'Enhancement upload failed');return data;
 };
 const form=new FormData();form.append('file',file);
 status('Uploading and verifying enhanced version privately…');
 const first=await send('upload-enhanced',form),bytes=Uint8Array.from(atob(first.verified),c=>c.charCodeAt(0));
 const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),n=>n.toString(16).padStart(2,'0')).join('');
 if(digest!==first.sha256)throw Error('Verified enhanced file transfer differs');
 status('Generating thumbnail from verified enhanced file…');
 const thumb=await historyThumbnail(new Blob([bytes],{type:first.path.endsWith('.pdf')?'application/pdf':file.type}));
 const next=new FormData();next.append('file',thumb,'thumbnail.jpg');next.append('ticket',first.ticket);
 return send('upload-enhanced-thumbnail',next);
}
function itemForm(item,archive=null){
 const p=$('history-edit-panel');p.replaceChildren();node('h3',item?'Edit Item':'Create Item',p);
 const title=field(p,'Title',item?.title);
 const type=field(p,'Item type',item?.item_type||'photograph',[['photograph','Photograph'],['article','Article'],['document','Document'],['object','Object']]);type.disabled=!!item;
 const original=field(p,'Original image or PDF');original.type='file';original.accept='image/jpeg,image/png,image/webp,image/gif,application/pdf';original.disabled=!!item;
 const fields={};for(const [k,l] of [['caption','Caption'],['description','Description'],['date_label','Date'],['provenance','Source / provenance'],['transcript','Transcript']])fields[k]=field(p,l,item?.[k],null,k!=='date_label');
 const admin=['rabbi','secretary'].includes(role);
 const locked=item?.publication_status==='published'&&!admin;
 const enhancement=field(p,'Optional enhanced image or PDF');enhancement.type='file';enhancement.accept=original.accept;enhancement.disabled=!!locked;
 node('p','The original stays unchanged. An enhanced version supplies a new automatic thumbnail.',p);
 if(locked){node('p','This Item is published. Published changes require administrative review.',p);title.disabled=true;for(const e of Object.values(fields))e.disabled=true}
 const publication=admin?field(p,'Publication',item?.publication_status||'draft',[['draft','Draft'],['published','Published']]):null;
 if(!locked)button(p,admin?'Save Item':'Save Item draft',async()=>{
  if(!item){if(!title.value.trim())throw Error('Enter an Item title');if(!original.files[0])throw Error('Select an original file');const r=await uploadOriginal({title:title.value,item_type:type.value,archive_id:archive?.archive_id},original.files[0]);item=(await api(prefix+'item?id='+encodeURIComponent(r.item.item_id))).item;}
  const values={title:title.value,...Object.fromEntries(Object.entries(fields).map(([k,e])=>[k,e.value||null]))};
  const r=await api(prefix+'item?id='+encodeURIComponent(item.item_id),{expected:item,values,publication_status:publication?.value});item=r.item;
  let enhancementResult=null;
  if(enhancement.files[0]){
   try{enhancementResult=await uploadEnhancement(item.item_id,enhancement.files[0])}
   catch(e){status('Item metadata and original are saved. Enhanced version not completed: '+e.message);return}
  }
  await workspace();itemForm(item,archive);status((r.replication_pending||enhancementResult?.replication_pending)?'Item published and verified; public GitHub replication pending. Save again to retry.':'Item saved and verified.');
 });
 if(item){
  const list=node('div',undefined,p);
  button(p,'View registered image versions',async()=>{
   const r=await api(prefix+'enhancement?id='+encodeURIComponent(item.item_id));
   list.replaceChildren();node('h4','Registered files',list);
   const preview=node('div',undefined,list);let objectUrl;
   for(const f of r.files){
    const label=f.role+' · version '+f.revision+' · '+(f.width&&f.height?f.width+' × '+f.height+' · ':'')+f.verification_status;
    if(f.github_path&&f.verification_status==='verified')button(list,label,async()=>{
     const response=await fetch(base+prefix+'asset?id='+encodeURIComponent(item.item_id)+'&path='+encodeURIComponent(f.github_path),{headers:{Authorization:'Bearer '+token,...staffHeaders}});
     if(!response.ok)throw Error('Verified file unavailable');
     if(objectUrl)URL.revokeObjectURL(objectUrl);const blob=await response.blob();objectUrl=URL.createObjectURL(blob);preview.replaceChildren();
     if(blob.type.startsWith('image/')){const img=node('img',undefined,preview);img.src=objectUrl;img.alt=label;img.style.cssText='max-width:100%;max-height:460px;object-fit:contain'}
     else{const a=node('a','Open verified document',preview);a.href=objectUrl;a.target='_blank';a.rel='noopener noreferrer'}
    });else node('p',label,list);
   }
   if(!r.editable)node('p','Enhancement requires one verified original and editing permission.',list);
  });
  identificationPanel(p,item.item_id);
 }
 if(archive)button(p,'Return to Archive',async()=>archiveForm((await api(prefix+'archive?id='+encodeURIComponent(archive.archive_id))).archive));
}

function identificationPanel(parent,id){
 const section=node('section',undefined,parent);
 node('h4','People in this Item',section);
 const controls=node('div',undefined,section);
 button(controls,'Load identifications',async()=>{
  let data=await api(prefix+'identifications?id='+encodeURIComponent(id));
  let rows=data.positions.map(p=>({...p}));controls.replaceChildren();
  node('p','Arrange positions from left to right. Use Unknown for a person not yet identified.',controls);
  if(!data.editable)node('p','These identifications are read-only until administrative review is available.',controls);
  const positions=node('div',undefined,controls);
  function draw(){
   positions.replaceChildren();
   if(!rows.length)node('p','No people identified yet.',positions);
   for(const [i,row] of rows.entries()){
    const line=node('div',undefined,positions);line.className='history-identification-position';
    node('h4',(i+1)+'. '+(row.display_name||'Unknown'),line);
    if(row.kind==='person'){
     const choices=[['confirmed','Confirmed'],['tentative','Tentative'],['identified','Identified (existing)'],['caption_supported','Caption supported (existing)']];
     if(!choices.some(([v])=>v===row.identification_status))choices.push([row.identification_status,row.identification_status]);
     const st=field(line,'Identification status',row.identification_status,choices);st.disabled=!data.editable;st.onchange=()=>row.identification_status=st.value;
    }else if(row.row_label){node('p','Row: '+row.row_label,line)}
    const note=field(line,'Identification notes',row.notes,null,true);note.disabled=!data.editable;note.oninput=()=>row.notes=note.value;
    if(data.editable){
     const actions=node('div',undefined,line);actions.className='history-actions';
     const up=button(actions,'Move left',()=>{[rows[i-1],rows[i]]=[rows[i],rows[i-1]];draw()});up.disabled=i===0;
     const down=button(actions,'Move right',()=>{[rows[i+1],rows[i]]=[rows[i],rows[i+1]];draw()});down.disabled=i===rows.length-1;
     button(actions,'Remove position',()=>{rows.splice(i,1);draw()});
    }
   }
  }
  draw();
  if(!data.editable)return;
  button(controls,'Add Unknown position',()=>{rows.push({kind:'unknown',row_label:'',notes:null});draw()});
  const query=field(controls,'Find Person by name'),matches=node('div',undefined,controls);
  const replace=field(controls,'Replace Unknown position (optional)','');replace.type='number';replace.min='1';replace.step='1';
  button(controls,'Search Persons',async()=>{
   const r=await api(prefix+'identification-persons?id='+encodeURIComponent(id)+'&q='+encodeURIComponent(query.value));matches.replaceChildren();
   if(!r.persons.length)node('p','No matching Persons.',matches);
   for(const person of r.persons)button(matches,person.display_name,()=>{
    if(rows.some(p=>p.person_id===person.person_id))throw Error('Person is already identified in this Item');
    const row={kind:'person',...person,identification_status:'tentative',notes:null};
    if(replace.value){const i=Number(replace.value)-1;if(!Number.isInteger(i)||rows[i]?.kind!=='unknown')throw Error('Enter an existing Unknown position');row.notes=rows[i].notes;rows[i]=row;replace.value=''}else rows.push(row);
    matches.replaceChildren();draw();
   });
  });
  button(controls,'Save identifications',async()=>{
   data=await api(prefix+'identifications?id='+encodeURIComponent(id),{expected_version:data.version,positions:rows});
   rows=data.positions.map(p=>({...p}));draw();status('Identifications saved and verified.');
  });
 });
}

if(token)workspace().catch(()=>{sessionStorage.removeItem(key);token='';status('Please authenticate to continue.')});

