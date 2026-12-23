window.CTIHistoricalItems=async function(parent,id,provided){
 try{
 const data=provided||await fetch('https://cti-admin-api.congregation-tifereth-israel.workers.dev/public/history-person?id='+encodeURIComponent(id)).then(r=>r.ok?r.json():null);
 if(!data?.items?.length)return;
 const section=document.createElement('section');section.style.marginTop='2rem';
 const heading=document.createElement('h2');heading.textContent='Historical Items';section.append(heading);
 const grid=document.createElement('div');grid.style.cssText='display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:16px';
 for(const item of data.items){
 const a=document.createElement('a');a.href='history-item.html?id='+encodeURIComponent(item.item_id);
 const path=item.files?.find(f=>f.role==='thumbnail')?.github_path;
 if(path&&/^(assets|content)\/[a-zA-Z0-9_./% -]+$/.test(path)&&!path.includes('..')){
 const img=document.createElement('img');img.src='https://raw.githubusercontent.com/ctipeabody-org/CTI-Website/operational-v2-assets/'+path.split('/').map(encodeURIComponent).join('/');img.alt='';img.loading='lazy';img.style.cssText='width:100%;aspect-ratio:4/3;object-fit:cover;border-radius:8px';a.append(img)}
 const label=document.createElement('p');label.textContent=item.title;a.append(label);grid.append(a)}
 section.append(grid);parent.append(section);
 }catch{}
};