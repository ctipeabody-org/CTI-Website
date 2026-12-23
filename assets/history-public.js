/* Public history views share a single database endpoint. */
const root=document.getElementById('history-content');
const mode=root.dataset.view;
const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text)n.textContent=text;if(cls)n.className=cls;return n};
const href=(kind,id)=>'history-'+kind+'.html?id='+encodeURIComponent(id);
const asset=p=>typeof p==='string'&&/^(assets|content)\/[a-zA-Z0-9_./% -]+$/.test(p)&&!p.includes('..')?p:null;
const file=(i,role)=>asset(i?.files?.find(f=>f.role===role)?.github_path);
function card(x,kind,cover){
 const a=el('a',null,'history-card');a.href=href(kind,kind==='archive'?x.archive_id:x.item_id);
 const src=file(cover,'thumbnail');if(src){const img=el('img');img.src=src;img.alt='';img.loading='lazy';a.append(img)}
 a.append(el('h3',x.title),el('p',x.date_label||'Date unknown'),el('p',kind==='archive'?'Archive':x.item_type));return a;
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
  const grid=el('div',null,mode==='timeline'?'history-list':'history-grid');
  for(const row of rows)grid.append(card(row.x,row.kind,row.cover));
  root.append(grid);if(!rows.length)root.append(el('p','No published records are available.'));return;
 }
 const x=mode==='archive'?archives.find(a=>a.archive_id===id):byId.get(id);
 if(!x){root.append(el('p','Record unavailable.'));return}
 document.title=x.title+' | CTI History';root.append(el('h2',x.title),el('p',x.date_label),el('p',x.description));
 if(mode==='archive'){
  const grid=el('div',null,'history-grid');
  for(const m of memberships.filter(m=>m.archive_id===id)){const i=byId.get(m.item_id);if(i)grid.append(card(i,'item',i))}
  root.append(grid);
 }else{
  if(x.caption)root.append(el('p',x.caption));
  const seen=new Set();
  for(const f of x.files||[]){const src=asset(f.github_path);if(!src||seen.has(src)||f.role==='thumbnail')continue;seen.add(src);
   const a=el('a',null,'history-file');a.href=src;
   if(/\.(jpg|jpeg|png|webp|gif)$/i.test(src)){const img=el('img');img.src=src;img.alt=x.caption||x.title;a.append(img)}else a.textContent='View '+f.role;
   root.append(a);
  }
  for(const m of memberships.filter(m=>m.item_id===id)){const a=archives.find(a=>a.archive_id===m.archive_id);if(a){const link=el('a','Back to '+a.title);link.href=href('archive',a.archive_id);root.append(el('p'));root.lastChild.append(link)}}
 }
}
render().catch(()=>{root.replaceChildren(el('p','Historical records are temporarily unavailable.'))});
