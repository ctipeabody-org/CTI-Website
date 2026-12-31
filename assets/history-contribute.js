import {historyThumbnail} from './history-thumbnail.js?v=20261225-orientation';
const $=id=>document.getElementById(id);
const base='https://cti-admin-api.congregation-tifereth-israel.workers.dev';
const prefix='/v2/history-editor/';
const shared=window.CTIPersonSession;
let token=shared.token();
const staff=new URLSearchParams(location.search).get('admin')==='1'?localStorage.getItem('ctiInstitutionalAdminSession'):null;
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
 const w=await api(prefix+'workspace');role=w.role||'congregant';$('history-admin-back').hidden=!['rabbi','secretary'].includes(role);$('history-proposals').textContent=['rabbi','secretary'].includes(role)?'Review corrections':'My submitted corrections';$('history-login').hidden=true;$('history-editor').hidden=false;$('history-actor').textContent='Editing as '+w.name;
 for(const [id,records,open] of [['my-archives',w.archives,async a=>archiveForm((await api(prefix+'archive?id='+encodeURIComponent(a.archive_id))).archive)],['my-items',w.items,async i=>itemForm((await api(prefix+'item?id='+encodeURIComponent(i.item_id))).item)]]){
  const root=$(id);root.replaceChildren();
  const select=node('select','',root);
  select.setAttribute('aria-label',id==='my-archives'?'My Archives':'My Items');
  select.style.cssText='background:var(--deep);color:white;font-weight:650;box-sizing:border-box;cursor:pointer';
  const key=id==='my-archives'?'archive_id':'item_id';
  select.add(new Option(records.length?(id==='my-archives'?'Select an Archive or Album':'Select an Item'):'No records yet.',''));
  for(const record of [...records].sort((a,b)=>String(a.title||'').localeCompare(String(b.title||''),undefined,{sensitivity:'base'})))select.add(new Option(record.title+' ('+record.publication_status+')',record[key]));
  select.disabled=!records.length;
  select.onchange=async()=>{
   const record=records.find(r=>String(r[key])===select.value);if(!record)return;
   if($('history-edit-panel').children.length&&!confirm('Switch records? Any unsaved edits in the open editor will be lost.')){select.value=select.dataset.current||'';return}
   const other=$(id==='my-archives'?'my-items':'my-archives').querySelector('select');
   select.disabled=true;if(other)other.disabled=true;
   try{status('');await open(record);select.dataset.current=select.value;if(other){other.value='';other.dataset.current=''}}
   catch(e){select.value=select.dataset.current||'';status(e.message)}
   finally{select.disabled=!records.length;if(other)other.disabled=other.options.length<=1}
  };
 }
}
$('history-login').onsubmit=e=>{e.preventDefault();run(async()=>{const f=new FormData(e.target);const r=await shared.authenticate({email:f.get('email'),passcode:f.get('passcode')});token=r.token;await workspace();e.target.reset()})};
$('new-archive').onclick=()=>archiveForm(null);
$('new-item').onclick=()=>itemForm(null);
function archiveForm(a){
 for(const id of ['my-archives','my-items']){const select=$(id).querySelector('select');if(select){select.value=id==='my-archives'?(a?.archive_id||''):'';select.dataset.current=select.value}}
 const p=$('history-edit-panel');p.replaceChildren();node('h3',a?'Edit Archive or Album':'Create Archive or Album',p);
 if(a?.publication_status==='published'&&!['rabbi','secretary'].includes(role)){node('p','This Archive is published. Published changes require administrative review.',p);node('h4',a.title,p);node('p',a.description||'',p);for(const m of a.members||[])node('p',m.title,p);button(p,'Suggest correction',()=>correctionForm('archive',a.archive_id));return}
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
async function sendUpload(action,form,id=''){
 const r=await fetch(base+prefix+action+(id?'?id='+encodeURIComponent(id):''),{method:'POST',headers:{Authorization:'Bearer '+token,...staffHeaders},body:form});
 const data=await r.json();if(!r.ok)throw Error(data.error||'Upload failed');return data;
}
function uploadKey(type,metadata,file){
 const key='history-upload:'+JSON.stringify([type,metadata,file.name,file.size,file.lastModified]);
 let value=sessionStorage.getItem(key);if(!value){value=crypto.randomUUID();sessionStorage.setItem(key,value)}return {key,value};
}
async function finishVerifiedUpload(type,first,id=''){
 if(first.completed)return type==='original'?{item:{item_id:first.item_id}}:{item_id:first.item_id};
 const bytes=Uint8Array.from(atob(first.verified),c=>c.charCodeAt(0));
 const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),n=>n.toString(16).padStart(2,'0')).join('');
 if(hash!==first.sha256)throw Error('Verified file transfer differs');
 status('Generating thumbnail from verified stored file…');
 const ext=first.path.split('.').pop().toLowerCase(),mime=({pdf:'application/pdf',png:'image/png',gif:'image/gif',webp:'image/webp',jpg:'image/jpeg',jpeg:'image/jpeg'})[ext];
 if(!mime)throw Error('Unsupported stored file type');
 const thumb=await historyThumbnail(new Blob([bytes],{type:mime}));
 const next=new FormData();next.append('file',thumb,'thumbnail.jpg');next.append('ticket',first.ticket);
 status('Verifying thumbnail and saving…');
 return sendUpload(type==='original'?'upload-thumbnail':'upload-enhanced-thumbnail',next,id);
}
async function uploadOriginal(metadata,file,recoveryKey=null){
 const k=recoveryKey?{value:recoveryKey}:uploadKey('original',metadata,file);
 const form=new FormData();form.append('file',file);form.append('metadata',JSON.stringify({...metadata,client_key:k.value}));
 status('Uploading and verifying original privately…');
 const r=await finishVerifiedUpload('original',await sendUpload('upload-original',form));
 if(k.key)sessionStorage.removeItem(k.key);return r;
}
async function uploadEnhancement(id,file,recoveryKey=null){
 const k=recoveryKey?{value:recoveryKey}:uploadKey('enhancement',id,file);
 const form=new FormData();form.append('file',file);form.append('client_key',k.value);
 status('Uploading and verifying enhanced version privately…');
 const r=await finishVerifiedUpload('enhancement',await sendUpload('upload-enhanced',form,id),id);
 if(k.key)sessionStorage.removeItem(k.key);return r;
}
function itemForm(item,archive=null){
 for(const id of ['my-archives','my-items']){const select=$(id).querySelector('select');if(select){select.value=id==='my-items'?(item?.item_id||''):'';select.dataset.current=select.value}}
 const p=$('history-edit-panel');p.replaceChildren();node('h3',item?'Edit Item':'Create Item',p);
 const title=field(p,'Title',item?.title);
 const type=field(p,'Item type',item?.item_type||'photograph',[['photograph','Photograph'],['article','Article'],['document','Document'],['object','Object']]);type.disabled=!!item;
 const original=field(p,'Original image or PDF');original.type='file';original.accept='image/jpeg,image/png,image/webp,image/gif,application/pdf';original.disabled=!!item;
 const fields={};for(const [k,l] of [['caption','Caption'],['description','Description'],['date_label','Date'],['provenance','Source / provenance'],['transcript','Transcript']])fields[k]=field(p,l,item?.[k],null,k!=='date_label');
 const admin=['rabbi','secretary'].includes(role);
 const locked=item?.publication_status==='published'&&!admin;
 const enhancement=field(p,'Optional enhanced image or PDF');enhancement.type='file';enhancement.accept=original.accept;enhancement.disabled=!!locked;
 node('p','The original stays unchanged. An enhanced version supplies a new automatic thumbnail.',p);
 if(locked){node('p','This Item is published. Published changes require administrative review.',p);title.disabled=true;for(const e of Object.values(fields))e.disabled=true;button(p,'Suggest correction',()=>correctionForm('item',item.item_id));button(p,'Suggest a Person identification',()=>correctionForm('identification',item.item_id))}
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
    const label=f.role+' · version '+f.revision+' · '+(f.width&&f.height?f.width+' × '+f.height+' · ':'')+f.verification_status+(f.withdrawn?' (withdrawn)':'');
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
  node('p','Arrange left to right within each row, starting with the front row. Label rows when needed. Use Unknown for an unidentified person.',controls);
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
    }
    const rowField=field(line,'Photograph row (optional)',row.row_label||'');rowField.disabled=!data.editable;rowField.oninput=()=>row.row_label=rowField.value;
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
    if(replace.value){const i=Number(replace.value)-1;if(!Number.isInteger(i)||rows[i]?.kind!=='unknown')throw Error('Enter an existing Unknown position');row.notes=rows[i].notes;row.row_label=rows[i].row_label||'';rows[i]=row;replace.value=''}else rows.push(row);
    matches.replaceChildren();draw();
   });
  });
  button(controls,'Save identifications',async()=>{
   data=await api(prefix+'identifications?id='+encodeURIComponent(id),{expected_version:data.version,positions:rows});
   rows=data.positions.map(p=>({...p}));draw();status('Identifications saved and verified.');
  });
 });
}

