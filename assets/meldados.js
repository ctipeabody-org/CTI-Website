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
function publicRemembrance(r){const section=txt('section','','memorial-remembered');const entries=Array.isArray(r.publicRememberedBy)?r.publicRememberedBy:[];const list=txt('ul','');for(const entry of entries){if(typeof entry==='string'&&entry.trim()){list.append(txt('li',entry));continue}if(!entry||typeof entry.name!=='string'||!entry.name.trim())continue;const label=String(entry.relationshipLabel||entry.canonicalLabel||'').trim();list.append(txt('li',entry.name+(label?' — '+label:'')))}if(!list.childElementCount)return null;section.append(txt('h4','Remembered By'),list);return section;}
function memorialPresentation(r,standalone=false){
 const layout=txt('div','', 'detail-layout');
 const top=txt('div','', 'detail-top-row'),brass=plaque(r,'cti-plaque-large');
 const identity=txt('div','','memorial-identity'),visual=txt('div','','memorial-visual');visual.append(brass);identity.append(visual);top.append(identity);
 const portrait=txt('div','','detail-portrait');CTIBiographyPortrait(portrait,r.photo,r.englishName);top.append(portrait);
 const bio=txt('div','', 'detail-biography');
 if(r.biographyTitle&&r.biographyTitle!==r.englishName)bio.append(txt('h4',r.biographyTitle));
 
 
 

 for(const paragraph of String(r.biography||'').split(/\n\s*\n/).filter(Boolean))bio.append(txt('p',paragraph));
 if(r.linkUrl){try{const u=new URL(r.linkUrl);if(['http:','https:'].includes(u.protocol)){const a=document.createElement('a');a.href=u.href;a.textContent=r.linkLabel||'Read Obituary';a.rel='noopener noreferrer';const line=txt('p','','person-public-link');line.append(a);bio.append(line)}}catch{}}
 const right=txt('div','', 'detail-service-box'),dates=observance(r);
 right.append(txt('h3','Upcoming Meldatho'));
 if(dates){right.append(txt('p',englishDate(dates.anniversary),'observance-date'),txt('h4','Memorial Candle'),txt('p','Please light a memorial candle on the evening of '+englishDate(dates.evening)+'.'),txt('h4','Congregational Kaddish'));
 if(dates.service){const d=new Date(dates.service.date+'T12:00:00');right.append(txt('p','The congregation will remember your loved one and recite Kaddish at our scheduled service on '+englishDate(d)+'.'))}
 else right.append(txt('p','Please contact Congregation Tifereth Israel for information about the memorial Kaddish service.'))}
 else right.append(txt('p','Please contact the congregation for the upcoming memorial anniversary date.'));
 const actions=txt('div','', 'memorial-action-row');const edit=document.createElement('a');edit.href='update-meldatho.html?id='+encodeURIComponent(r.id);edit.textContent='Update the Meldatho';edit.className='memorial-update-button';edit.setAttribute('aria-label','Update information for '+r.englishName+' (subject to administrator approval)');actions.append(edit);const tribute=document.createElement('a');tribute.href='meldatho.html?id='+encodeURIComponent(r.id)+'&print=1';tribute.textContent='Print / Save Memorial PDF';tribute.className='memorial-update-button';if(standalone){tribute.href='#';tribute.onclick=e=>{e.preventDefault();printMemorial()}}actions.append(tribute);right.append(actions);top.append(right);const remembered=publicRemembrance(r);if(remembered)identity.append(remembered);layout.append(top,bio);if(window.CTIHistoricalItems)CTIHistoricalItems(layout,r.id);return layout;
}
function selectRecord(r){
 active=r.id;const params=new URLSearchParams(location.search);params.set('id',String(r.id));history.replaceState(null,'','?'+params.toString());
 document.querySelectorAll('.plaque-slot button').forEach(b=>{const chosen=b.dataset.recordId===String(r.id);b.classList.toggle('is-selected',chosen);b.setAttribute('aria-pressed',String(chosen))});
 const area=$('memorial-detail');if(!area)return;area.hidden=false;area.replaceChildren();
 area.append(txt('h2','In Loving Memory'),memorialPresentation(r));requestAnimationFrame(()=>requestAnimationFrame(()=>{const goldLineTop=area.getBoundingClientRect().top+window.scrollY;const header=document.querySelector('header');const headerBottom=header?Math.max(0,header.getBoundingClientRect().bottom):0;const visibleOffset=Math.max(64,Math.min(220,headerBottom+56));window.scrollTo({top:Math.max(0,goldLineTop-visibleOffset),behavior:'smooth'});}));
}
function render(){if(!$('plaque-grid'))return;const m=months[selected];$('month-label').textContent=m;{const params=new URLSearchParams(location.search);params.set('month',m);params.delete('id');history.replaceState(null,'','?'+params.toString())}const list=monthRecords();const grid=$('plaque-grid');grid.replaceChildren();const litDates=meldadoWeekDates();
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
if($('memorial-detail'))$('memorial-detail').hidden=true;active=null}
function setupSearch(){const input=$('memorial-search-input'),results=$('memorial-search-results'),count=$('memorial-search-count');if(!input||!results)return;input.addEventListener('input',()=>{const query=input.value.trim().toLocaleLowerCase();results.replaceChildren();count.textContent='';if(!query)return;const matches=records.filter(r=>[r.englishName,r.hebrewName].some(v=>String(v||'').toLocaleLowerCase().includes(query))).sort((a,b)=>a.englishName.localeCompare(b.englishName));count.textContent=matches.length+' matching Meldatho'+(matches.length===1?'':'s');const ul=document.createElement('ul');for(const r of matches){const li=document.createElement('li'),link=document.createElement('a');link.href='meldados.html?month='+encodeURIComponent(normalize(r.hebrewMonth))+'&id='+encodeURIComponent(r.id);link.textContent=r.englishName+' — '+(r.hebrewDay&&r.hebrewMonth?r.hebrewDay+' '+r.hebrewMonth:'Not recorded');li.append(link);ul.append(li)}results.append(ul)})}
function renderCurrentMemorials(){const today=parts(new Date());$('today-note').textContent=today.day+' '+today.month+' '+today.year;const monthly=records.filter(r=>normalize(r.hebrewMonth)===today.month).sort((a,b)=>Number(a.hebrewDay)-Number(b.hebrewDay)||a.englishName.localeCompare(b.englishName));function links(root,list,empty){const ul=document.createElement('ul');for(const r of list){const li=document.createElement('li'),a=document.createElement('a');a.href='meldados.html?month='+encodeURIComponent(normalize(r.hebrewMonth))+'&id='+encodeURIComponent(r.id);a.textContent=r.hebrewDay+' '+today.month+' — '+r.englishName;li.append(a);ul.append(li)}root.replaceChildren(list.length?ul:txt('p',empty))}$('list-heading').textContent='Meldathos for '+today.month;const daily=monthly.filter(r=>Number(r.hebrewDay)===today.day);$('today-list').closest('.today-memorials').hidden=!daily.length;links($('today-list'),daily,'');links($('month-list'),monthly,'No memorials listed for this month.')}
function memorialPrint(r){
 const page=txt('article','','memorial-print-sheet'),head=txt('div','','memorial-print-letterhead'),logo=document.createElement('img');logo.src='assets/site/branding/CTI-WEB-001-logo-primary.png';logo.alt='Congregation Tifereth Israel';head.append(logo,txt('div','Congregation Tifereth Israel · Peabody, Massachusetts'));page.append(head,txt('h1','In Loving Memory'),txt('h2',r.englishName));
 if(r.hebrewName)page.append(txt('p',r.hebrewName,'memorial-print-hebrew'));
 const visual=txt('div','','memorial-print-visual');visual.append(plaque(r,'cti-plaque-large'));if(r.photo){const image=document.createElement('img');image.src=r.photo;image.alt='Portrait of '+r.englishName;visual.append(image)}page.append(visual);const remembered=publicRemembrance(r);if(remembered)page.append(remembered);
 if(r.hebrewDay&&r.hebrewMonth)page.append(txt('p','Hebrew memorial date: '+r.hebrewDay+' '+r.hebrewMonth));
 if(r.dateOfDeath)page.append(txt('p','Date of death: '+r.dateOfDeath));
 for(const paragraph of String(r.biography||'').split(/\n\s*\n/).filter(Boolean))page.append(txt('p',paragraph));
 const dates=observance(r);if(dates){const box=txt('section','','memorial-print-observance');box.append(txt('h3','Memorial Observance'),txt('p',englishDate(dates.anniversary)),txt('p','Light a memorial candle on the evening of '+englishDate(dates.evening)+'.'));if(dates.service)box.append(txt('p','Congregational Kaddish: '+englishDate(new Date(dates.service.date+'T12:00:00'))));else box.append(txt('p','Please contact the congregation for the memorial Kaddish service.'));page.append(box)}
 page.append(txt('p','May their memory be a blessing.','memorial-print-blessing'),txt('p','8 Pierpont Street · Peabody, MA 01960 · 978-531-8135','memorial-print-contact'));return page;
}
async function printMemorial(){const sheet=document.querySelector('.memorial-print-sheet');if(!sheet)return;await Promise.all([...sheet.querySelectorAll('img')].map(img=>img.decode().catch(()=>{})));if(document.fonts)await document.fonts.ready;window.print()}
function profile(){const params=new URLSearchParams(location.search),r=records.find(x=>String(x.id)===params.get('id')),area=$('profile-content');if(!area)return;if(!r){area.replaceChildren(txt('p','No approved memorial record found.'));return}document.title=r.englishName+' — CTI Meldathos';const memorialMonth=normalize(r.hebrewMonth);if($('back'))$('back').href='meldados.html?month='+encodeURIComponent(months.includes(memorialMonth)?memorialMonth:parts(new Date()).month);area.replaceChildren(memorialPresentation(r,true),memorialPrint(r));if(params.get('print')==='1'){const print=()=>printMemorial();if(document.readyState==='complete')print();else window.addEventListener('load',print,{once:true})}}
Promise.all([fetch('https://cti-admin-api.congregation-tifereth-israel.workers.dev/public/meldathos',{cache:'no-store'}).then(r=>{if(!r.ok)throw Error('Unable to load memorial records');return r.json()}),fetch('content/services.json',{cache:'no-store'}).then(r=>r.ok?r.json():{services:[]}).catch(()=>({services:[]}))]).then(([data,schedule])=>{services=CTIServiceCalendar.build(schedule,{from:(()=>{const d=new Date();d.setUTCDate(d.getUTCDate()-45);return d.toISOString().slice(0,10)})(),until:(()=>{const d=new Date();d.setUTCDate(d.getUTCDate()+430);return d.toISOString().slice(0,10)})()}).filter(s=>s.description==='Monthly Shabbat Service');records=(data.people||[]).filter(approved);if($('plaque-grid')){const params=new URLSearchParams(location.search),target=records.find(x=>String(x.id)===params.get('id'));const query=target?normalize(target.hebrewMonth):params.get('month');selected=Math.max(0,months.indexOf(query||parts(new Date()).month));$('previous').onclick=()=>{selected=(selected+11)%12;render()};$('next').onclick=()=>{selected=(selected+1)%12;render()};render();if(target)selectRecord(target);setupSearch()}else if($('memorial-search-input')){setupSearch()}else if($('today-list')){renderCurrentMemorials()}else profile()}).catch(e=>{const n=$('today-list')||$('profile-content')||$('plaque-grid');if(n)n.textContent=e.message});
})();