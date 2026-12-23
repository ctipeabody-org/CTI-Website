/* Public history views share a single database endpoint. */
const root=document.getElementById('history-content');
const mode=root.dataset.view;
const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text)n.textContent=text;if(cls)n.className=cls;return n};
const href=(kind,id)=>'history-'+kind+'.html?id='+encodeURIComponent(id);
const asset=p=>typeof p==='string'&&/^(assets|content)\/[a-zA-Z0-9_./% -]+$/.test(p)&&!p.includes('..')?'https://raw.githubusercontent.com/ctipeabody-org/CTI-Website/operational-v2-assets/'+p.split('/').map(encodeURIComponent).join('/'):null;
const file=(i,role)=>asset(i?.files?.find(f=>f.role===role)?.github_path);
function timelineRow(x,cover){
 const row=el('div',null,'history-row');
 const a=el('a',null,'history-thumb');a.href=href('archive',x.archive_id);
 const src=file(cover,'thumbnail');
 if(src){const img=el('img');img.src=src;img.alt=x.title;img.loading='lazy';a.append(img)}else a.textContent='View Archive';
 const copy=el('div',null,'history-copy'),title=el('h3'),link=el('a',x.title);link.href=a.href;title.append(link);
 copy.append(el('div',x.date_label,'year'),title);
 row.append(a,el('div',null,'history-line'),copy);return row;
}
function card(x,kind,cover){
 const a=el('a',null,'history-card');a.href=href(kind,kind==='archive'?x.archive_id:x.item_id);
 const src=file(cover,'thumbnail');if(src){const img=el('img');img.src=src;img.alt='';img.loading='lazy';a.append(img)}
 a.append(el('h3',x.title),el('p',x.date_label||'Date unknown'),el('p',kind==='archive'?(x.collection_type==='album'?'Album':'Archive'):x.item_type));return a;
}
function photoViewer(images,parent){
 if(!images.length)return;
 const dialog=el('dialog',null,'history-photo-viewer');
 const image=el('img'),caption=el('p'),controls=el('div');
 const close=el('button','Close'),prev=el('button','Previous'),next=el('button','Next'),original=el('a','Open original file');
 let index=0,trigger;
 const show=n=>{index=(n+images.length)%images.length;const current=images[index];image.src=current.src;image.alt=current.alt;caption.textContent=current.role+' — '+(index+1)+' of '+images.length;original.href=images.find(x=>x.role==='original')?.src||current.src;prev.disabled=next.disabled=images.length<2};
 close.onclick=()=>dialog.close();prev.onclick=()=>show(index-1);next.onclick=()=>show(index+1);
 dialog.addEventListener('keydown',e=>{if(e.key==='ArrowLeft'){e.preventDefault();show(index-1)}if(e.key==='ArrowRight'){e.preventDefault();show(index+1)}});
 dialog.addEventListener('close',()=>trigger?.focus());
 controls.append(close,prev,next,original);dialog.append(controls,image,caption);parent.append(dialog);
 images.forEach((x,i)=>x.link.addEventListener('click',e=>{e.preventDefault();trigger=x.link;show(i);dialog.showModal();close.focus()}));
}
function people(item,parent){
 const persons=item.identifications||[];
 if(!persons.length)return;
 const section=el('section',null,'history-transcript');
 section.append(el('h3','People identified in this Item'));
 const list=el('ul');
 for(const person of persons){
  const li=el('li'),link=el('a',person.display_name);
  link.href='person.html?id='+encodeURIComponent(person.person_id);
  li.append(link);list.append(li);
 }
 section.append(list);parent.append(section);
}
function credits(item,parent){
 const values=[...new Set((item.sources||[]).flatMap(s=>[s.citation,s.acknowledgment]).filter(Boolean))];
 if(values.length){const section=el('section',null,'history-transcript');section.append(el('h3','Sources and acknowledgments'));for(const value of values)section.append(el('p',value));parent.append(section)}
}
async function transcripts(item,parent){
 if(item.transcript){const section=el('section',null,'history-transcript');section.append(el('h3','Transcript'),el('div',item.transcript,'history-transcript-text'));parent.append(section);return}

 const paths=[...new Set((item.files||[]).filter(f=>f.role==='transcription').map(f=>asset(f.github_path)).filter(Boolean))];
 for(const path of paths){
  const section=el('section',null,'history-transcript');section.append(el('h3','Transcript'));
  const link=el('a','Open transcript');link.href=path;section.append(link);
  if(/\.(txt|md)$/i.test(path)){try{const r=await fetch(path);if(r.ok){const pre=el('div',await r.text(),'history-transcript-text');section.append(pre)}}catch{}}
  parent.append(section);
 }
}
async function render(){
 const response=await fetch(CTI_REPO.apiBase+'/public/history',{cache:'no-store'});if(!response.ok)throw Error('History unavailable');
 const {archives,items,memberships}=await response.json();
 const byId=new Map(items.map(i=>[i.item_id,i]));
 const date=x=>(String(x.date_label||'').match(/(?:18|19|20)\d{2}/)||[])[0]||'';
 const sort=(a,b)=>date(b).localeCompare(date(a))||a.title.localeCompare(b.title);
 const id=new URLSearchParams(location.search).get('id');
 root.replaceChildren();
 if(mode==='collections'||mode==='timeline'){
  const rows=archives.filter(a=>mode!=='timeline'||Number(a.appear_on_timeline)===1).map(a=>({x:a,kind:'archive',cover:byId.get(a.cover_item_id)}));
  if(mode==='collections')rows.push(...items.filter(i=>i.standalone).map(i=>({x:i,kind:'item',cover:i})));
  rows.sort((a,b)=>mode==='timeline'?sort(b.x,a.x):sort(a.x,b.x));
  const grid=el('div',null,mode==='timeline'?'history-timeline':'history-grid');
  for(const row of rows)grid.append(mode==='timeline'?timelineRow(row.x,row.cover):card(row.x,row.kind,row.cover));
  root.append(grid);if(!rows.length)root.append(el('p','No published records are available.'));return;
 }
 const x=mode==='archive'?archives.find(a=>a.archive_id===id):byId.get(id);
 if(!x){root.append(el('p','Record unavailable.'));return}
 document.title=x.title+' | CTI History';root.append(el('h2',x.title),el('p',x.date_label),el('p',x.description));
 if(mode==='archive'){
  const key=x.collection_type==='archive'?byId.get(x.key_item_id):null;
  if(key){
   const feature=el('section',null,'history-key-item');
   feature.append(el('h3',key.title));
   const link=el('a','View original Item');link.href=href('item',key.item_id);
   const src=file(key,'enhanced')||file(key,'original');
   if(src&&/\.(jpg|jpeg|png|webp|gif)$/i.test(src)){const img=el('img');img.src=src;img.alt=key.caption||key.title;feature.append(img)}
   feature.append(link);
   await transcripts(key,feature);credits(key,feature);
   root.append(feature);
  }
  root.append(el('h3',x.collection_type==='album'?'Album Items':'Archive Items'));
  const grid=el('div',null,'history-grid');
  for(const m of memberships.filter(m=>m.archive_id===id)){const i=byId.get(m.item_id);if(i)grid.append(card(i,'item',i))}
  root.append(grid);
 }else{
  if(x.caption)root.append(el('p',x.caption));
  const seen=new Set(),images=[];
  for(const f of x.files||[]){const src=asset(f.github_path);if(!src||seen.has(src)||['thumbnail','transcription'].includes(f.role))continue;seen.add(src);
   const a=el('a',null,'history-file');a.href=src;
   if(/\.(jpg|jpeg|png|webp|gif)$/i.test(src)){const img=el('img');img.src=src;img.alt=x.caption||x.title;a.append(img);images.push({src,alt:img.alt,role:f.role,link:a})}else a.textContent='View '+f.role;
   root.append(a);
  }
  photoViewer(images,root);people(x,root);await transcripts(x,root);credits(x,root);
  for(const m of memberships.filter(m=>m.item_id===id)){const a=archives.find(a=>a.archive_id===m.archive_id);if(a){const link=el('a','Back to '+a.title);link.href=href('archive',a.archive_id);root.append(el('p'));root.lastChild.append(link)}}
 }
}
render().catch(()=>{root.replaceChildren(el('p','Historical records are temporarily unavailable.'))});