async function publishedHistory(){
 const r=await fetch(base+'/public/history',{cache:'no-store'});if(!r.ok)throw Error('Published records unavailable');return r.json();
}
async function correctionSearch(){
 const p=$('history-edit-panel');p.replaceChildren();node('h3','Find a published record',p);
 const h=await publishedHistory(),q=field(p,'Search by title or reference'),matches=node('div',undefined,p);
 const kind=field(p,'Correction type','item',[['item','Item details'],['archive','Archive or Album'],['identification','Identify a person in an Item']]);
 function draw(){matches.replaceChildren();const k=kind.value,records=k==='archive'?h.archives:h.items;
  for(const r of records.filter(r=>(r.title+' '+(r.archive_id||r.item_id)).toLowerCase().includes(q.value.trim().toLowerCase())))button(matches,r.title,()=>correctionForm(k,r.archive_id||r.item_id,h));
  if(!matches.children.length)node('p','No matching published records.',matches);
 }
 q.oninput=draw;kind.onchange=draw;draw();
}
async function correctionForm(kind,id,history=null){
 const p=$('history-edit-panel');p.replaceChildren();node('h3','Propose a correction',p);
 const {record}=await api(prefix+'proposal-record?kind='+kind+'&id='+encodeURIComponent(id));
 node('h4',record.title,p);node('p','Your proposed correction remains private until approved by the Rabbi or Secretary.',p);
 let build;
 if(kind==='identification'){
  let person=null;const q=field(p,'Find Person by name'),matches=node('div',undefined,p),selected=node('p','No Person selected',p);
  for(const row of record.identifications||[])node('p','Position '+(row.display_order??'?')+': '+row.display_name,p);
  button(p,'Search Persons',async()=>{const r=await api(prefix+'proposal-persons?q='+encodeURIComponent(q.value));matches.replaceChildren();for(const personOption of r.persons)button(matches,personOption.display_name,()=>{person=personOption;selected.textContent=person.display_name;matches.replaceChildren()})});
  const position=field(p,'Position, left to right (optional)');position.type='number';position.min='1';position.step='1';
  const row=field(p,'Photograph row (optional)');
  build=()=>{if(!person)throw Error('Select a Person');return {person_id:person.person_id,position:position.value?Number(position.value):null,row_label:row.value}};
 }else{
  const fields={};for(const [k,l] of (kind==='item'?[['title','Title'],['caption','Short caption'],['description','Description'],['date_label','Date'],['transcript','Transcript']]:[['title','Title'],['description','Description'],['date_label','Date']]))fields[k]=field(p,l,record[k],null,!['date_label','title'].includes(k));
  let members=[...(record.members||[])],cover=record.cover_item_id||'',keyItem=record.key_item_id||'';
  if(kind==='archive'){
   const list=node('div',undefined,p),selectors=node('div',undefined,p);
   function draw(){
    list.replaceChildren();selectors.replaceChildren();node('h4','Proposed Item display order',list);
    members.forEach((m,i)=>{const line=node('div',undefined,list);line.className='history-member';node('span',m.title,line);
     button(line,'Move up',()=>{[members[i-1],members[i]]=[members[i],members[i-1]];draw()}).disabled=i===0;
     button(line,'Move down',()=>{[members[i],members[i+1]]=[members[i+1],members[i]];draw()}).disabled=i===members.length-1;
     button(line,'Remove',()=>{members.splice(i,1);if(cover===m.item_id)cover='';if(keyItem===m.item_id)keyItem='';draw()});
    });
    const opts=[['','Not selected'],...members.map(m=>[m.item_id,m.title])];const c=field(selectors,'Cover Item',cover,opts);c.onchange=()=>cover=c.value;
    if(record.cover_person_id&&!cover)node('p','Existing portrait cover will be retained unless another Cover Item is selected.',selectors);
    if(record.collection_type==='archive'){const k=field(selectors,'Key Item',keyItem,opts);k.onchange=()=>keyItem=k.value}
   }
   draw();const h=history||await publishedHistory(),search=field(p,'Find published Items to add'),matches=node('div',undefined,p);
   button(p,'Search Items',()=>{matches.replaceChildren();for(const m of h.items.filter(m=>!members.some(x=>x.item_id===m.item_id)&&m.title.toLowerCase().includes(search.value.toLowerCase())))button(matches,m.title,()=>{members.push({item_id:m.item_id,title:m.title});matches.replaceChildren();draw()})});
  }
  build=()=>{const patch={};for(const [k,f] of Object.entries(fields)){const value=f.value.trim()||null;if(value!==(record[k]??null))patch[k]=value}
   if(kind==='archive'){const ids=members.map(m=>m.item_id);if(JSON.stringify(ids)!==JSON.stringify(record.item_ids))patch.item_ids=ids;if((cover||null)!==record.cover_item_id)patch.cover_item_id=cover||null;if((keyItem||null)!==record.key_item_id)patch.key_item_id=keyItem||null}
   return patch;
  };
 }
 const reason=field(p,'Reason and supporting evidence','',null,true);
 button(p,'Submit correction for review',async()=>{if(!reason.value.trim())throw Error('Explain why the correction is needed');const patch=build();if(!Object.keys(patch).length)throw Error('Change at least one field');await api(prefix+'proposals',{kind,id,expected_public:record,patch,reason:reason.value});await correctionQueue();status('Correction submitted and verified. The public record is unchanged.')});
}
async function correctionQueue(){
 const p=$('history-edit-panel');p.replaceChildren();const admin=['rabbi','secretary'].includes(role);
 node('h3',admin?'Review corrections':'My submitted corrections',p);
 const {proposals}=await api(prefix+'proposals');if(!proposals.length)node('p','No submitted corrections.',p);
 for(const q of proposals){const card=node('article',undefined,p);card.className='history-identification-position';node('h4',q.before.title+' — '+q.status,card);node('p','Submitted by '+q.submitted_by+' · '+q.submitted_at,card);node('p',q.reason,card);
  for(const [k,v] of Object.entries(q.patch)){node('h4',k.replaceAll('_',' '),card);node('p','Previous: '+(q.before[k]==null?'Not recorded':JSON.stringify(q.before[k])),card);node('p','Proposed: '+(k==='person_id'&&q.proposed_person_name?q.proposed_person_name:v==null?'Remove value':JSON.stringify(v)),card)}
  if(q.review_note)node('p','Review note: '+q.review_note,card);
  if(admin&&q.status==='pending'){const note=field(card,'Review note','',null,true);for(const [decision,label] of [['approve','Approve and apply'],['reject','Reject correction']])button(card,label,async()=>{if(!confirm(decision==='approve'?'Apply this correction to the published record?':'Reject this correction?'))return;await api(prefix+'review-proposal?id='+encodeURIComponent(q.proposal_id),{decision,note:note.value});await correctionQueue();status('Correction '+(decision==='approve'?'approved and applied':'rejected')+' and verified.')})}
 }
}
async function recoveryScreen(){
 const p=$('history-edit-panel');p.replaceChildren();node('h3','Resume interrupted uploads',p);const {uploads}=await api(prefix+'upload-recovery');
 if(!uploads.length)node('p','No pending uploads.',p);
 for(const u of uploads){const card=node('article',undefined,p);card.className='history-identification-position';node('h4',u.title+' — '+u.upload_type,card);node('p',u.asset_state==='ready'?'Original file verified and stored.':'Reselect the same file to finish storing the bytes.',card);
  const finish=async r=>{await workspace();const id=r.item?.item_id||r.item_id||u.item_id;itemForm((await api(prefix+'item?id='+encodeURIComponent(id))).item);status(r.replication_pending?'Upload verified; public replication pending.':'Upload completed and verified.')};
  if(u.asset_state==='ready')button(card,'Resume verified file',async()=>finish(await finishVerifiedUpload(u.upload_type,await api(prefix+'resume-upload?type='+u.upload_type+'&id='+encodeURIComponent(u.ticket)),u.item_id)));
  else{const file=field(card,'Reselect the same file');file.type='file';file.accept='image/jpeg,image/png,image/webp,image/gif,application/pdf';
   button(card,'Resume selected file',async()=>{if(!file.files[0])throw Error('Select the original upload file');await finish(u.upload_type==='original'?await uploadOriginal({title:u.title,item_type:u.item_type,archive_id:u.archive_id},file.files[0],u.client_key):await uploadEnhancement(u.item_id,file.files[0],u.client_key))});
  }
  if(u.upload_type==='original'&&u.archive_id)button(card,'Finish as standalone Item',async()=>{if(!confirm('Remove the pending upload from its original Archive?'))return;await api(prefix+'detach-upload?id='+encodeURIComponent(u.ticket),{});await recoveryScreen();status('Archive association removed from pending upload. Resume to finish.')});
 }
}
$('history-correction').onclick=()=>run(correctionSearch,$('history-correction'));
$('history-proposals').onclick=()=>run(correctionQueue,$('history-proposals'));
$('history-recovery').onclick=()=>run(recoveryScreen,$('history-recovery'));
if(token)workspace().catch(()=>{shared.clear();token='';status('Please authenticate to continue.')});


window.addEventListener('storage',e=>{if(e.key===shared.key)location.reload()});
