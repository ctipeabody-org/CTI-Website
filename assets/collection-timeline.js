/* Shared timeline presentation for public, already-filtered collection data. */
export function renderTimeline(container, collection, items, itemHref) {
  const byId = new Map(items.map(item => [item.item_id, item]));
  const rows = (collection.memberships || []).map(member => ({member,item:byId.get(member.item_id)}))
    .filter(row => row.item && row.item.publication_status === 'published')
    .map(row => ({...row,date:row.member.timeline_date_label || row.member.timeline_date || row.item.date_label || '',
      sortDate:row.member.timeline_date || (String(row.item.date_label || '').match(/(?:18|19|20)\d{2}/)||[])[0] || '9999'}))
    .sort((a,b)=>a.sortDate.localeCompare(b.sortDate)||(a.member.display_order??0)-(b.member.display_order??0)||a.item.item_id.localeCompare(b.item.item_id));
  const make=(tag,cls,value)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(value!=null)e.textContent=value;return e};
  const fragment=document.createDocumentFragment();
  for(const {item,date} of rows){
    const row=make('article','history-row');
    const href=itemHref(item);
    const thumb=make('a','history-thumb');thumb.href=href;
    if(item.thumbnail_path){
      const img=make('img');img.src=item.thumbnail_path;img.alt=item.caption||item.title;img.loading='lazy';img.width=800;img.height=600;thumb.append(img);
    }else{thumb.textContent='View Item';}
    const line=make('div','history-line');line.setAttribute('aria-hidden','true');
    const copy=make('div','history-copy');
    copy.append(make('div','year',date||'Date unknown'));
    const heading=make('h3');const link=make('a',null,item.title);link.href=href;heading.append(link);copy.append(heading);
    if(item.description)copy.append(make('p',null,item.description));
    row.append(thumb,line,copy);fragment.append(row);
  }
  if(!rows.length)fragment.append(make('p',null,'No historical Items are currently published in this timeline.'));
  container.replaceChildren(fragment);
  return rows.length;
}
