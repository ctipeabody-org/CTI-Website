/* CTI Meldathos: eight date-range columns, six plaques each; only reviewed records are shown. */
(()=>{'use strict';
const $=id=>document.getElementById(id);
const months=['Tishrei','Cheshvan','Kislev','Tevet','Shevat','Adar','Nisan','Iyar','Sivan','Tammuz','Av','Elul'];
const fmt=new Intl.DateTimeFormat('en-u-ca-hebrew',{month:'long',day:'numeric',year:'numeric'});
const normalize=m=>(m||'').replace(/^Adar(?: I| II)?$/,'Adar').replace(/Heshvan/,'Cheshvan').replace(/Tamuz/,'Tammuz').replace(/Tishri/,'Tishrei').replace(/Nissan/,'Nisan');
const parts=date=>{const p=fmt.formatToParts(date);return{month:normalize(p.find(x=>x.type==='month').value),day:Number(p.find(x=>x.type==='day').value),year:p.find(x=>x.type==='year').value}};
const txt=(tag,value,cls)=>{const n=document.createElement(tag);n.textContent=value;if(cls)n.className=cls;return n};
const plaque=(r,cls)=>{const outer=txt('div','','cti-plaque '+cls),face=txt('div','','cti-plaque-face');face.append(txt('span','In Loving Memory','cti-plaque-heading'),txt('strong',r.englishName));if(r.hebrewName)face.append(txt('span',r.hebrewName));if(r.hebrewDay&&r.hebrewMonth)face.append(txt('small',r.hebrewDay+' '+r.hebrewMonth));outer.append(face);if(meldadoWeekDates().has(normalize(r.hebrewMonth)+':'+r.hebrewDay))outer.classList.add('memorial-lit');return outer};
const approved=r=>r.approved===true||r.reviewStatus==='approved'||r.reviewStatus==='published'||r.reviewStatus==='stub';
let records=[],selected=0,active=null,services=[];
function monthRecords(){return records.filter(r=>normalize(r.hebrewMonth)===months[selected]).sort((a,b)=>a.hebrewDay-b.hebrewDay||a.englishName.localeCompare(b.englishName))}
function meldadoWeekDates(){const now=new Date();const localNoon=new Date(now.getFullYear(),now.getMonth(),now.getDate(),12);const sunday=new Date(localNoon);sunday.setDate(sunday.getDate()-sunday.getDay());const dates=new Set();for(let i=0;i<7;i++){const date=new Date(sunday);date.setDate(sunday.getDate()+i);const h=parts(date);dates.add(h.month+':'+h.day)}return dates}

function upcomingAnniversary(r){
 const today=new Date();today.setHours(12,0,0,0);
 for(let offset=0;offset<420;offset++){
  const d=new Date(today);d.setDate(today.getDate()+offset);
  const h=parts(d);
  if(normalize(h.month)===normalize(r.hebrewMonth)&&h.day===Number(r.hebrewDay))return d;
 }
 return null;
}
const englishDate=d=>new Intl.DateTimeFormat('en-US',{weekday:'long',month:'long',day:'numeric',year:'numeric'}).format(d);
function observance(r){
 const anniversary=upcomingAnniversary(r);
 if(!anniversary)return null;
 const evening=new Date(anniversary);evening.setDate(evening.getDate()-1);
 const iso=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
 const previous=services.filter(s=>s.date&&s.date<iso(anniversary)).sort((a,b)=>b.date.localeCompare(a.date))[0];
 return {anniversary,evening,service:previous||null};
}
function selectRecord(r){
 active=r.id;
 document.querySelectorAll('.plaque-slot button').forEach(b=>{const chosen=b.dataset.recordId===String(r.id);b.classList.toggle('is-selected',chosen);b.setAttribute('aria-pressed',String(chosen))});
 const area=$('memorial-detail');if(!area)return;area.hidden=false;area.replaceChildren();
 const heading=txt('h2','In Loving Memory'),layout=txt('div','', 'detail-layout');
 const top=txt('div','', 'detail-top-row'),brass=txt('div','', 'detail-plaque');
 brass.append(txt('strong',r.englishName));if(r.hebrewName&&r.hebrewName.trim())brass.append(txt('span',r.hebrewName,'plaque-hebrew-name'));if(r.dateOfBirth&&String(r.dateOfBirth).trim())brass.append(txt('small','Born: '+r.dateOfBirth,'plaque-birth-date'));brass.append(txt('small',(r.hebrewDay&&r.hebrewMonth?r.hebrewDay+' '+r.hebrewMonth:'Not recorded'),'plaque-memorial-date'));top.append(brass);
 if(r.photo){const portrait=txt('div','', 'detail-portrait');const im=document.createElement('img');im.src=r.photo;im.alt='Portrait of '+r.englishName;portrait.append(im);top.append(portrait)}
 if(!r.photo){const portrait=txt('div','', 'detail-portrait detail-portrait-empty');portrait.append(txt('span','Photograph may be added'));top.append(portrait)}
 const bio=txt('div','', 'detail-biography');
 if(r.biographyTitle&&r.biographyTitle!==r.englishName)bio.append(txt('h4',r.biographyTitle));
 if(r.hebrewName)bio.append(txt('p',r.hebrewName));
 bio.append(txt('p','Hebrew memorial date: '+(r.hebrewDay&&r.hebrewMonth?r.hebrewDay+' '+r.hebrewMonth:'Not recorded')));
 if(r.dateOfDeath)bio.append(txt('p','Date of death: '+r.dateOfDeath));

 if(r.obituaryUrl){try{const sourceUrl=new URL(r.obituaryUrl);if(sourceUrl.protocol==='https:'){const sourceLink=document.createElement('a');sourceLink.href=sourceUrl.href;sourceLink.target='_blank';sourceLink.rel='noopener noreferrer';sourceLink.textContent='Read obituary';sourceLink.className='memorial-obituary-link';bio.append(sourceLink)}}catch(e){/* Ignore invalid source URLs. */}}
 const right=txt('div','', 'detail-service-box'),dates=observance(r);
 right.append(txt('h3','Upcoming Meldatho'));
 if(dates){right.append(txt('p',englishDate(dates.anniversary),'observance-date'),txt('h4','Memorial Candle'),txt('p','Please light a memorial candle on the evening of '+englishDate(dates.evening)+'.'),txt('h4','Congregational Kaddish'));
 if(dates.service){const d=new Date(dates.service.date+'T12:00:00');right.append(txt('p','The congregation will remember your loved one and recite Kaddish at our scheduled service on '+englishDate(d)+'.'))}
 else right.append(txt('p','Please contact Congregation Tifereth Israel for information about the memorial Kaddish service.'))}
 else right.append(txt('p','Please contact the congregation for the upcoming memorial anniversary date.'));
 const actions=txt('div','', 'memorial-action-row');const profileLink=document.createElement('a');profileLink.href='meldatho.html?id='+encodeURIComponent(r.id);profileLink.textContent='View Meldatho';actions.append(profileLink);const edit=document.createElement('a');edit.href='admin/meldados-editor.html?id='+encodeURIComponent(r.id);edit.textContent='Update the Meldatho';edit.className='memorial-update-button';edit.setAttribute('aria-label','Update information for '+r.englishName+' (subject to administrator approval)');actions.append(edit);const tribute=document.createElement('a');tribute.href='meldado-tribute.html?id='+encodeURIComponent(r.id);tribute.textContent='Print / Save Memorial PDF';tribute.className='memorial-update-button';tribute.target='_blank';tribute.rel='noopener';actions.append(tribute);right.append(actions);top.append(right);layout.append(top,bio);area.append(heading,layout);requestAnimationFrame(()=>requestAnimationFrame(()=>{const goldLineTop=area.getBoundingClientRect().top+window.scrollY;const header=document.querySelector('header');const headerBottom=header?Math.max(0,header.getBoundingClientRect().bottom):0;const visibleOffset=Math.max(64,Math.min(220,headerBottom+56));window.scrollTo({top:Math.max(0,goldLineTop-visibleOffset),behavior:'smooth'});}));
}
function render(){if(!$('plaque-grid'))return;const m=months[selected];$('month-label').textContent=m;{const params=new URLSearchParams(location.search);params.set('month',m);history.replaceState(null,'','?'+params.toString())}const list=monthRecords();const grid=$('plaque-grid');grid.replaceChildren();const litDates=meldadoWeekDates();
const columns=Array.from({length:8},()=>[]);
// Evenly divide the sorted monthly memorials among eight columns.
// Each column has six plaques; dates shared across columns may overlap.
const visible=list.slice(0,48);
const base=Math.floor(visible.length/8),extra=visible.length%8;
let next=0;
for(let col=0;col<8;col++){
 const size=base+(col<extra?1:0);
 columns[col]=visible.slice(next,next+size);
 next+=size;
}
const labels=$('date-range-labels');
if(labels){labels.replaceChildren();for(let col=0;col<8;col++){
 const group=columns[col];
 const start=group.length?group[0].hebrewDay:null;
 const end=group.length?group[group.length-1].hebrewDay:null;
 labels.append(txt('span',start===null?'':start===end?String(start):start+'–'+end));
}}
for(let col=0;col<8;col++){for(let row=0;row<6;row++){const slot=txt('div','', 'plaque-slot');slot.style.gridColumn=String(col+1);slot.style.gridRow=String(row+1);const r=columns[col][row];if(r){if(litDates.has(normalize(r.hebrewMonth)+':'+r.hebrewDay)){slot.classList.add('memorial-lit');slot.title='Memorial lights illuminated this week'}const b=document.createElement('button');b.type='button';b.dataset.recordId=String(r.id);b.setAttribute('aria-pressed','false');b.append(txt('strong',r.englishName));b.title=r.englishName+' — '+r.hebrewDay+' '+m;b.onclick=()=>selectRecord(r);slot.append(b)}slot.append(txt('span','', 'memorial-bulb bulb-left'),txt('span','', 'memorial-bulb bulb-right'));grid.append(slot)}}
const overflow=list.slice(48);$('list-heading').textContent='Meldathos for '+m;const ul=document.createElement('ul');for(const r of list){const li=document.createElement('li');const b=document.createElement('button');b.textContent=r.hebrewDay+' '+m+' — '+r.englishName;b.onclick=()=>selectRecord(r);li.append(b);ul.append(li)}$('month-list').replaceChildren(list.length?ul:txt('p','No approved memorial records have been entered for this month.'));if(overflow.length)$('month-list').append(txt('p','The board has 48 plaques; '+overflow.length+' additional memorial(s) remain accessible in the list above.','muted'));const today=parts(new Date());if($('today-note'))$('today-note').textContent='Today’s Hebrew date (without sunset adjustment): '+today.day+' '+today.month+' '+today.year;const todayRecords=records.filter(r=>normalize(r.hebrewMonth)===today.month&&r.hebrewDay===today.day);const tu=document.createElement('ul');for(const r of todayRecords){const li=document.createElement('li');const b=document.createElement('button');b.textContent=r.englishName;b.onclick=()=>{selected=months.indexOf(today.month);render();selectRecord(r)};li.append(b);tu.append(li)}if($('today-list'))$('today-list').replaceChildren(todayRecords.length?tu:txt('p','No memorials listed for today.'));if($('memorial-detail'))$('memorial-detail').hidden=true;active=null}
function setupSearch(){const input=$('memorial-search-input'),results=$('memorial-search-results'),count=$('memorial-search-count');if(!input||!results)return;input.addEventListener('input',()=>{const query=input.value.trim().toLocaleLowerCase();results.replaceChildren();count.textContent='';if(!query)return;const matches=records.filter(r=>[r.englishName,r.hebrewName,r.rememberedBy].some(v=>String(v||'').toLocaleLowerCase().includes(query))).sort((a,b)=>a.englishName.localeCompare(b.englishName));count.textContent=matches.length+' matching Meldatho'+(matches.length===1?'':'s');const ul=document.createElement('ul');for(const r of matches){const li=document.createElement('li'),button=document.createElement('button');button.type='button';button.textContent=r.englishName+' — '+(r.hebrewDay&&r.hebrewMonth?r.hebrewDay+' '+r.hebrewMonth:'Not recorded');button.onclick=()=>{if(!$('plaque-grid')){location.href='meldados.html?month='+encodeURIComponent(normalize(r.hebrewMonth))+'&id='+encodeURIComponent(r.id);return}selected=months.indexOf(normalize(r.hebrewMonth));if(selected<0)selected=0;render();selectRecord(r)};li.append(button);ul.append(li)}results.append(ul)})}
function renderTodayProfiles(){const root=$('today-list');if(!root)return;const today=parts(new Date());if($('today-note'))$('today-note').textContent='Today’s Hebrew date (without sunset adjustment): '+today.day+' '+today.month+' '+today.year;const matches=records.filter(r=>normalize(r.hebrewMonth)===today.month&&Number(r.hebrewDay)===today.day).sort((a,b)=>a.englishName.localeCompare(b.englishName));root.replaceChildren();if(!matches.length){root.append(txt('p','No memorials listed for today.'));return}for(const r of matches){const article=txt('article','', 'memorial-detail');article.style.marginBottom='24px';const heading=txt('h2',r.englishName),layout=txt('div','', 'detail-layout'),left=txt('div','', 'detail-biography'),right=txt('div','', 'detail-service-box');if(r.hebrewName)left.append(txt('p',r.hebrewName));left.append(txt('p','Hebrew memorial date: '+(r.hebrewDay&&r.hebrewMonth?r.hebrewDay+' '+r.hebrewMonth:'Not recorded')));if(r.dateOfDeath)left.append(txt('p','Date of death: '+r.dateOfDeath));if(r.obituaryUrl){try{const u=new URL(r.obituaryUrl);if(u.protocol==='https:'){const a=document.createElement('a');a.href=u.href;a.textContent='Read obituary';a.target='_blank';a.rel='noopener noreferrer';left.append(a)}}catch(e){}}if(r.photo){const img=document.createElement('img');img.src=r.photo;img.alt='Portrait of '+r.englishName;img.className='memorial-portrait';right.append(img)}const dates=observance(r);if(dates){right.append(txt('h3','Memorial Observance'),txt('p','Light a memorial candle on the evening of '+englishDate(dates.evening)+'.'))}layout.append(left,right);article.append(heading,layout);root.append(article)}}
function profile(){const params=new URLSearchParams(location.search),r=records.find(x=>x.id===params.get('id')),area=$('profile-content');if(!area)return;if(!r){area.replaceChildren(txt('p','No approved memorial record found.'));return}document.title=r.englishName+' — CTI Meldathos';if(params.get('month'))$('back').href='meldados.html?month='+encodeURIComponent(params.get('month'));const brass=plaque(r,'cti-plaque-large');const info=txt('section','');info.append(txt('h2',r.englishName),txt('p','Hebrew memorial date: '+(r.hebrewDay&&r.hebrewMonth?r.hebrewDay+' '+r.hebrewMonth:'Not recorded')),txt('p','Date of death: '+(r.dateOfDeath||'Not provided')));if(r.photo){const im=document.createElement('img');im.src=r.photo;im.className='memorial-portrait';im.alt='Portrait of '+r.englishName;info.append(im)}for(const paragraph of (r.biography||'').split(/\n\s*\n/).filter(Boolean))info.append(txt('p',paragraph));if(r.linkUrl&&r.linkLabel){try{const u=new URL(r.linkUrl,location.href);if(['http:','https:'].includes(u.protocol)){const link=document.createElement('a');link.href=u.href;link.textContent=r.linkLabel;link.rel='noopener noreferrer';info.append(link)}}catch{}}area.replaceChildren(brass,info)}
Promise.all([fetch('https://cti-admin-api.congregation-tifereth-israel.workers.dev/public/meldathos',{cache:'no-store'}).then(r=>{if(!r.ok)throw Error('Unable to load memorial records');return r.json()}),fetch('content/services.json',{cache:'no-store'}).then(r=>r.ok?r.json():{services:[]}).catch(()=>({services:[]}))]).then(([data,schedule])=>{services=CTIServiceCalendar.build(schedule,{from:(()=>{const d=new Date();d.setUTCDate(d.getUTCDate()-45);return d.toISOString().slice(0,10)})(),until:(()=>{const d=new Date();d.setUTCDate(d.getUTCDate()+430);return d.toISOString().slice(0,10)})()}).filter(s=>s.description==='Monthly Shabbat Service');records=(data.people||[]).filter(approved);if($('plaque-grid')){const query=new URLSearchParams(location.search).get('month');selected=Math.max(0,months.indexOf(query||parts(new Date()).month));$('previous').onclick=()=>{selected=(selected+11)%12;render()};$('next').onclick=()=>{selected=(selected+1)%12;render()};render();const chosen=new URLSearchParams(location.search).get('id');if(chosen){const record=records.find(x=>String(x.id)===chosen);if(record)selectRecord(record)}setupSearch()}else if($('memorial-search-input')){setupSearch()}else if($('today-list')){renderTodayProfiles()}else profile()}).catch(e=>{const n=$('month-list')||$('profile-content');if(n)n.textContent=e.message});
})();