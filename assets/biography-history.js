window.CTIHistoricalItems=async function(parent,id,provided){
 try{
 const data=provided||await fetch('https://cti-admin-api.congregation-tifereth-israel.workers.dev/public/history-person?id='+encodeURIComponent(id)).then(r=>r.ok?r.json():null);
 if(!data?.items?.length)return;
 const section=document.createElement('section');section.style.cssText='margin-top:2rem;padding:0;min-width:0;max-width:100%';
 const heading=document.createElement('h2');heading.textContent='Historical Items';section.append(heading);
 const grid=document.createElement('div');grid.style.cssText='display:flex;gap:16px;overflow-x:auto;scroll-snap-type:x proximity;padding:4px 4px 14px;max-width:100%;align-items:flex-start';
 grid.tabIndex=0;grid.setAttribute('aria-label','Scroll through historical Items');
 for(const item of data.items){
 const a=document.createElement('a');a.style.cssText='flex:0 0 160px;min-width:0;scroll-snap-align:start;text-decoration:none';a.href='history-item.html?id='+encodeURIComponent(item.item_id);
 const path=item.files?.find(f=>f.role==='thumbnail')?.github_path;
 if(path&&/^(assets|content)\/[a-zA-Z0-9_./% -]+$/.test(path)&&!path.includes('..')){
 const img=document.createElement('img');img.src='https://raw.githubusercontent.com/ctipeabody-org/CTI-Website/operational-v2-assets/'+path.split('/').map(encodeURIComponent).join('/');img.alt='';img.loading='lazy';img.style.cssText='width:100%;aspect-ratio:4/3;object-fit:contain;border-radius:8px';a.append(img)}
 const label=document.createElement('p');label.textContent=item.title;label.style.cssText='font-size:14px;line-height:1.4;margin:6px 0;overflow-wrap:anywhere';a.append(label);grid.append(a)}
 section.append(grid);parent.append(section);
 }catch{}
};