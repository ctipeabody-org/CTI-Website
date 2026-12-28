/* Public history views share a single database endpoint. */
const root=document.getElementById('history-content');
const mode=root.dataset.view;
const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text)n.textContent=text;if(cls)n.className=cls;return n};
const href=(kind,id)=>'history-'+kind+'.html?id='+encodeURIComponent(id);
const asset=p=>typeof p==='string'&&/^(assets|content)\/[a-zA-Z0-9_./% -]+$/.test(p)&&!p.includes('..')?'https://raw.githubusercontent.com/ctipeabody-org/CTI-Website/operational-v2-assets/'+p.split('/').map(encodeURIComponent).join('/'):null;
const versionedAsset=f=>{const url=typeof f?.asset_url==='string'&&/^https:\/\/cti-admin-api\.congregation-tifereth-israel\.workers\.dev\/public\/history-asset\/assets\/(originals|thumbnails|enhanced)\/ITM[0-9]{6}-[A-Z]{3}-[0-9]+\.[a-z]+$/.test(f.asset_url)?f.asset_url:asset(f?.github_path);return url&&f.revision!=null?url+'?v='+encodeURIComponent(f.revision):url};
const file=(i,role)=>versionedAsset(i?.files?.find(f=>f.role===role));
const coverUrl=p=>typeof p==='string'&&(/^https:\/\//i.test(p)||/^assets\/portraits\/[a-zA-Z0-9_.-]+$/.test(p))?p:asset(p);
const isImage=url=>/\.(jpg|jpeg|png|webp|gif)$/i.test(url.split('?')[0]);
async function browserHistory(){
 const base=CTI_REPO.apiBase,key='cti-public-history:v7:'+base;
 const get=async path=>{const r=await fetch(base+path,{cache:'no-store'});if(!r.ok)throw Error('History unavailable');return r.json()};
 let cached;try{cached=JSON.parse(localStorage.getItem(key))}catch{}
 for(let attempt=0;attempt<3;attempt++){
  let version;try{version=(await get('/public/history?revision=1')).revision}catch{return get('/public/history')}
  if(typeof version!=='string')return get('/public/history');
  if(cached?.revision===version&&Array.isArray(cached.data?.items)&&Array.isArray(cached.data?.archives)&&Array.isArray(cached.data?.memberships))return cached.data;
  const data=await get('/public/history');
  if((await get('/public/history?revision=1')).revision!==version)continue;
  try{localStorage.setItem(key,JSON.stringify({revision:version,data}))}catch{}
  return data;
 }
 return get('/public/history');
}
function timelineRow(x){
 const row=el('div',null,'history-row');
 const a=el('a',null,'history-thumb');a.href=href('archive',x.archive_id);
 const src=coverUrl(x.cover_image);
 if(src){const img=el('img');img.src=src;img.alt=x.title;img.loading='lazy';a.append(img)}else a.textContent='View Archive';
 const copy=el('div',null,'history-copy'),title=el('h3'),link=el('a',x.title);link.href=a.href;title.append(link);
 copy.append(el('div',x.date_label,'year'),title);
 row.append(a,el('div',null,'history-line'),copy);return row;
}
function card(x,kind,cover){
 const a=el('a',null,'history-card');a.href=href(kind,kind==='archive'?x.archive_id:x.item_id);
 const src=kind==='archive'?coverUrl(x.cover_image):file(cover,'thumbnail')||file(cover,'enhanced')||file(cover,'original');if(src){const img=el('img');img.src=src;img.alt='';img.loading='lazy';a.append(img)}
 a.append(el('h3',x.title));
 const date=String(x.date_label||'').trim();
 if(date&&!/^(date unknown|unknown|undated|n\/a)$/i.test(date))a.append(el('p',date));
 const caption=String((kind==='archive'?x.description:x.caption||x.description)||'').trim();
 if(caption&&caption!==x.title){const p=el('p',caption,'history-card-caption');p.style.cssText='display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden';a.append(p)}
 return a;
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
function people(items,parent){
 const persons=[...new Map(items.flatMap(i=>i.identifications||[]).map(p=>[p.person_id,p])).values()];
 if(!persons.length)return;
 const section=el('section',null,'history-people');
 section.append(el('h3','People identified'));
 const strip=el('div',null,'history-people-strip');strip.tabIndex=0;strip.setAttribute('aria-label','Browse identified people');
 for(const person of persons){
  const link=el('a',null,'history-person');link.href='person.html?id='+encodeURIComponent(person.person_id);
  const img=el('img');img.alt='';img.loading='lazy';
  const fallback='assets/biographies/placeholder.svg';
  const p=person.public_portrait;
  img.src=typeof p==='string'&&(/^https:\/\//i.test(p)||(/^assets\/[a-zA-Z0-9_./% -]+$/.test(p)&&!p.includes('..')))?p:fallback;
  img.addEventListener('error',()=>{img.src=fallback},{once:true});
  link.append(img,el('span',person.display_name));strip.append(link);
 }
 section.append(strip);parent.append(section);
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
 const {archives,items,memberships}=await browserHistory();
 const byId=new Map(items.map(i=>[i.item_id,i]));
 // Dates are historical labels, not necessarily complete calendar dates.  Sort
 // using the available precision; never manufacture a display date.
 const date=x=>{
  const label=String(x.date_label||'').trim(),year=label.match(/\b(?:18|19|20)\d{2}\b/);
  if(!year)return null;
  const iso=label.match(/\b((?:18|19|20)\d{2})-(\d{2})(?:-(\d{2}))?\b/);
  if(iso)return Number(year[0])*10000+Number(iso[2])*100+Number(iso[3]||0);
  const months=['january','february','march','april','may','june','july','august','september','october','november','december'];
  const month=label.match(/\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b\.?\s*(\d{1,2})?(?!\d)/i);
  let m=month?months.findIndex(n=>n.startsWith(month[1].toLowerCase().slice(0,3)))+1:0;
  const day=month&&Number(month[2])<=31?Number(month[2]||0):0;
  if(!m){const season=label.match(/\b(spring|summer|fall|autumn|winter)\b/i);if(season)m={spring:3,summer:6,fall:9,autumn:9,winter:12}[season[1].toLowerCase()]}
  return Number(year[0])*10000+m*100+day;
 };
 const compare=(a,b,ascending=false)=>{
  const ad=date(a),bd=date(b);
  if(ad===null||bd===null){if(ad!==bd)return ad===null?1:-1}
  else if(ad!==bd)return ascending?ad-bd:bd-ad;
  return a.title.localeCompare(b.title)||String(a.archive_id||a.item_id).localeCompare(String(b.archive_id||b.item_id));
 };
 const id=new URLSearchParams(location.search).get('id');
 root.replaceChildren();
 if(mode==='collections'||mode==='timeline'){
  const rows=archives.filter(a=>!a.obituary_person_id).filter(a=>mode!=='timeline'||Number(a.appear_on_timeline)===1).map(a=>({x:a,kind:'archive',cover:byId.get(a.cover_item_id)}));
  if(mode==='collections')rows.push(...items.filter(i=>i.standalone).map(i=>({x:i,kind:'item',cover:i})));
  rows.sort((a,b)=>compare(a.x,b.x,mode==='timeline'));
  const grid=el('div',null,mode==='timeline'?'history-timeline':'history-grid');
  for(const row of rows)grid.append(mode==='timeline'?timelineRow(row.x):card(row.x,row.kind,row.cover));
  root.append(grid);if(!rows.length)root.append(el('p','No published records are available.'));return;
 }
 const x=mode==='archive'?archives.find(a=>a.archive_id===id):byId.get(id);
 if(!x){root.append(el('p','Record unavailable.'));return}
 document.title=x.title+' | CTI History';const heading=el('h2',x.title);root.append(heading,el('p',x.date_label),el('p',x.description));
 if(mode==='archive'){
  const ordered=archives.filter(a=>x.obituary_person_id? a.obituary_person_id===x.obituary_person_id:!a.obituary_person_id).sort((a,b)=>compare(a,b,true));
  const position=ordered.findIndex(a=>a.archive_id===id);
  const nav=el('nav',null,'history-archive-nav');nav.setAttribute('aria-label','Browse Archives');
  for(const [offset,label,symbol] of [[-1,'Previous Archive','◀'],[1,'Next Archive','▶']]){
   const target=ordered[position+offset],a=el(target?'a':'span',symbol);
   if(target){a.href=href('archive',target.archive_id);a.title=target.title}a.setAttribute('aria-label',label);nav.append(a);
  }
  root.prepend(nav);
  const members=memberships.filter(m=>m.archive_id===id).sort((a,b)=>a.display_order-b.display_order).map(m=>byId.get(m.item_id)).filter(Boolean);
  if(members.length){
   let index=Math.max(0,members.findIndex(i=>i.item_id===x.key_item_id));
   const strip=el('nav',null,'history-thumbnail-strip');strip.setAttribute('aria-label','Browse Archive images');
   const feature=el('section',null,'history-key-item history-reading-layout history-archive-reading');
   const left=el('div'),right=el('div');feature.append(left,right);root.append(feature);
   const show=()=>{
    const item=members[index];for(const b of strip.children)b.setAttribute('aria-pressed',String(Number(b.dataset.itemIndex)===index));left.replaceChildren(el('h3',item.title));right.replaceChildren();
    const link=el('a',null,'history-main-image');link.href=href('item',item.item_id);
    const src=[file(item,'enhanced'),file(item,'original'),file(item,'thumbnail')].find(url=>url&&isImage(url));
    if(src&&isImage(src)){const img=el('img');img.src=src;img.alt=item.caption||item.title;link.append(img)}else link.textContent='Open Item';
    left.append(link);
    const controls=el('div',null,'history-item-nav');
    const prev=el('button','◀'),next=el('button','▶');prev.setAttribute('aria-label','Previous Item');next.setAttribute('aria-label','Next Item');
    prev.disabled=index===0;next.disabled=index===members.length-1;
    prev.onclick=()=>{index--;show()};next.onclick=()=>{index++;show()};
    controls.append(prev,el('span',(index+1)+' of '+members.length),next);left.append(controls);
    const open=el('a','View Item');open.href=link.href;left.append(open);
    const panel=el('div');right.append(panel);transcripts(item,panel);credits(item,panel);
    feature.classList.toggle('history-no-transcript',!item.transcript&&!item.files?.some(f=>f.role==='transcription')&&!item.sources?.length);
   };
   if(members.length>1){for(const [n,item] of members.entries()){if(item.item_id===x.key_item_id)continue;const b=el('button');b.dataset.itemIndex=String(n);b.type='button';b.title=item.title;b.setAttribute('aria-label',item.title);const src=file(item,'thumbnail')||file(item,'enhanced')||file(item,'original');if(src&&isImage(src)){const img=el('img');img.src=src;img.alt=item.title;b.append(img)}else b.textContent=item.title;b.onclick=()=>{index=n;show()};strip.append(b)}if(strip.childElementCount)feature.after(strip)}show();
   people(members,root);
  }
 }else{
  if(x.caption)root.append(el('p',x.caption));
  const seen=new Set(),images=[];
  const originalCount=new Set((x.files||[]).filter(f=>f.role==='original').map(f=>f.github_path)).size;
  const layout=el('div',null,'history-reading-layout');const visual=el('div'),reading=el('div');layout.append(visual,reading);root.append(layout);
  for(const f of [...(x.files||[])].sort((a,b)=>(a.role==='enhanced'?0:1)-(b.role==='enhanced'?0:1))){const src=versionedAsset(f);if(!src||seen.has(f.github_path)||['thumbnail','transcription'].includes(f.role))continue;seen.add(f.github_path);
   const a=el('a',null,'history-file');a.href=src;
   if(isImage(src)){const alt=x.caption||x.title;if(!images.length){const img=el('img');img.src=src;img.alt=alt;a.append(img)}else a.textContent='View '+f.role+' image'+(f.role==='original'&&originalCount>1?' '+f.sequence:'');images.push({src,alt,role:f.role,link:a})}else a.textContent='View '+f.role+' file'+(f.role==='original'&&originalCount>1?' '+f.sequence:'');
   visual.append(a);
  }
  if(!images.length){const src=file(x,'thumbnail');if(src&&isImage(src)){const preview=el('img');preview.src=src;preview.alt=x.caption||x.title;const a=el('a',null,'history-file');a.href=file(x,'original')||src;a.append(preview);visual.prepend(a)}}
  photoViewer(images,visual);await transcripts(x,reading);credits(x,reading);if(!reading.childElementCount)layout.classList.add('history-no-transcript');
  people([x],root);
  for(const m of memberships.filter(m=>m.item_id===id)){const a=archives.find(a=>a.archive_id===m.archive_id);if(a){const link=el('a','Back to '+a.title);link.href=href('archive',a.archive_id);root.append(el('p'));root.lastChild.append(link)}}
 }
}
render().catch(()=>{root.replaceChildren(el('p','Historical records are temporarily unavailable.'))});

