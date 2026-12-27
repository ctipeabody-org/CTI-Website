window.CTIHistoricalItems=async function(parent,id,provided){
 try{
 const data=provided||await fetch('https://cti-admin-api.congregation-tifereth-israel.workers.dev/public/history-person?id='+encodeURIComponent(id)).then(r=>r.ok?r.json():null);
 if(!data)return;
 const image=p=>!p?'':/^https:\/\//i.test(p)||p.startsWith('assets/portraits/')?p:'https://raw.githubusercontent.com/ctipeabody-org/CTI-Website/operational-v2-assets/'+p.split('/').map(encodeURIComponent).join('/');
 const render=(title,records,scroll)=>{
 if(!records.length)return;
 const section=document.createElement('section');section.style.cssText='margin-top:2rem;padding:0;min-width:0;max-width:100%;width:100%;grid-column:1/-1;box-sizing:border-box';
 const heading=document.createElement('h2');heading.textContent=title;section.append(heading);
 const grid=document.createElement('div');grid.style.cssText=scroll?'display:flex;gap:16px;overflow-x:auto;scroll-snap-type:x proximity;padding:4px 4px 14px;max-width:100%':'display:grid;gap:12px';
 if(scroll){grid.tabIndex=0;grid.setAttribute('aria-label',title)}
 for(const item of records){
 const a=document.createElement('a');a.style.cssText=scroll?'flex:0 0 160px;min-width:0;scroll-snap-align:start;text-decoration:none':'display:flex;align-items:center;gap:16px;padding:12px;border:1px solid #b89a61;border-radius:8px;text-decoration:none';
 a.href=(item.archive_id?'history-archive.html?id=':'history-item.html?id=')+encodeURIComponent(item.archive_id||item.item_id);
 const thumbnail=item.files?.find(f=>f.role==='thumbnail');
 const path=item.cover_image||thumbnail?.asset_url||thumbnail?.github_path;
 if(path){const img=document.createElement('img');img.src=image(path);img.alt='';img.loading='lazy';img.style.cssText=(scroll?'width:100%':'width:100px')+';aspect-ratio:4/3;object-fit:contain;border-radius:8px';a.append(img)}
 const label=document.createElement('span');label.textContent=item.title;label.style.cssText=scroll?'display:block;font-size:14px;margin-top:6px':'font-size:18px;font-weight:600';a.append(label);grid.append(a)}
 section.append(grid);parent.append(section);
 };
 render('Obituary',data.obituaries||[],false);
 render('Historical Items & Archives',[...(data.archives||[]),...(data.items||[])],true);
 }catch(e){console.warn('Historical links unavailable',e)}
};

