// CTI administration API — Cloudflare Worker (module syntax).
// Secrets: ADMIN_PASSWORD, MELDADOS_PASSWORD, SESSION_SECRET, GITHUB_TOKEN.
// Passwords and GitHub token are NEVER exposed to the browser.
// SITE_ORIGIN must explicitly identify the approved website.
// Configure GITHUB_REPOSITORY as a Worker environment variable.
const siteOrigin=env=>(env.SITE_ORIGIN||'').replace(/\/$/,'');
const enc=new TextEncoder();
const sendResend=(env,options)=>{if(env.EMAIL_ENABLED!=='true')throw Error('Email delivery is disabled');return fetch('https://api.resend.com/emails',options)};

// Calendar attachment generation uses the same rules as the browser export.
const eventCalendar=(()=>{
const zone='America/New_York',crlf='\r\n',encoder=new TextEncoder();
const esc=s=>String(s??'').replace(/\\/g,'\\\\').replace(/\r\n|\r|\n/g,'\\n').replace(/;/g,'\\;').replace(/,/g,'\\,');
const stamp=d=>d.toISOString().replace(/[-:]/g,'').replace(/\.\d{3}/,'');
function date(s){if(!/^\d{4}-\d{2}-\d{2}$/.test(s)||!Number.isFinite(Date.parse(s))||new Date(s).toISOString().slice(0,10)!==s)throw Error('Invalid event date');return s}
function next(s){return new Date(Date.parse(date(s))+86400000).toISOString().slice(0,10)}
function time(s){const m=String(s).trim().match(/^(\d{1,2})(?::(\d{2}))?\s*(AM|PM)$/i);if(!m||+m[1]<1||+m[1]>12||+(m[2]||0)>59)throw Error('Use an exact event time, e.g. 12:30 PM, for calendar export.');return [Number(m[1])%12+(m[3].toUpperCase()==='PM'?12:0),Number(m[2]||0)]}
function utc(d,t){const [h,m]=time(t),target=Date.parse(date(d)+'T00:00:00Z')+(h*60+m)*60000;const f=new Intl.DateTimeFormat('en-GB',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});const matches=[];for(const offset of [4,5]){const candidate=new Date(target+offset*3600000),p=Object.fromEntries(f.formatToParts(candidate).map(x=>[x.type,x.value]));if(p.year+'-'+p.month+'-'+p.day===d&&+p.hour===h&&+p.minute===m)matches.push(candidate)}if(matches.length!==1)throw Error('Event time is ambiguous or nonexistent during the daylight-saving transition.');return matches[0]}
function fold(s){let out='',n=0;for(const ch of s){const size=encoder.encode(ch).length;if(n+size>75){out+=crlf+' ';n=1}out+=ch;n+=size}return out}
function calendar(e,now=new Date()){if(!e.id)throw Error('Publish the event before exporting its calendar attachment.');const d=date(e.date),end=date(e.endDate||d);if(end<d)throw Error('End date precedes start date.');const lines=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//CTI//Event Calendar//EN','CALSCALE:GREGORIAN','METHOD:PUBLISH','BEGIN:VEVENT','UID:'+esc(e.id)+'@ctipeabody.org','DTSTAMP:'+stamp(now),'SUMMARY:'+esc(e.title)];if(e.time){const start=utc(d,e.time),finish=e.endTime?utc(end,e.endTime):utc(next(end),'12:00 AM');if(finish<=start)throw Error('End time must follow start time.');lines.push('DTSTART:'+stamp(start),'DTEND:'+stamp(finish))}else{if(e.endTime)throw Error('Enter a start time when an end time is specified.');lines.push('DTSTART;VALUE=DATE:'+d.replace(/-/g,''),'DTEND;VALUE=DATE:'+next(end).replace(/-/g,''))}lines.push('LOCATION:'+esc(e.location),'DESCRIPTION:'+esc(e.description),'END:VEVENT','END:VCALENDAR');return lines.map(fold).join(crlf)+crlf}

return calendar;
})();
const months=new Set(['Tishrei','Cheshvan','Kislev','Tevet','Shevat','Adar','Adar I','Adar II','Nisan','Iyar','Sivan','Tammuz','Av','Elul']);
const communityFields=new Set(['englishName','hebrewName','dateOfBirth','dateOfDeath','hebrewDay','hebrewMonth','hebrewYearOfDeath','rememberedBy','biographyTitle','biography']);
const adminFiles=new Set(['content/services.json','content/meldados.json']);
const githubBase64=bytes=>{let binary='';const chunkSize=8192;for(let i=0;i<bytes.length;i+=chunkSize)binary+=String.fromCharCode(...bytes.subarray(i,i+chunkSize));return btoa(binary)};
const b64=bytes=>githubBase64(bytes).replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_');
const un64=s=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')+'='.repeat((4-s.length%4)%4)),c=>c.charCodeAt(0));
const eq=(a,b)=>a.length===b.length&&a.every((v,i)=>v===b[i]);
const json=(obj,status=200,headers={})=>new Response(JSON.stringify(obj),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store',...headers}});
const hmac=async(secret,msg)=>{const key=await crypto.subtle.importKey('raw',enc.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);return new Uint8Array(await crypto.subtle.sign('HMAC',key,enc.encode(msg)))};
async function passwordCheck(input,secret){if(!secret)return false;const digest=await hmac(secret,'CTI password check');const candidate=await hmac(input,'CTI password check');return eq(digest,candidate)}
async function issue(role,secret){const payload=b64(enc.encode(JSON.stringify({role,exp:Date.now()+8*3600e3,nonce:crypto.randomUUID()})));return payload+'.'+b64(await hmac(secret,payload))}
const ADMIN_SESSION_KEY='auth:active-admin-session';
const permitted=(role,area)=>({torah:['rabbi'],email:['rabbi','secretary'],schedule:['rabbi','secretary'],history:['rabbi','secretary','board'],meldados:['rabbi','secretary','board','congregant']})[area]?.includes(role)||false;
const routeArea=path=>path==='/newsletter/upload'?'history':path.startsWith('/torah/')?'torah':path.startsWith('/newsletter/')||path==='/announcements/email'||path.startsWith('/congregational-email')||path==='/mailing-list'||path.startsWith('/unsubscribe/')||path.startsWith('/meldathos/reminder-')||path==='/meldathos/subscribers'?'email':path.startsWith('/events/')?'schedule':path.startsWith('/leadership/')||path.startsWith('/collections/')||path.startsWith('/master/')?'history':path.startsWith('/meldados/')?'meldados':null;
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function verify(req,env){
 const token=(req.headers.get('authorization')||'').replace(/^Bearer\s+/i,'');
 const [p,s]=token.split('.');
 if(!p||!s||!env.SESSION_SECRET)return null;
 let data;
 try{
  if(!eq(un64(s),await hmac(env.SESSION_SECRET,p)))return null;
  data=JSON.parse(new TextDecoder().decode(un64(p)));
  if(!(data.exp>Date.now()&&['rabbi','secretary','board','congregant'].includes(data.role)))return null;
 }catch{return null}
 return data.role;
}
async function gh(env,path,method='GET',body){
const REPO=env.GITHUB_REPOSITORY;
if(!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(REPO||''))throw Error('GitHub repository is not configured');if(!env.GITHUB_TOKEN)throw Error('GitHub publishing credential is not configured');const res=await fetch('https://api.github.com/repos/'+REPO+'/contents/'+path,{method,headers:{authorization:'Bearer '+env.GITHUB_TOKEN,accept:'application/vnd.github+json','x-github-api-version':'2022-11-28','user-agent':'CTI-Admin-Worker','content-type':'application/json'},body:body?JSON.stringify(body):undefined});const data=await res.json();if(!res.ok){const error=new Error(res.status===409?'Content changed while editing. Reload and try again.':'GitHub error: '+(data.message||res.status));error.status=res.status;throw error}return data}
async function save(env,path,content,sha,message){return gh(env,path,'PUT',{message,content:githubBase64(enc.encode(content)),sha,branch:'main'})}
function checkChanges(changes){if(!changes||Array.isArray(changes)||typeof changes!=='object')throw Error('Invalid changes');const keys=Object.keys(changes);if(!keys.length||keys.some(k=>!communityFields.has(k)))throw Error('Unauthorized memorial field');for(const [k,v] of Object.entries(changes)){if(['hebrewDay','hebrewYearOfDeath'].includes(k)){if(v!==null&&(!Number.isInteger(v)||v<(k==='hebrewDay'?1:1)||v>(k==='hebrewDay'?30:9999)))throw Error('Invalid Hebrew date')}else if(typeof v!=='string'||v.length> (k==='biography'?12000:500))throw Error('Invalid field value');if(k==='hebrewMonth'&&!months.has(v))throw Error('Invalid Hebrew month');if(k==='englishName'&&!v.trim())throw Error('Name required');if(['dateOfBirth','dateOfDeath'].includes(k)&&v&&!/^\d{4}-\d{2}-\d{2}$/.test(v))throw Error('Date must be YYYY-MM-DD')}}

const reminderMonthNames={'Tishri':'Tishrei','Tishrei':'Tishrei','Heshvan':'Cheshvan','Cheshvan':'Cheshvan','Kislev':'Kislev','Tevet':'Tevet','Teveth':'Tevet','Shevat':'Shevat','Shvat':'Shevat','Adar':'Adar','Adar I':'Adar I','Adar II':'Adar II','Nisan':'Nisan','Nissan':'Nisan','Iyar':'Iyar','Sivan':'Sivan','Tamuz':'Tammuz','Tammuz':'Tammuz','Av':'Av','Elul':'Elul'};
const reminderFormatter=new Intl.DateTimeFormat('en-u-ca-hebrew',{timeZone:'America/New_York',day:'numeric',month:'long',year:'numeric'});
function hebrewDateFor(date){
 const parts=Object.fromEntries(reminderFormatter.formatToParts(date).filter(p=>p.type!=='literal').map(p=>[p.type,p.value]));
 return {day:Number(parts.day),month:reminderMonthNames[parts.month]||parts.month,year:Number(parts.year)};
}
function reminderMatch(person,anniversary){
 if(!person||!Number.isInteger(person.hebrewDay)||person.hebrewDay!==anniversary.day)return false;
 const month=person.hebrewMonth;
 // For an ordinary Adar memorial, observe in Adar II during a leap year.
 if(month==='Adar')return anniversary.month==='Adar'||anniversary.month==='Adar II';
 // Do not silently reinterpret explicitly recorded Adar I or Adar II dates.
 return month===anniversary.month;
}
async function sendMeldathoReminders(env,now=new Date()){
 const kv=env.CTI_MELDATHO_SUBSCRIPTIONS;
 if(!kv||!env.RESEND_API_KEY||!env.CTI_MELDATHO_EMAIL_FROM||!env.GITHUB_REPOSITORY||!env.GITHUB_TOKEN)throw Error('Meldatho reminders are not fully configured');
 const target=new Date(now.getTime()+8*86400000),hebrew=hebrewDateFor(target);
 const dateKey=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).format(target);
 const repo=env.GITHUB_REPOSITORY;
 const fileResponse=await fetch('https://api.github.com/repos/'+repo+'/contents/content/meldados.json',{headers:{authorization:'Bearer '+env.GITHUB_TOKEN,accept:'application/vnd.github+json','user-agent':'CTI-Reminder-Worker'}});
 if(!fileResponse.ok)throw Error('Unable to read memorial database: '+fileResponse.status);
 const file=await fileResponse.json();
 const binary=atob(file.content.replace(/\s/g,''));
 const bytes=Uint8Array.from(binary,c=>c.charCodeAt(0));
 const people=JSON.parse(new TextDecoder().decode(bytes)).people||[];
 const matches=new Map(people.filter(p=>p.approved===true&&p.reviewStatus==='approved'&&reminderMatch(p,hebrew)).map(p=>[p.id,p]));
 if(!matches.size)return {dateKey,matched:0,sent:0};
 let cursor, sent=0;
 do{
  const page=await kv.list({prefix:'subscriber:',limit:1000,...(cursor?{cursor}:{})});
  for(const entry of page.keys){
   const subscriber=await kv.get(entry.name,'json');
   if(!subscriber?.confirmedAt||!subscriber.email||!Array.isArray(subscriber.ids))continue;
   const selected=[...new Set(subscriber.ids)].filter(id=>matches.has(id));
   if(!selected.length)continue;
   const receipt='reminder-sent:'+dateKey+':'+entry.name;
   if(await kv.get(receipt))continue;
   const names=selected.map(id=>matches.get(id).englishName).filter(Boolean);
   if(!names.length)continue;
   const subject='CTI Meldatho reminder — '+names.join(', ').slice(0,140);
   const manage=subscriber.manageToken?'\n\nManage or unsubscribe: '+siteOrigin(env)+'/subscribe-meldados.html?manage='+encodeURIComponent(subscriber.manageToken):'';
   const message='Shalom '+subscriber.name+',\n\nThis is your candle-lighting reminder for the Hebrew memorial anniversary on '+hebrew.day+' '+hebrew.month+' '+hebrew.year+':\n\n'+names.map(n=>'• '+n).join('\n')+'\n\nLight a memorial candle at sundown on the evening before this Hebrew anniversary.\n\nMay their memory be for a blessing.\n\nCongregation Tifereth Israel, Peabody'+manage;
   const result=await sendResend(env,{method:'POST',headers:{authorization:'Bearer '+env.RESEND_API_KEY,'content-type':'application/json'},body:JSON.stringify({from:env.CTI_MELDATHO_EMAIL_FROM,to:[subscriber.email],subject,text:message,idempotency_key:'meldatho-'+dateKey+'-'+entry.name.slice(-32)})});
   if(!result.ok){console.error('Meldatho reminder send failed',result.status,await result.text());continue}
   await kv.put(receipt,JSON.stringify({sentAt:new Date().toISOString(),memorialIds:selected}),{expirationTtl:400*86400});
   sent++;
  }
  cursor=page.list_complete?null:page.cursor;
 }while(cursor);
 return {dateKey,matched:matches.size,sent};
}


/* Reader scheduler: private KV-backed queue; never store unpublished Markdown on public GitHub. */
const torahQueue=env=>{if(!env.CTI_TORAH_QUEUE)throw Object.assign(Error('Private CTI_TORAH_QUEUE KV binding is not configured'),{status:503});return env.CTI_TORAH_QUEUE};
const torahRecordKey=r=>r.holidayCode?'holiday-'+String(r.holidayCode).toLowerCase()+'-'+r.year+'-'+String(r.name).toLowerCase().replace(/[^a-z0-9]+/g,'-'):'torah-'+r.book+'-'+String(r.portion).padStart(2,'0')+'-'+r.year;
const torahDecode=f=>JSON.parse(new TextDecoder().decode(un64(f.content.replace(/\s/g,''))));
const torahNYParts=d=>Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(d).filter(p=>p.type!=='literal').map(p=>[p.type,p.value]));
const torahNYInstant=(date,time)=>{const target=date+'T'+time;let t=Date.parse(target+':00Z');for(let i=0;i<4;i++){const p=torahNYParts(new Date(t)),actual=p.year+'-'+p.month+'-'+p.day+'T'+p.hour+':'+p.minute;t+=Math.round((Date.parse(target+':00Z')-Date.parse(actual+':00Z'))/60000)*60000}const p=torahNYParts(new Date(t));if(p.year+'-'+p.month+'-'+p.day+'T'+p.hour+':'+p.minute!==target)throw Error('Invalid Eastern publication time');return new Date(t).toISOString()};
const torahServiceFriday=async(env,date)=>{const file=await gh(env,'content/services.json');const doc=torahDecode(file);const services=doc.services||[],overrides=doc.overrides||[];const cancelled=new Set(overrides.filter(x=>x.cancelled).map(x=>x.id));const friday=services.filter(x=>x.date===date&&!cancelled.has(x.id)&&!x.cancelled&&x.status!=='cancelled'&&/shabbat|friday|kabbalat|erev/i.test(x.description||''));const amended=overrides.filter(x=>x.date===date&&!x.cancelled&&/shabbat|friday|kabbalat|erev/i.test(x.description||''));if(friday.length||amended.length)return true;
// Monthly generated services: first Saturday on or after 1 Hebrew month, observed Friday evening.
const hp=new Intl.DateTimeFormat('en-u-ca-hebrew',{timeZone:'UTC',day:'numeric',month:'long',year:'numeric'});
const start=new Date(date+'T12:00:00Z');for(let n=-40;n<=0;n++){const d=new Date(start.getTime()+n*86400000);const h=hp.formatToParts(d);if(Number(h.find(p=>p.type==='day')?.value)!==1)continue;const sat=new Date(d.getTime()+((6-d.getUTCDay()+7)%7)*86400000),fri=new Date(sat.getTime()-86400000);if(fri.toISOString().slice(0,10)!==date)continue;const id='monthly:'+h.find(p=>p.type==='year')?.value+'-'+h.find(p=>p.type==='month')?.value;if(cancelled.has(id))return false;const override=overrides.find(x=>x.id===id);if(override)return !override.cancelled&&override.date===date;const manual=services.some(x=>{if(x.description!=='Monthly Shabbat Service')return false;const saturday=new Date(Date.parse(x.date+'T12:00:00Z')+86400000);const parts=hp.formatToParts(saturday);return 'monthly:'+parts.find(p=>p.type==='year')?.value+'-'+parts.find(p=>p.type==='month')?.value===id});if(!manual)return true}
return false};
const torahScheduleTime=async(env,date,override)=>{if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||new Date(date+'T12:00:00Z').getUTCDay()!==5)throw Error('Publication date must be a Friday');const service=await torahServiceFriday(env,date);const defaultTime=service?'21:30':'15:00';if(override&& !/^([01]\d|2[0-3]):[0-5]\d$/.test(override))throw Error('Invalid publication time');return {date,time:override||defaultTime,service,releaseAt:torahNYInstant(date,override||defaultTime)}};
async function torahRelease(env,item){const kv=torahQueue(env);const current=await kv.get('reader:'+item.recordId,'json');if(!current||current.status!=='pending'||current.revision!==item.revision||Date.parse(current.releaseAt)>Date.now())return;
try{const idx=await gh(env,'content/dvar-torah/index.json'),catalog=torahDecode(idx);let entry=catalog.items.find(x=>torahRecordKey(x)===item.recordId);if(!entry){if(!current.proposed||torahRecordKey(current.proposed)!==item.recordId)throw Error('Reader catalog entry missing');entry={...current.proposed};catalog.items.push(entry)}else if(current.proposed&&entry.name!==current.proposed.name)throw Error('New record conflicts with existing catalog entry');const path=current.sourcePath;let source=null;try{source=await gh(env,path)}catch(e){if(e.status!==404)throw e}
if(source&&current.sourceSha&&source.sha!==current.sourceSha&&new TextDecoder().decode(un64(source.content.replace(/\s/g,'')))!==current.content)throw Error('Source changed since approval');
if(!source||new TextDecoder().decode(un64(source.content.replace(/\s/g,'')))!==current.content)await save(env,path,current.content,source?.sha,'Release scheduled CTI Reader: '+item.recordId);
if(entry.status!=='published'||entry.published===false){
if(!entry.date){entry.date=current.date||new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(current.releaseAt));const display=new Date(entry.date+'T12:00:00Z').toLocaleDateString('en-US',{timeZone:'UTC',month:'long',day:'numeric',year:'numeric'});entry.eyebrow=(entry.category==='holiday'?'High Holiday Sermon':'D’var Torah · '+entry.name)+' · '+display;}
let match=null;try{const podcast=torahDecode(await gh(env,'content/podcast-episodes.json'));const norm=v=>String(v||'').toLowerCase().replace(/[^a-z0-9]+/g,'');const name=norm(entry.name),year=Number(entry.year);const candidates=(podcast.episodes||[]).filter(ep=>{const description=String(ep.description||'').replace(/<[^>]*>/g,' ');const body=norm(ep.title+' '+description);if(!name||!(body.includes('parashat'+name)||body.includes('parashah'+name)||norm(ep.title)===norm(entry.title)))return false;const published=ep.published||ep.pubDate||ep.date;if(!published)return false;return new Date(published).getFullYear()===year&&/^https:\/\//.test(ep.url||'')});if(candidates.length===1)match=candidates[0].appleUrl||candidates[0].url}catch(e){console.warn('Reader podcast lookup skipped',e.message)}
if(match&&!entry.podcast)entry.podcast=match;entry.status='published';delete entry.published;await save(env,'content/dvar-torah/index.json',JSON.stringify(catalog,null,2)+'\n',idx.sha,'Publish scheduled CTI Reader index: '+item.recordId)}
await kv.put('reader:'+item.recordId,JSON.stringify({...current,status:'published',publishedAt:new Date().toISOString(),content:undefined}));
}catch(e){await kv.put('reader:'+item.recordId,JSON.stringify({...current,status:'failed',error:e.message,failedAt:new Date().toISOString()}));throw e}}
async function torahRunQueue(env){if(!env.CTI_TORAH_QUEUE)return;let cursor;do{const page=await env.CTI_TORAH_QUEUE.list({prefix:'reader:',cursor});for(const key of page.keys){const item=await env.CTI_TORAH_QUEUE.get(key.name,'json');if(item?.status==='pending'&&Date.parse(item.releaseAt)<=Date.now())try{await torahRelease(env,item)}catch(e){console.error('Reader release failed',item.recordId,e.message)}}cursor=page.list_complete?undefined:page.cursor}while(cursor)}


/* Private database management v1: fixed registry, pinned schema, parameterized initial import. */
async function communicationRecipients(db,env,category){
  const rows=(await db.prepare("SELECT p.person_id,p.display_name,p.membership_status,p.life_status,f.preference,c.value AS email FROM persons p LEFT JOIN comm_preferences f ON f.person_id=p.person_id AND f.category=? LEFT JOIN contact_methods c ON c.person_id=p.person_id AND lower(c.method_type)='email' ORDER BY p.person_id").bind(category).all()).results;
  const raw=JSON.parse(await env.CTI_MAILING_LISTS.get(category==='torah'?'torah':'congregation')||'[]');if(!Array.isArray(raw))throw Error('Invalid legacy list');
  const valid=e=>/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e),norm=e=>String(e||'').trim().toLowerCase();
  const legacy=new Set(raw.filter(e=>typeof e==='string').map(norm).filter(valid)),addresses=new Map(),missing=new Map();
  for(const r of rows){const email=norm(r.email);let reason,eligible=false;
   if(r.life_status==='deceased')reason='Deceased';
   else if(r.preference==='unsubscribed')reason='Unsubscribed';
   else if(r.life_status!=='living')reason='Life status requires review';
   else if(r.preference==='subscribed'){reason='Explicit subscription';eligible=true}
   else if(r.membership_status==='Current'){reason='Current member';eligible=true}
   else reason='No confirmed eligibility';
   const person={personId:r.person_id,name:r.display_name,reason,eligible};
   if(!valid(email)){missing.set(r.person_id,person);continue}
   if(!addresses.has(email))addresses.set(email,[]);addresses.get(email).push(person);
  }
  for(const email of legacy)if(!addresses.has(email))addresses.set(email,[]);
  const verification=await db.prepare("SELECT name FROM sqlite_master WHERE name='email_verification' AND type='table'").first()?new Map((await db.prepare('SELECT email,status FROM email_verification').all()).results.map(x=>[x.email,x.status])):new Map();
  const all=[...addresses.keys()].sort(),result=[];
  for(let i=0;i<all.length;i+=20){result.push(...await Promise.all(all.slice(i,i+20).map(async email=>{const people=addresses.get(email),suppressed=!!await env.CTI_MAILING_LISTS.get('unsubscribed:'+email),conflict=people.some(p=>['Unsubscribed','Deceased'].includes(p.reason)),invalid=verification.get(email)==='invalid',eligible=!invalid&&!suppressed&&!conflict&&people.some(p=>p.eligible);return {email,people,legacy:legacy.has(email),eligible,reason:invalid?'Invalid email':suppressed?'Address suppressed':conflict?'Shared address or person requires review':eligible?'Database eligible':people.length?'Eligibility not confirmed':'Legacy address not matched'}})))}
  const outcomeTable=await db.prepare("SELECT name FROM sqlite_master WHERE name='comm_provider_outcomes' AND type='table'").first();
  if(outcomeTable){
   const flagged=new Set((await db.prepare("SELECT DISTINCT h.recipient FROM comm_delivery_history h JOIN comm_provider_outcomes o ON o.delivery_id=h.delivery_id WHERE o.last_event IN ('bounced','complained')").all()).results.map(x=>norm(x.recipient)));
   for(const entry of result)if(flagged.has(entry.email)){entry.eligible=false;entry.reason='Provider bounce or complaint requires review';}
  }
  const linked=new Set(rows.filter(r=>valid(norm(r.email))).map(r=>r.person_id));
 return {result,missing,linked,legacy};
}
const databaseRegistry={contacts:{binding:'CTI_CONTACTS_DB',schemaHash:'71a5b99f819461d3428546a20be48f5512bc496f950146324396be9d5fc52341',tables:'source_files newsletter_issues newsletter_pages persons households household_members contact_methods relationships anniversaries memorial_links source_facts intake_rows change_log newsletter_blocks newsletter_mentions reconciliation_candidates newsletter_calendar_entries calendar_identity_matches contact_identity_candidates proposed_calendar_matches tiered_calendar_matches newsletter_birthday_evidence person_identity_aliases identity_review_decisions'.split(' ')}};
const dbDigest=async value=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(JSON.stringify(value)))),x=>x.toString(16).padStart(2,'0')).join('');
async function databaseManagement(request,env,respond){
 const role=await verify(request,env);if(!role)return respond({error:'Unauthorized'},401);if(role!=='rabbi')return respond({error:'Forbidden'},403);
 const parts=new URL(request.url).pathname.split('/'),config=databaseRegistry[parts[2]],action=parts[3];
 if(!config||!Object.hasOwn(databaseRegistry,parts[2]))return respond({error:'Unknown database'},404);
 const db=env[config.binding];if(!db)return respond({error:'Database binding unavailable'},503);
 const state=async()=>{const exists=await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='_cti_import'").first();return exists?await db.prepare('SELECT * FROM _cti_import WHERE id=1').first():null};
 const counts=async()=>{const results=await db.batch(config.tables.map(t=>db.prepare('SELECT COUNT(*) AS n FROM "'+t+'"')));return Object.fromEntries(config.tables.map((t,i)=>[t,results[i].results[0].n]))};
 if(action==='status'&&request.method==='GET'){const s=await state();return respond({ok:true,initialized:!!s,complete:!!s?.complete,next:s?.next||0,total:s?.total||0,packageId:s?.package_id||null,counts:s?await counts():null})}
 if(action==='communications-schema'&&['GET','POST'].includes(request.method)){
  if(!(await state())?.complete)return respond({error:'Import not finalized'},409);
  const definitions=[
   "CREATE TABLE IF NOT EXISTS comm_person_status (person_id TEXT PRIMARY KEY REFERENCES persons(person_id), life_status TEXT NOT NULL DEFAULT 'unknown' CHECK(life_status IN ('unknown','living','deceased')), updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)",
   "CREATE TABLE IF NOT EXISTS comm_preferences (person_id TEXT NOT NULL REFERENCES persons(person_id), category TEXT NOT NULL CHECK(category IN ('newsletter','torah','service','event','birthday','anniversary','meldatho')), preference TEXT NOT NULL CHECK(preference IN ('default','subscribed','unsubscribed')), updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(person_id,category))",
   "CREATE TABLE IF NOT EXISTS comm_delivery_history (delivery_id TEXT PRIMARY KEY, category TEXT NOT NULL, recipient TEXT NOT NULL, occurrence_key TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('pending','sent','failed','uncertain')), provider_id TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE(category,recipient,occurrence_key))",
   "CREATE TABLE IF NOT EXISTS comm_email_attachment_chunks (campaign_key TEXT NOT NULL REFERENCES comm_email_campaigns(campaign_key), attachment_index INTEGER NOT NULL, chunk_index INTEGER NOT NULL, content TEXT NOT NULL, PRIMARY KEY(campaign_key,attachment_index,chunk_index))",
   "CREATE TABLE IF NOT EXISTS comm_provider_outcomes (delivery_id TEXT PRIMARY KEY REFERENCES comm_delivery_history(delivery_id), provider_id TEXT NOT NULL, last_event TEXT NOT NULL, checked_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)",
   "CREATE TABLE IF NOT EXISTS comm_email_campaigns (campaign_key TEXT PRIMARY KEY, category TEXT NOT NULL, subject TEXT NOT NULL, review_fingerprint TEXT NOT NULL, payload_json TEXT NOT NULL, recipient_count INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','processing','paused','complete','cancelled')), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)",
   "CREATE TABLE IF NOT EXISTS comm_audit (audit_id INTEGER PRIMARY KEY AUTOINCREMENT, person_id TEXT REFERENCES persons(person_id), action TEXT NOT NULL, before_json TEXT, after_json TEXT, actor TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)"
  ];
  const names=['comm_person_status','comm_preferences','comm_delivery_history','comm_email_campaigns','comm_email_attachment_chunks','comm_provider_outcomes','comm_audit'];
  if(request.method==='POST'){const b=await request.json();if(b.confirm!==true)return respond({error:'Explicit migration confirmation required'},400);await db.batch(definitions.map(sql=>db.prepare(sql)))}
  const tables=(await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'comm_%'").all()).results.map(x=>x.name);
  return respond({ok:true,version:4,installed:names.every(n=>tables.includes(n)),tables:names.map(name=>({name,exists:tables.includes(name)})),deliveryEnabled:false});
 }
 if(action==='mailing-list-schema'&&['GET','POST'].includes(request.method)){
  if(!(await state())?.complete)return respond({error:'Import not finalized'},409);
  const exists=async()=>!!await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='comm_mailing_lists'").first();
  if(request.method==='POST'){
   const b=await request.json();if(b.confirm!==true)return respond({error:'Explicit migration confirmation required'},400);
   if(!await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='comm_preferences'").first())return respond({error:'Install communications schema first'},409);
   const builtins=[['newsletter','Newsletter'],['torah','Dvar Torah'],['service','Service Announcements'],['event','Event Announcements'],['birthday','Birthday'],['anniversary','Anniversary'],['meldatho','Meldatho']];
   await db.batch([db.prepare("CREATE TABLE IF NOT EXISTS comm_mailing_lists (category TEXT PRIMARY KEY, label TEXT NOT NULL COLLATE NOCASE UNIQUE, description TEXT NOT NULL DEFAULT '', default_eligibility TEXT NOT NULL CHECK(default_eligibility IN ('individual','members','all')), active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)), system_required INTEGER NOT NULL DEFAULT 0 CHECK(system_required IN (0,1)))"),...builtins.map(([id,label])=>db.prepare("INSERT INTO comm_mailing_lists(category,label,default_eligibility,system_required) VALUES(?,?,'members',1) ON CONFLICT(category) DO NOTHING").bind(id,label))]);
  }
  const installed=await exists();return respond({ok:true,installed,lists:installed?(await db.prepare('SELECT category,label,description,default_eligibility,active,system_required FROM comm_mailing_lists ORDER BY label').all()).results:[],deliveryEnabled:false});
 }
 if(action==='mailing-preference-schema'&&['GET','POST'].includes(request.method)){
  if(!(await state())?.complete)return respond({error:'Import not finalized'},409);
  if(!await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='comm_mailing_lists'").first())return respond({error:'Install mailing list registry first'},409);
  const installed=async()=>{const row=await db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='comm_preferences'").first();return !!row?.sql?.includes('REFERENCES comm_mailing_lists')};
  if(request.method==='POST'){
   const b=await request.json();if(b.confirm!==true)return respond({error:'Explicit migration confirmation required'},400);
   if(!await installed()){
    const unknown=await db.prepare('SELECT COUNT(*) AS n FROM comm_preferences p LEFT JOIN comm_mailing_lists l ON l.category=p.category WHERE l.category IS NULL').first();
    if(unknown.n)return respond({error:'Unregistered preference categories require review'},409);
    await db.batch([
     db.prepare("CREATE TABLE comm_preferences_next (person_id TEXT NOT NULL REFERENCES persons(person_id), category TEXT NOT NULL REFERENCES comm_mailing_lists(category), preference TEXT NOT NULL CHECK(preference IN ('default','subscribed','unsubscribed')), updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(person_id,category))"),
     db.prepare('INSERT INTO comm_preferences_next(person_id,category,preference,updated_at) SELECT person_id,category,preference,updated_at FROM comm_preferences'),
     db.prepare('DROP TABLE comm_preferences'),
     db.prepare('ALTER TABLE comm_preferences_next RENAME TO comm_preferences')
    ]);
   }
  }
  return respond({ok:true,installed:await installed(),deliveryEnabled:false});
 }
 if(action==='mailing-list-settings'&&['GET','POST'].includes(request.method)){
  if(!(await state())?.complete)return respond({error:'Import not finalized'},409);
  if(!await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='comm_mailing_lists'").first())return respond({error:'Install mailing list schema first'},409);
  const read=async()=>(await db.prepare('SELECT category,label,description,default_eligibility,active,system_required FROM comm_mailing_lists ORDER BY label').all()).results;
  if(request.method==='POST'){
   const b=await request.json(),label=typeof b.label==='string'?b.label.trim():'',description=typeof b.description==='string'?b.description.trim():'';
   if(b.confirm!==true||!label||label.length>100||description.length>500||!['individual','members','all'].includes(b.defaultEligibility))return respond({error:'Invalid mailing list configuration'},400);
   const before=await read();
   if(b.expected!==JSON.stringify(before))return respond({error:'Configuration changed; reload'},409);
   if(b.operation!=='add')return respond({error:'Unsupported operation'},400);
   if(before.some(x=>x.label.toLowerCase()===label.toLowerCase()))return respond({error:'Mailing list name already exists'},409);
   const id='custom-'+crypto.randomUUID();
   await db.batch([db.prepare('INSERT INTO comm_mailing_lists(category,label,description,default_eligibility,active,system_required) VALUES(?,?,?,?,0,0)').bind(id,label,description,b.defaultEligibility),db.prepare('INSERT INTO comm_audit(action,before_json,after_json,actor) VALUES(?,?,?,?)').bind('mailing-list-add',null,JSON.stringify({category:id,label,description,defaultEligibility:b.defaultEligibility,active:0}),role)]);
  }
  const lists=await read();return respond({ok:true,lists,expected:JSON.stringify(lists),deliveryEnabled:false});
 }
 if(action==='provider-address-review'&&request.method==='GET'){
  const installed=await db.prepare("SELECT name FROM sqlite_master WHERE name='comm_provider_outcomes' AND type='table'").first();
  if(!installed)return respond({error:'Install communications schema first'},409);
  const rows=(await db.prepare("SELECT h.recipient AS email,o.last_event AS reason,MAX(o.checked_at) AS checked_at FROM comm_delivery_history h JOIN comm_provider_outcomes o ON o.delivery_id=h.delivery_id WHERE o.last_event IN ('bounced','complained') GROUP BY h.recipient,o.last_event ORDER BY h.recipient LIMIT 500").all()).results;
  const contacts=(await db.prepare("SELECT p.person_id,p.display_name,c.value AS email FROM persons p JOIN contact_methods c ON c.person_id=p.person_id WHERE lower(c.method_type)='email'").all()).results;
  return respond({ok:true,rows:rows.map(r=>({...r,people:contacts.filter(c=>String(c.email).trim().toLowerCase()===r.email).map(c=>({personId:c.person_id,name:c.display_name}))}))});
 }
 if(action==='communications-person'&&['GET','POST'].includes(request.method)){
  if(!(await db.prepare('PRAGMA table_info(persons)').all()).results.some(c=>c.name==='life_status'))return respond({error:'Install core person model first'},409);
  if(!(await state())?.complete)return respond({error:'Import not finalized'},409);
  const installed=await db.prepare("SELECT name FROM sqlite_master WHERE name='comm_audit' AND type='table'").first();if(!installed)return respond({error:'Install communications schema first'},409);
  const b=request.method==='POST'?await request.json():null,id=b?.personId||new URL(request.url).searchParams.get('id');
  if(typeof id!=='string'||!/^P[0-9]+$/.test(id))return respond({error:'Invalid person ID'},400);
  const read=async()=>{const person=await db.prepare('SELECT person_id,display_name,membership_status,life_status,death_date FROM persons WHERE person_id=?').bind(id).first();if(!person)return null;const preferences=(await db.prepare('SELECT category,preference FROM comm_preferences WHERE person_id=?').bind(id).all()).results;return {...person,lifeStatus:person.life_status||'unknown',preferences:Object.fromEntries(preferences.map(p=>[p.category,p.preference]))}};
  const before=await read();if(!before)return respond({error:'Person not found'},404);
  if(b){const categories=['newsletter','torah','service','event','birthday','anniversary','meldatho'];if(!['Current','Former','Future',null].includes(b.membership)||!['unknown','living','deceased'].includes(b.lifeStatus)||!b.preferences||categories.some(k=>!['default','subscribed','unsubscribed'].includes(b.preferences[k])))return respond({error:'Invalid classification or preferences'},400);
   if(b.expected!==JSON.stringify(before))return respond({error:'Record changed; reload before saving'},409);
   await db.batch([db.prepare('UPDATE persons SET membership_status=? WHERE person_id=?').bind(b.membership,id),...categories.map(k=>db.prepare('INSERT INTO comm_preferences(person_id,category,preference) VALUES(?,?,?) ON CONFLICT(person_id,category) DO UPDATE SET preference=excluded.preference,updated_at=CURRENT_TIMESTAMP').bind(id,k,b.preferences[k])),db.prepare('INSERT INTO comm_audit(person_id,action,before_json,after_json,actor) VALUES(?,?,?,?,?)').bind(id,'communications-edit',JSON.stringify(before),JSON.stringify({membership:b.membership,lifeStatus:b.lifeStatus,preferences:b.preferences}),role)]);
  }
  const person=await read();return respond({ok:true,person,expected:JSON.stringify(person)});
 }
 if(action==='communications-recipients'&&request.method==='GET'){
  const db=env.CTI_V2_DB;if(!db)return respond({error:'Database unavailable'},503);
  const category=new URL(request.url).searchParams.get('category');
  const names={newsletter:'Newsletter',torah:'Dvar Torah',service:'Service Notifications',event:'Events'};
  const group=await db.prepare('SELECT group_id FROM person_groups WHERE group_id=? OR name=?').bind(category||'',names[category]||'').first();if(!group)return respond({error:'Unknown Group'},400);
  if(!env.CTI_MAILING_LISTS)return respond({error:'Mailing list storage unavailable'},503);
  if(!await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='comm_preferences'").first())return respond({error:'Install communications schema first'},409);
  const {result,missing,linked,legacy}=await v2GroupRecipients(db,env,group.group_id);
  return respond({ok:true,previewOnly:true,category,rows:result,missingEmail:[...missing.values()].filter(p=>!linked.has(p.personId)),counts:{legacy:legacy.size,eligible:result.filter(r=>r.eligible).length,additions:result.filter(r=>r.eligible&&!r.legacy).length,legacyReview:result.filter(r=>r.legacy&&!r.eligible).length},deliveryEnabled:false});
 }
 if(action==='integrity-diagnostics'&&request.method==='GET'){
  if(!(await state())?.complete)return respond({error:'Import not finalized'},409);
  const integrity=(await db.prepare('PRAGMA quick_check').all()).results;
  const foreignKeys=(await db.prepare('PRAGMA foreign_key_check').all()).results;
  const warnings=[];let objects=[],inventoryComplete=false;
  try{objects=(await db.prepare("SELECT type,name,tbl_name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name").all()).results;inventoryComplete=true}catch{warnings.push('Full schema inventory unavailable');objects=(await db.prepare("SELECT name,sql FROM sqlite_master WHERE type='table' AND name IN ('persons','contact_methods','relationships','anniversaries','person_associations') ORDER BY name").all()).results.map(x=>({...x,type:'table'}))}
  const schema=objects.filter(x=>x.type==='table'),tableCounts={},countFailures=[];
  for(const x of schema){if(!/^[A-Za-z_][A-Za-z_0-9]*$/.test(x.name)){countFailures.push(x.name);continue}try{const row=await db.prepare('SELECT COUNT(*) AS n FROM "'+x.name+'"').first();tableCounts[x.name]=row.n}catch{countFailures.push(x.name)}}
  const registered=new Set([...config.tables,'_cti_import','_cti_import_receipts','comm_person_status','comm_preferences','comm_delivery_history','comm_audit','person_associations','email_verification','person_groups','person_group_memberships']);
  return respond({ok:true,readOnly:true,integrity,foreignKeyViolationCount:foreignKeys.length,schema,objects,tableCounts,countFailures,inventoryComplete,warnings,unregisteredTables:schema.filter(x=>!registered.has(x.name)).map(x=>x.name),missingOriginalTables:inventoryComplete?config.tables.filter(n=>!schema.some(x=>x.name===n)):null,deliveryEnabled:false});
 }
 if(action==='contact-associations'&&['GET','POST'].includes(request.method)){
  if(!(await state())?.complete)return respond({error:'Import not finalized'},409);
  const exists=async()=>!!await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='person_associations'").first();
  const b=request.method==='POST'?await request.json():null;
  if(b?.operation==='install'){
   if(b.confirm!==true)return respond({error:'Explicit confirmation required'},400);
   await db.batch([db.prepare("CREATE TABLE IF NOT EXISTS person_associations(person_id TEXT NOT NULL REFERENCES persons(person_id), association TEXT NOT NULL CHECK(association IN ('torah_study','rabbinical_colleague','friend','clergy','staff')), PRIMARY KEY(person_id,association))")]);
  }
  if(!await exists())return respond({ok:true,installed:false});
  const id=b?.personId||new URL(request.url).searchParams.get('id');
  if(!id)return respond({ok:true,installed:true});
  if(typeof id!=='string'||!/^P[0-9]+$/.test(id)||!await db.prepare('SELECT person_id FROM persons WHERE person_id=?').bind(id).first())return respond({error:'Invalid person'},400);
  const read=async()=>(await db.prepare('SELECT association FROM person_associations WHERE person_id=? ORDER BY association').bind(id).all()).results.map(x=>x.association);
  if(b&&b.operation!=='install'){
   if(!await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='comm_audit'").first())return respond({error:'Install communications schema first'},409);
   if(!['add','remove'].includes(b.operation)||!['torah_study','rabbinical_colleague','friend','clergy','staff'].includes(b.association))return respond({error:'Invalid association operation'},400);
   const before=await read();if(b.expected!==JSON.stringify(before))return respond({error:'Associations changed; reload'},409);
   const stmt=b.operation==='add'?db.prepare('INSERT INTO person_associations(person_id,association) VALUES(?,?)').bind(id,b.association):db.prepare('DELETE FROM person_associations WHERE person_id=? AND association=?').bind(id,b.association);
   if((b.operation==='add')===before.includes(b.association))return respond({error:'Association already in requested state'},409);
   await db.batch([stmt,db.prepare('INSERT INTO comm_audit(person_id,action,before_json,after_json,actor) VALUES(?,?,?,?,?)').bind(id,'association-'+b.operation,JSON.stringify(before),JSON.stringify({association:b.association,operation:b.operation}),role)]);
  }
  const associations=await read();return respond({ok:true,installed:true,associations,expected:JSON.stringify(associations)});
 }
 if(action==='person-directory'&&['GET','POST'].includes(request.method)){
  if(!(await state())?.complete)return respond({error:'Import not finalized'},409);
  const installed=await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='person_directory_preferences'").first();
  if(!installed)return respond({ok:true,installed:false});
  const b=request.method==='POST'?await request.json():null,id=b?.personId||new URL(request.url).searchParams.get('id');
  if(typeof id!=='string'||!/^P[0-9]+$/.test(id))return respond({error:'Invalid person ID'},400);
  if(!await db.prepare('SELECT person_id FROM persons WHERE person_id=?').bind(id).first())return respond({error:'Person not found'},404);
  const read=async()=>await db.prepare('SELECT opted_in,consent_at FROM person_directory_preferences WHERE person_id=?').bind(id).first()||{opted_in:0,consent_at:null};
  const before=await read();
  if(b){
   if(b.optedIn===true)return respond({error:'Directory enrollment is disabled until directory activation is approved'},409);
   if(typeof b.optedIn!=='boolean'||b.expected!==JSON.stringify(before))return respond({error:'Invalid or stale consent record'},409);
   const after={opted_in:b.optedIn?1:0,consent_at:b.optedIn?new Date().toISOString():null};
   if(before.opted_in!==after.opted_in)await db.batch([db.prepare('INSERT INTO person_directory_preferences(person_id,opted_in,consent_at) VALUES(?,?,?) ON CONFLICT(person_id) DO UPDATE SET opted_in=excluded.opted_in,consent_at=excluded.consent_at').bind(id,after.opted_in,after.consent_at),db.prepare('INSERT INTO comm_audit(person_id,action,before_json,after_json,actor) VALUES(?,?,?,?,?)').bind(id,'directory-consent',JSON.stringify(before),JSON.stringify(after),role)]);
  }
  const data=await read();const person=await db.prepare('SELECT life_status FROM persons WHERE person_id=?').bind(id).first();return respond({ok:true,installed:true,...data,directoryEligible:person.life_status!=='deceased',expected:JSON.stringify(data)});
 }
 if(action==='person-directory-schema'&&['GET','POST'].includes(request.method)){
  if(!(await state())?.complete)return respond({error:'Import not finalized'},409);
  if(request.method==='POST'){const b=await request.json();if(b.confirm!==true)return respond({error:'Explicit migration confirmation required'},400);
   if(!await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='comm_audit'").first())return respond({error:'Install communications schema first'},409);
   await db.prepare('CREATE TABLE IF NOT EXISTS person_directory_preferences (person_id TEXT PRIMARY KEY REFERENCES persons(person_id), opted_in INTEGER NOT NULL DEFAULT 0 CHECK(opted_in IN (0,1)), consent_at TEXT)').run();
  }
  return respond({ok:true,installed:!!await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='person_directory_preferences'").first(),deliveryEnabled:false});
 }
 if(action==='update-fields'&&['GET','POST'].includes(request.method)){
  if(role!=='rabbi')return respond({error:'Rabbi access required'},403);
  if(!(await state())?.complete)return respond({error:'Import not finalized'},409);
  const months="'Tishrei','Cheshvan','Kislev','Tevet','Shevat','Adar','Adar I','Adar II','Nisan','Iyar','Sivan','Tammuz','Av','Elul'";
  const fields={title:'TEXT',hebrew_given_name:'TEXT',tribal_designation:"TEXT NOT NULL DEFAULT 'unknown' CHECK(tribal_designation IN ('kohen','levi','yisrael','unknown'))"};
  Object.assign(fields,{biography:'TEXT'});
  for(const kind of ['birth','death']){
   const prefix='hebrew_'+kind+'_';
   fields[prefix+'day']='INTEGER CHECK('+prefix+'day BETWEEN 1 AND 30)';
   fields[prefix+'month']='TEXT CHECK('+prefix+'month IN ('+months+'))';
   fields[prefix+'year']='INTEGER CHECK('+prefix+'year BETWEEN 1 AND 9999)';
  }
  const missing=async()=>{const cols=(await db.prepare('PRAGMA table_info(persons)').all()).results.map(c=>c.name);return Object.keys(fields).filter(k=>!cols.includes(k))};
  const pending=await missing();let applied=[];
  if(request.method==='POST'){
   const b=await request.json();if(b.confirm!==true)return respond({error:'Confirm verified backup and additive field update'},400);
   if(JSON.stringify(b.expected)!==JSON.stringify(pending))return respond({error:'Field plan changed; refresh before updating'},409);
   if(pending.length)await db.batch(pending.map(k=>db.prepare('ALTER TABLE persons ADD COLUMN '+k+' '+fields[k])));
   applied=pending;
  }
  return respond({ok:true,version:1,pending:await missing(),applied,deliveryEnabled:false});
 }
 if(action==='groups-schema'&&['GET','POST'].includes(request.method)){
  if(role!=='rabbi')return respond({error:'Rabbi access required'},403);
  if(!(await state())?.complete)return respond({error:'Import not finalized'},409);
  const definitions={
   person_groups:"CREATE TABLE IF NOT EXISTS person_groups (group_id TEXT PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE UNIQUE)",
   person_group_memberships:"CREATE TABLE IF NOT EXISTS person_group_memberships (group_id TEXT NOT NULL REFERENCES person_groups(group_id), person_id TEXT NOT NULL REFERENCES persons(person_id), position TEXT, notes TEXT, PRIMARY KEY(group_id,person_id))"
  };
  const pending=async()=>{const rows=(await db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all()).results;return Object.keys(definitions).filter(k=>!rows.some(x=>x.name===k))};
  const before=await pending();
  if(request.method==='POST'){
   const b=await request.json();
   if(b.confirm!==true||JSON.stringify(b.expected)!==JSON.stringify(before))return respond({error:'Confirm current schema plan and verified backup'},409);
   if(before.length)await db.batch(before.map(k=>db.prepare(definitions[k])));
  }
  return respond({ok:true,pending:await pending(),deliveryEnabled:false});
 }
 if(action==='groups-history-schema'&&['GET','POST'].includes(request.method)){
  if(role!=='rabbi')return respond({error:'Rabbi access required'},403);
  if(!(await state())?.complete)return respond({error:'Import not finalized'},409);
  const columns=async()=>(await db.prepare('PRAGMA table_info(person_group_memberships)').all()).results.map(c=>c.name);
  const before=await columns();
  if(!before.length)return respond({error:'Install Groups schema first'},409);
  if(request.method==='POST'){
   const b=await request.json();
   if(b.confirm!==true||JSON.stringify(b.expected)!==JSON.stringify(before))return respond({error:'Confirm current schema plan and verified backup'},409);
   if(!before.includes('membership_id')){
    await db.batch([
     db.prepare("CREATE TABLE person_group_memberships_next (membership_id TEXT PRIMARY KEY, group_id TEXT NOT NULL REFERENCES person_groups(group_id), person_id TEXT NOT NULL REFERENCES persons(person_id), position TEXT, notes TEXT, start_date TEXT, end_date TEXT, display_order INTEGER)"),
     db.prepare("INSERT INTO person_group_memberships_next(membership_id,group_id,person_id,position,notes) SELECT lower(hex(randomblob(16))),group_id,person_id,position,notes FROM person_group_memberships"),
     db.prepare("DROP TABLE person_group_memberships"),
     db.prepare("ALTER TABLE person_group_memberships_next RENAME TO person_group_memberships"),
     db.prepare("CREATE INDEX person_group_memberships_group_idx ON person_group_memberships(group_id,display_order)"),
     db.prepare("CREATE INDEX person_group_memberships_person_idx ON person_group_memberships(person_id)")
    ]);
   }
  }
  const current=await columns();
  return respond({ok:true,columns:current,installed:current.includes('membership_id'),deliveryEnabled:false});
 }
 if(action==='person-title-schema'&&['GET','POST'].includes(request.method)){
  if(!(await state())?.complete)return respond({error:'Import not finalized'},409);
  const installed=async()=>(await db.prepare('PRAGMA table_info(persons)').all()).results.some(c=>c.name==='title');
  if(request.method==='POST'){const b=await request.json();if(b.confirm!==true)return respond({error:'Explicit migration confirmation required'},400);if(!await installed())await db.prepare('ALTER TABLE persons ADD COLUMN title TEXT').run()}
  return respond({ok:true,installed:await installed(),deliveryEnabled:false});
 }
 if(action==='person-model-schema'&&['GET','POST'].includes(request.method)){
  if(!(await state())?.complete)return respond({error:'Import not finalized'},409);
  const cols=async()=>(await db.prepare('PRAGMA table_info(persons)').all()).results.map(c=>c.name);
  if(request.method==='POST'){const b=await request.json();if(b.confirm!==true)return respond({error:'Explicit migration confirmation required'},400);
   const existing=await cols(),statements=[];
   if(!existing.includes('life_status'))statements.push(db.prepare("ALTER TABLE persons ADD COLUMN life_status TEXT NOT NULL DEFAULT 'unknown' CHECK(life_status IN ('unknown','living','deceased'))"));
   if(!existing.includes('death_date'))statements.push(db.prepare('ALTER TABLE persons ADD COLUMN death_date TEXT'));
   if(!existing.includes('life_status')&&await db.prepare("SELECT name FROM sqlite_master WHERE name='comm_person_status' AND type='table'").first())statements.push(db.prepare("UPDATE persons SET life_status=COALESCE((SELECT life_status FROM comm_person_status WHERE person_id=persons.person_id),'unknown')"));
   if(statements.length)await db.batch(statements);
  }
  const c=await cols(),relationships=(await db.prepare('PRAGMA table_info(relationships)').all()).results;
  return respond({ok:true,installed:c.includes('life_status')&&c.includes('death_date'),relationshipColumns:relationships.map(x=>({name:x.name,type:x.type,required:!!x.notnull,primaryKey:!!x.pk})),deliveryEnabled:false});
 }
 if(action==='person-contact-methods'&&['GET','POST'].includes(request.method)){
  if(!(await state())?.complete)return respond({error:'Import not finalized'},409);
  if(!await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='comm_audit'").first())return respond({error:'Install communications schema first'},409);
  const b=request.method==='POST'?await request.json():null,id=b?.personId||new URL(request.url).searchParams.get('id');
  if(typeof id!=='string'||!/^P[0-9]+$/.test(id)||!await db.prepare('SELECT person_id FROM persons WHERE person_id=?').bind(id).first())return respond({error:'Invalid person'},400);
  const read=async()=>(await db.prepare('SELECT * FROM contact_methods WHERE person_id=? ORDER BY contact_id').bind(id).all()).results;
  if(b){const rows=await read();if(b.expected!==JSON.stringify(rows))return respond({error:'Contacts changed; reload'},409);
   const old=rows.find(x=>x.contact_id===b.contactId)||null;let stmt,after=null;
   if(b.operation==='remove'){if(!old)return respond({error:'Contact not found'},404);stmt=db.prepare('DELETE FROM contact_methods WHERE contact_id=? AND person_id=?').bind(old.contact_id,id);}
   else if(['add','edit'].includes(b.operation)){
    if(b.operation==='edit'&&!old)return respond({error:'Contact not found'},404);
    const type=old?.method_type||b.type,value=typeof b.value==='string'?b.value.trim():'';
    if(!['email','phone','telephone'].includes(type)||!value||value.length>254||(type==='email'?!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value):!/^\+?[0-9().\s-]{7,40}$/.test(value)))return respond({error:'Invalid contact method'},400);
    const normalized=type==='email'?value.toLowerCase():value.replace(/[^0-9+]/g,'');
    if(rows.some(x=>x.contact_id!==old?.contact_id&&x.method_type===type&&(x.normalized_value===normalized||x.value===value)))return respond({error:'Duplicate contact method'},409);
    after={...old,contact_id:old?.contact_id||'C-'+crypto.randomUUID(),person_id:id,method_type:type,value,normalized_value:normalized,review_status:'confirmed_by_user'};
    stmt=old?db.prepare('UPDATE contact_methods SET value=?,normalized_value=?,review_status=? WHERE contact_id=? AND person_id=?').bind(value,normalized,after.review_status,old.contact_id,id):db.prepare('INSERT INTO contact_methods(contact_id,person_id,method_type,value,normalized_value,review_status) VALUES(?,?,?,?,?,?)').bind(after.contact_id,id,type,value,normalized,after.review_status);
   }else return respond({error:'Unsupported operation'},400);
   await db.batch([stmt,db.prepare('INSERT INTO comm_audit(person_id,action,before_json,after_json,actor) VALUES(?,?,?,?,?)').bind(id,'contact-'+b.operation,JSON.stringify(old),JSON.stringify(after),role)]);
  }const contacts=await read();return respond({ok:true,contacts,expected:JSON.stringify(contacts)});
 }
 if(action==='person-relationships'&&['GET','POST'].includes(request.method)){
  if(!(await state())?.complete)return respond({error:'Import not finalized'},409);
  if(!await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='comm_audit'").first())return respond({error:'Install communications schema first'},409);
  const b=request.method==='POST'?await request.json():null,id=b?.personId||new URL(request.url).searchParams.get('id');
  if(typeof id!=='string'||!/^P[0-9]+$/.test(id))return respond({error:'Invalid person ID'},400);
  if(!await db.prepare('SELECT person_id FROM persons WHERE person_id=?').bind(id).first())return respond({error:'Person not found'},404);
  const read=async()=>(await db.prepare('SELECT r.*,p.display_name AS other_name FROM relationships r JOIN persons p ON p.person_id=CASE WHEN r.person_id_1=? THEN r.person_id_2 ELSE r.person_id_1 END WHERE r.person_id_1=? OR r.person_id_2=? ORDER BY r.relationship_id').bind(id,id,id).all()).results;
  if(b){const before=await read();if(b.expected!==JSON.stringify(before))return respond({error:'Relationships changed; reload'},409);
   let stmt,old=null,after;const extra=[];let anniversaryAudit=null;
   if(b.operation==='add'){
    const other=b.otherId,type=b.type;if(typeof other!=='string'||!/^P[0-9]+$/.test(other)||other===id||!['parent','child','spouse','former_spouse','sibling','guardian','dependent','grandparent','grandchild','other'].includes(type))return respond({error:'Invalid relationship'},400);
    if(!await db.prepare('SELECT person_id FROM persons WHERE person_id=?').bind(other).first())return respond({error:'Related person not found'},404);
    const inverse={child:'parent',dependent:'guardian',grandchild:'grandparent'},canonical=inverse[type]||type;let a=inverse[type]?other:id,c=inverse[type]?id:other;
    const symmetric=['spouse','former_spouse','sibling','other'].includes(canonical);if(symmetric&&a>c)[a,c]=[c,a];
    if(before.some(r=>r.relationship_type===canonical&&((r.person_id_1===a&&r.person_id_2===c)||(symmetric&&r.person_id_1===c&&r.person_id_2===a))))return respond({error:'Relationship already exists; review existing record'},409);
    after={relationship_id:'R-'+crypto.randomUUID(),person_id_1:a,person_id_2:c,relationship_type:canonical,status:'confirmed_by_user'};
    stmt=db.prepare('INSERT INTO relationships(relationship_id,person_id_1,person_id_2,relationship_type,status) VALUES(?,?,?,?,?)').bind(after.relationship_id,a,c,canonical,after.status);
   }else if(b.operation==='anniversary'){
    old=before.find(r=>r.relationship_id===b.relationshipId&&r.relationship_type==='spouse');if(!old)return respond({error:'Spouse relationship not found'},404);after=old;stmt=db.prepare('SELECT relationship_id FROM relationships WHERE relationship_id=?').bind(old.relationship_id);
   }else if(b.operation==='remove'){
    old=before.find(r=>r.relationship_id===b.relationshipId);if(!old)return respond({error:'Relationship not found'},404);after=null;stmt=db.prepare('DELETE FROM relationships WHERE relationship_id=?').bind(old.relationship_id);
   }else if(b.operation==='review'){
    old=before.find(r=>r.relationship_id===b.relationshipId);if(!old||!['confirmed_by_user','proposed','rejected'].includes(b.status))return respond({error:'Invalid relationship review'},400);
    after={...old,status:b.status};stmt=db.prepare('UPDATE relationships SET status=? WHERE relationship_id=? AND status=?').bind(b.status,old.relationship_id,old.status);
   }else return respond({error:'Unsupported relationship operation'},400);
   if(after?.status==='confirmed_by_user'&&['parent','grandparent'].includes(after.relationship_type)){
    const edges=(await db.prepare("SELECT person_id_1,person_id_2,relationship_type FROM relationships WHERE relationship_type IN ('parent','grandparent','child','grandchild') AND status IN ('confirmed','confirmed_by_user') AND relationship_id<>?").bind(after.relationship_id).all()).results;
    const graph=new Map();for(const edge of edges){const reverse=['child','grandchild'].includes(edge.relationship_type),a=reverse?edge.person_id_2:edge.person_id_1,c=reverse?edge.person_id_1:edge.person_id_2;if(!graph.has(a))graph.set(a,[]);graph.get(a).push(c)}
    const pending=[after.person_id_2],seen=new Set();while(pending.length){const p=pending.pop();if(p===after.person_id_1)return respond({error:'Relationship would create circular ancestry'},409);if(seen.has(p))continue;seen.add(p);pending.push(...(graph.get(p)||[]))}
   }
   if(b.anniversary!=null){
    if(after?.relationship_type!=='spouse'||!['add','anniversary'].includes(b.operation))return respond({error:'Anniversary requires spouse relationship'},400);
    const {month:m,day:d,year:y}=b.anniversary;if(!Number.isInteger(m)||m<1||m>12||!Number.isInteger(d)||d<1||d>new Date(Date.UTC(y||2000,m,0)).getUTCDate()||!(y===null||Number.isInteger(y)&&y>=1800&&y<=new Date().getFullYear()))return respond({error:'Invalid anniversary date'},400);
    const a=after.person_id_1,c=after.person_id_2;const matches=(await db.prepare('SELECT * FROM anniversaries WHERE (person_id_1=? AND person_id_2=?) OR (person_id_1=? AND person_id_2=?)').bind(a,c,c,a).all()).results;if(matches.length>1)return respond({error:'Multiple existing anniversaries require reconciliation'},409);const prev=matches[0]||null;if(prev&&b.operation==='add'&&(prev.month!==m||prev.day!==d||(y!==null&&prev.year!==y)))return respond({error:'Existing anniversary differs; create relationship without date and edit existing anniversary'},409);if(b.operation==='anniversary'&&JSON.stringify(prev)!==b.anniversaryExpected)return respond({error:'Anniversary changed; reload'},409);
    const next={anniversary_id:prev?.anniversary_id||'A-'+crypto.randomUUID(),person_id_1:prev?.person_id_1||a,person_id_2:prev?.person_id_2||c,month:m,day:d,year:y??(b.operation==='add'?prev?.year??null:null),review_status:'confirmed_by_user'};
    extra.push(prev?db.prepare('UPDATE anniversaries SET month=?,day=?,year=?,review_status=? WHERE anniversary_id=?').bind(m,d,next.year,next.review_status,next.anniversary_id):db.prepare('INSERT INTO anniversaries(anniversary_id,person_id_1,person_id_2,month,day,year,review_status) VALUES(?,?,?,?,?,?,?)').bind(next.anniversary_id,a,c,m,d,next.year,next.review_status));anniversaryAudit=db.prepare('INSERT INTO comm_audit(person_id,action,before_json,after_json,actor) VALUES(?,?,?,?,?)').bind(id,'anniversary-save',JSON.stringify(prev),JSON.stringify(next),role);
   }else if(b.operation==='anniversary')return respond({error:'Anniversary date required'},400);
   await db.batch([stmt,...extra,...(anniversaryAudit?[anniversaryAudit]:[]),db.prepare('INSERT INTO comm_audit(person_id,action,before_json,after_json,actor) VALUES(?,?,?,?,?)').bind(id,'relationship-'+b.operation,JSON.stringify(old),JSON.stringify(after),role)]);
  }
  const relationships=await read();const anniversaries=(await db.prepare('SELECT * FROM anniversaries WHERE person_id_1=? OR person_id_2=? ORDER BY anniversary_id').bind(id,id).all()).results;return respond({ok:true,relationships,anniversaries,expected:JSON.stringify(relationships)});
 }
 if(['person-create','person-email-add'].includes(action)&&request.method==='POST'){
  if(!(await state())?.complete)return respond({error:'Import not finalized'},409);
  if(!await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='comm_audit'").first())return respond({error:'Install communications schema first'},409);
  const b=await request.json(),table=action==='person-create'?'persons':'contact_methods';
  const info=(await db.prepare('PRAGMA table_info('+table+')').all()).results;
  const values=action==='person-create'?{person_id:'P'+String(10000+crypto.getRandomValues(new Uint32Array(1))[0]%90000),display_name:typeof b.name==='string'?b.name.trim():'',identity_status:'confirmed_by_user',life_status:'unknown'}:{contact_id:'C-'+crypto.randomUUID(),person_id:b.personId,method_type:'email',value:typeof b.email==='string'?b.email.trim():'',normalized_value:typeof b.email==='string'?b.email.trim().toLowerCase():'',review_status:'confirmed_by_user'};
  if(action==='person-create'){if(!values.display_name||values.display_name.length>200)return respond({error:'Invalid name'},400);const matches=(await db.prepare('SELECT person_id,display_name FROM persons WHERE lower(trim(display_name))=lower(?)').bind(values.display_name).all()).results;if(matches.length&&b.confirmDuplicate!==true)return respond({error:'Matching name exists; review directory before creating'},409)}
  else{if(typeof b.personId!=='string'||!/^P[0-9]+$/.test(b.personId)||!await db.prepare('SELECT person_id FROM persons WHERE person_id=?').bind(b.personId).first())return respond({error:'Invalid person'},400);if(values.value.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.value))return respond({error:'Invalid email'},400);if(await db.prepare("SELECT contact_id FROM contact_methods WHERE person_id=? AND lower(method_type)='email' AND lower(trim(value))=lower(?)").bind(b.personId,values.value).first())return respond({error:'Email already exists for this person'},409)}
  if(action==='person-create'){for(let attempt=0;attempt<20;attempt++){if(!await db.prepare('SELECT person_id FROM persons WHERE person_id=?').bind(values.person_id).first())break;if(attempt===19)return respond({error:'Unable to allocate unique Person ID; retry'},409);values.person_id='P'+String(10000+crypto.getRandomValues(new Uint32Array(1))[0]%90000)}}
  const keys=Object.keys(values);if(!keys.every(k=>info.some(c=>c.name===k))||info.some(c=>c.notnull&&c.dflt_value===null&&!keys.includes(c.name)))return respond({error:'Existing schema requires explicit field mapping before creation'},409);
  const insert=db.prepare('INSERT INTO '+table+' ('+keys.join(',')+') VALUES ('+keys.map(()=>'?').join(',')+')').bind(...keys.map(k=>values[k]));
  await db.batch([insert,db.prepare('INSERT INTO comm_audit(person_id,action,before_json,after_json,actor) VALUES(?,?,?,?,?)').bind(values.person_id,action,null,JSON.stringify(values),role)]);
  return respond({ok:true,personId:values.person_id});
 }

 if(action==='person-id-repair'&&['GET','POST'].includes(request.method)){
  if(!(await state())?.complete)return respond({error:'Import not finalized'},409);
  const candidates=(await db.prepare("SELECT person_id,display_name FROM persons WHERE length(person_id)<>6 ORDER BY display_name").all()).results;
  const tables=(await db.prepare("SELECT name,sql FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all()).results;
  const refs=[],quote=x=>'"'+x.replace(/"/g,'""')+'"',inventory=[];
  for(const {name,sql} of tables){if(name.startsWith('_cf_'))continue;
   const cols=(await db.prepare('PRAGMA table_info('+quote(name)+')').all()).results;
   const fk=(await db.prepare('PRAGMA foreign_key_list('+quote(name)+')').all()).results;
   inventory.push({name,sql,columns:cols.map(c=>c.name),foreignKeys:fk});
   if(name==='persons')continue;
   for(const c of cols){if(/(^|_)person_id($|_)/.test(c.name)||fk.some(f=>f.table==='persons'&&f.from===c.name))refs.push([name,c.name]);}
  }
  if(request.method==='GET'){
   const integrity=(await db.prepare('PRAGMA foreign_key_check').all()).results;
   return respond({ok:true,candidates,inventory,references:refs,foreignKeyViolationCount:integrity.length,repairEnabled:true});
  }
  const b=await request.json(),p=candidates.find(x=>x.person_id===b.oldId&&x.display_name===b.name);
  if(!p||b.confirm!==true||p.display_name!=='Talia Blue'||p.person_id!=='P175086249225143063048121239153063041')return respond({error:'Only the audited Person repair is authorized'},400);
  if((await db.prepare('PRAGMA foreign_key_check').all()).results.length)return respond({error:'Existing foreign key violations'},409);
  const expected='anniversaries.person_id_1 anniversaries.person_id_2 calendar_identity_matches.person_id comm_audit.person_id comm_person_status.person_id comm_preferences.person_id contact_identity_candidates.person_id contact_methods.person_id household_members.person_id identity_review_decisions.person_id_1 identity_review_decisions.person_id_2 intake_rows.proposed_person_id memorial_links.person_id newsletter_birthday_evidence.person_id newsletter_calendar_entries.person_id person_associations.person_id person_identity_aliases.canonical_person_id person_identity_aliases.retired_person_id reconciliation_candidates.person_id relationships.person_id_1 relationships.person_id_2 source_facts.linked_person_id'.split(' ').sort().join('|');
  if(refs.map(x=>x.join('.')).sort().join('|')!==expected)return respond({error:'Reference inventory changed; review again'},409);
  const old=p.person_id,used=new Set((await db.prepare('SELECT person_id FROM persons UNION SELECT retired_person_id FROM person_identity_aliases').all()).results.map(x=>x.person_id));
  let id;for(let n=1;n<=99999;n++){const x='P'+String(n).padStart(5,'0');if(!used.has(x)){id=x;break}}
  if(!id)return respond({error:'No available ID'},409);
  const cols=inventory.find(x=>x.name==='persons').columns.filter(x=>x!=='person_id').map(quote).join(',');
  const statements=[db.prepare('INSERT INTO persons(person_id,'+cols+') SELECT ?,'+cols+' FROM persons WHERE person_id=?').bind(id,old)];
  for(const [t,c] of refs){if(t==='person_identity_aliases'&&c==='retired_person_id')continue;statements.push(db.prepare('UPDATE '+quote(t)+' SET '+quote(c)+'=? WHERE '+quote(c)+'=?').bind(id,old))}
  for(const t of ['proposed_calendar_matches','tiered_calendar_matches'])statements.push(db.prepare('UPDATE '+t+' SET target_id=? WHERE target_id=?').bind(id,old));
  statements.push(db.prepare('DELETE FROM persons WHERE person_id=?').bind(old),db.prepare("INSERT INTO person_identity_aliases(retired_person_id,canonical_person_id,retired_display_name,decision_source,decided_at,notes) VALUES(?,?,?,?,CURRENT_TIMESTAMP,?)").bind(old,id,p.display_name,'admin-id-repair','Compact ID correction; same Person'),db.prepare('INSERT INTO comm_audit(person_id,action,before_json,after_json,actor) VALUES(?,?,?,?,?)').bind(id,'person-id-repair',JSON.stringify(p),JSON.stringify({person_id:id,display_name:p.display_name}),role));
  await db.batch(statements);
  const violations=(await db.prepare('PRAGMA foreign_key_check').all()).results.length;
  return respond({ok:true,oldId:old,newId:id,name:p.display_name,foreignKeyViolationCount:violations});

 }
 if(action==='person-portrait-import'&&['GET','POST'].includes(request.method)){
  if(!(await state())?.complete)return respond({error:'Import not finalized'},409);
  const read=async path=>JSON.parse(new TextDecoder().decode(Uint8Array.from(atob((await gh(env,path)).content.replace(/\s/g,'')),c=>c.charCodeAt(0))));
  const leaders=(await read('content/leaders.json')).leaders;
  const memorials=(await read('content/meldados.json')).people;
  const people=(await db.prepare('SELECT person_id,display_name FROM persons').all()).results;
  const norm=x=>String(x||'').toLowerCase().replace(/^(rabbi|dr|mr|mrs|ms)\.?\s+/,'').trim().replace(/\s+/g,' ');
  const sources=[...leaders.map(x=>({name:x.name,path:x.photo})),...memorials.filter(x=>x.approved===true).map(x=>({name:x.englishName,path:x.photo}))].filter(x=>/^assets\/(biographies|images\/meldados)\/[A-Za-z0-9_./-]+\.(jpg|jpeg|png|webp)$/i.test(x.path||'')&&!x.path.includes('..'));
  const matches=[],unmatched=[];
  for(const x of sources){const found=people.filter(p=>norm(p.display_name)===norm(x.name));if(found.length===1&&/^P\d{5}$/.test(found[0].person_id))matches.push({...x,id:found[0].person_id});else unmatched.push(x)}
  const unique=matches.filter((x,i)=>matches.findIndex(y=>y.id===x.id)===i);
  if(request.method==='GET')return respond({ok:true,matches:unique,unmatched});
  const b=await request.json(),x=unique.find(x=>x.id===b.id&&x.path===b.path);if(!x||b.confirm!==true)return respond({error:'Review matching portrait first'},400);
  const ext=x.path.split('.').pop().toLowerCase(),dest='assets/persons/portraits/'+x.id+'.'+ext;
  let existing;try{existing=await gh(env,dest)}catch(e){if(e.status!==404)throw e}
  if(existing)return respond({ok:true,path:dest,existing:true});
  const source=await gh(env,x.path);if(source.encoding!=='base64'||!source.content)return respond({error:'Source image unavailable'},409);
  await gh(env,dest,'PUT',{message:'Copy verified biography portrait for '+x.id,content:source.content.replace(/\s/g,''),branch:'main'});
  return respond({ok:true,path:dest});
 }
 if(action==='person-membership'&&request.method==='POST'){
  if(!(await state())?.complete)return respond({error:'Import not finalized'},409);
  const b=await request.json(),id=b.personId;if(typeof id!=='string'||!/^P[0-9]+$/.test(id)||!['Current','Former','Future',null].includes(b.membership))return respond({error:'Invalid membership'},400);
  const old=await db.prepare('SELECT membership_status FROM persons WHERE person_id=?').bind(id).first();if(!old)return respond({error:'Person not found'},404);
  if(old.membership_status!==b.expected)return respond({error:'Record changed; reload'},409);
  await db.batch([db.prepare('UPDATE persons SET membership_status=? WHERE person_id=?').bind(b.membership,id),db.prepare('INSERT INTO comm_audit(person_id,action,before_json,after_json,actor) VALUES(?,?,?,?,?)').bind(id,'membership-edit',JSON.stringify(old),JSON.stringify({membership_status:b.membership}),role)]);
  return respond({ok:true});
 }
 if(action==='meldathos-crosscheck'&&request.method==='GET'){
  if(!(await state())?.complete)return respond({error:'Import not finalized'},409);
  const file=await gh(env,'content/meldados.json'),data=JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(file.content.replace(/\s/g,'')),c=>c.charCodeAt(0))));
  if(!Array.isArray(data.people))return respond({error:'Invalid memorial source'},409);
  const normalize=x=>String(x||'').normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim().replace(/^(rabbi|dr|mr|mrs|ms|miss) /,'');
  const memorials=data.people.filter(m=>normalize(m.englishName));
  const people=(await db.prepare("SELECT p.person_id,p.display_name,p.life_status,EXISTS(SELECT 1 FROM contact_methods c WHERE c.person_id=p.person_id AND lower(c.method_type)='email' AND instr(c.value,'@')>1) AS has_email FROM persons p").all()).results;
  const matches=[];for(const p of people){const name=normalize(p.display_name),tokens=name.split(' ');if(tokens.length<2)continue;for(const m of memorials){const mn=normalize(m.englishName),mt=mn.split(' ');const exact=name===mn,possible=!exact&&mt.length>=2&&tokens[0]===mt[0]&&tokens.at(-1)===mt.at(-1);if(exact||possible)matches.push({...p,match:exact?'exact':'possible',memorialId:m.id,memorialName:m.englishName,deathDate:m.dateOfDeath||null,approved:m.approved===true})}}
  return respond({ok:true,readOnly:true,peopleChecked:people.length,memorialsChecked:memorials.length,matchedPeople:new Set(matches.map(m=>m.person_id)).size,matches});
 }
 if(action==='confirm-living'&&request.method==='POST'){
  if(!(await state())?.complete)return respond({error:'Import not finalized'},409);
  const b=await request.json();if(b.confirm!==true)return respond({error:'Explicit confirmation required'},400);
  const pending=await db.prepare("SELECT COUNT(*) AS n FROM persons WHERE person_id IN ('P00040','P00122','P00142','P00166','P00177','P00179','P00229','P00232','P00252') AND life_status='deceased'").first();if(pending.n!==9)return respond({error:'Apply all nine reviewed deceased classifications first'},409);
  const rows=(await db.prepare("SELECT person_id,life_status,death_date FROM persons WHERE life_status='unknown' AND death_date IS NULL AND person_id NOT IN ('P00040','P00122','P00142','P00166','P00177','P00179','P00229','P00232','P00252')").all()).results;
  let updated=0;for(let i=0;i<rows.length;i+=25){const group=rows.slice(i,i+25);await db.batch(group.flatMap(p=>[db.prepare("INSERT INTO comm_audit(person_id,action,before_json,after_json,actor) SELECT person_id,?,?,?,? FROM persons WHERE person_id=? AND life_status='unknown' AND death_date IS NULL AND person_id NOT IN ('P00040','P00122','P00142','P00166','P00177','P00179','P00229','P00232','P00252')").bind('bulk-confirm-living',JSON.stringify({life_status:p.life_status}),JSON.stringify({life_status:'living'}),role,p.person_id),db.prepare("UPDATE persons SET life_status='living' WHERE person_id=? AND life_status='unknown' AND death_date IS NULL AND person_id NOT IN ('P00040','P00122','P00142','P00166','P00177','P00179','P00229','P00232','P00252')").bind(p.person_id)]));updated+=group.length}
  return respond({ok:true,updated,remaining:(await db.prepare("SELECT COUNT(*) AS n FROM persons WHERE life_status='unknown'").first()).n});
 }
 if(action==='review-list'&&request.method==='GET'){
  if(!(await state())?.complete)return respond({error:'Import not finalized'},409);
  const people=(await db.prepare("SELECT * FROM persons ORDER BY family_name COLLATE NOCASE,given_name COLLATE NOCASE,display_name COLLATE NOCASE,person_id").all()).results;
  const contacts=(await db.prepare("SELECT contact_id,person_id,method_type,value FROM contact_methods").all()).results;
  const relationships=(await db.prepare("SELECT relationship_id,person_id_1,person_id_2,relationship_type,status FROM relationships").all()).results;
  const installed=!!await db.prepare("SELECT name FROM sqlite_master WHERE name='email_verification' AND type='table'").first();
  const verification=installed?(await db.prepare("SELECT email,status FROM email_verification").all()).results:[];
  return respond({ok:true,people,contacts,relationships,verification,installed});
 }
 if(action==='email-verification'&&request.method==='POST'){
  if(!(await state())?.complete)return respond({error:'Import not finalized'},409);
  const b=await request.json(),email=String(b.email||'').trim().toLowerCase();
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254||!['unverified','verified','invalid','temporary_failure'].includes(b.status)||b.confirm!==true||typeof (b.evidence??'')!=='string'||(b.evidence||'').length>30000)return respond({error:'Invalid verification request'},400);
  const contacts=(await db.prepare("SELECT DISTINCT person_id FROM contact_methods WHERE lower(method_type)='email' AND lower(trim(value))=?").bind(email).all()).results;
  if(!contacts.length)return respond({error:'Email not found'},404);
  await db.prepare("CREATE TABLE IF NOT EXISTS email_verification(email TEXT PRIMARY KEY,status TEXT NOT NULL CHECK(status IN ('unverified','verified','invalid','temporary_failure')),updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)").run();
  const old=await db.prepare("SELECT status FROM email_verification WHERE email=?").bind(email).first();
  if((old?.status||'unverified')!==b.expected)return respond({error:'Verification changed; reload'},409);
  await db.batch([db.prepare("INSERT INTO email_verification(email,status) VALUES(?,?) ON CONFLICT(email) DO UPDATE SET status=excluded.status,updated_at=CURRENT_TIMESTAMP").bind(email,b.status),...contacts.map(c=>db.prepare("INSERT INTO comm_audit(person_id,action,before_json,after_json,actor) VALUES(?,?,?,?,?)").bind(c.person_id,'email-verification',JSON.stringify({email,status:old?.status||'unverified'}),JSON.stringify({email,status:b.status,evidence:b.evidence||''}),role))]);
  return respond({ok:true,email,status:b.status});
 }
 if(action==='person-death'&&request.method==='POST'){
  if(!(await state())?.complete)return respond({error:'Import not finalized'},409);
  const b=await request.json(),id=b.personId;if(typeof id!=='string'||!/^P[0-9]+$/.test(id)||!['mark','correct','date','living','unknown'].includes(b.operation)||b.confirm!==true)return respond({error:'Explicit confirmation required'},400);
  const old=await db.prepare('SELECT life_status,death_date FROM persons WHERE person_id=?').bind(id).first();if(!old)return respond({error:'Person not found'},404);
  if(JSON.stringify(old)!==b.expected)return respond({error:'Record changed; reload'},409);
  if(!['living','unknown'].includes(b.operation)&&(b.operation==='mark')===(old.life_status==='deceased'))return respond({error:'Invalid status transition'},409);
  const life=['living','unknown'].includes(b.operation)?b.operation:b.operation==='correct'?(b.lifeStatus==='living'?'living':'unknown'):'deceased',death=life!=='deceased'?null:b.deathDate||null;
  if(death!==null&&(typeof death!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(death)||!Number.isFinite(Date.parse(death))||new Date(death).toISOString().slice(0,10)!==death||death>new Date().toISOString().slice(0,10)))return respond({error:'Invalid death date'},400);
  const after={life_status:life,death_date:death};const statements=[db.prepare('UPDATE persons SET life_status=?,death_date=? WHERE person_id=?').bind(life,death,id),db.prepare('INSERT INTO comm_person_status(person_id,life_status) VALUES(?,?) ON CONFLICT(person_id) DO UPDATE SET life_status=excluded.life_status,updated_at=CURRENT_TIMESTAMP').bind(id,life),db.prepare('INSERT INTO comm_audit(person_id,action,before_json,after_json,actor) VALUES(?,?,?,?,?)').bind(id,'death-'+b.operation,JSON.stringify(old),JSON.stringify(after),role)];
  if(life==='deceased'&&await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='person_directory_preferences'").first())statements.push(db.prepare('UPDATE person_directory_preferences SET opted_in=0,consent_at=NULL WHERE person_id=?').bind(id));
  await db.batch(statements);return respond({ok:true,...after});
 }
 if(action==='person-edit'&&['GET','POST'].includes(request.method)){
  if(!(await state())?.complete)return respond({error:'Import not finalized'},409);
  if(!await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='comm_audit'").first())return respond({error:'Install communications schema first'},409);
  const b=request.method==='POST'?await request.json():null,id=b?.personId||new URL(request.url).searchParams.get('id');
  if(typeof id!=='string'||!/^P[0-9]+$/.test(id))return respond({error:'Invalid person ID'},400);
  const cols=(await db.prepare('PRAGMA table_info(persons)').all()).results.map(c=>c.name);
  const fields=['display_name','birth_month','birth_day','birth_year','life_status','death_date'];if(!fields.every(k=>cols.includes(k)))return respond({error:'Person schema requires review'},409);
  const read=async()=>{const person=await db.prepare('SELECT person_id,given_name,family_name,display_name,birth_month,birth_day,birth_year,life_status,death_date'+(cols.includes('title')?',title':'')+' FROM persons WHERE person_id=?').bind(id).first();if(!person)return null;const emails=(await db.prepare("SELECT contact_id,value,review_status FROM contact_methods WHERE person_id=? AND lower(method_type)='email' ORDER BY contact_id").bind(id).all()).results;return {person,emails}};
  const before=await read();if(!before)return respond({error:'Person not found'},404);
  if(b){if(b.expected!==JSON.stringify(before))return respond({error:'Record changed; reload before saving'},409);
   const name=typeof b.name==='string'?b.name.trim():'',m=b.month,d=b.day,y=b.year;
   if(!name||name.length>200||!(m===null||Number.isInteger(m)&&m>=1&&m<=12)||!(d===null||Number.isInteger(d)&&d>=1&&d<=31)||!(y===null||Number.isInteger(y)&&y>=1800&&y<=new Date().getFullYear())||(m!==null&&d!==null&&d>new Date(Date.UTC(y||2000,m,0)).getUTCDate()))return respond({error:'Invalid name or birthday'},400);
   if(!Array.isArray(b.emails)||b.emails.length!==before.emails.length)return respond({error:'Only existing email methods can be edited'},400);
   const life=before.person.life_status,death=before.person.death_date||null;if((b.lifeStatus!==undefined&&b.lifeStatus!==life)||(b.deathDate!==undefined&&(b.deathDate||null)!==death))return respond({error:'Use dedicated deceased action'},409);if(!['unknown','living','deceased'].includes(life)||(death!==null&&(life!=='deceased'||typeof death!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(death)||!Number.isFinite(Date.parse(death))||new Date(death).toISOString().slice(0,10)!==death||death>new Date().toISOString().slice(0,10))))return respond({error:'Invalid life status or death date'},400);const updates=[];for(const old of before.emails){const item=b.emails.find(e=>e.contact_id===old.contact_id);if(!item||typeof item.value!=='string'||item.value.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(item.value.trim()))return respond({error:'Invalid email correction'},400);if(item.value.trim()!==old.value)updates.push(db.prepare('UPDATE contact_methods SET value=?,normalized_value=? WHERE contact_id=? AND person_id=?').bind(item.value.trim(),item.value.trim().toLowerCase(),old.contact_id,id))}
   const nameParts=[];for(const key of ['given_name','family_name',...(cols.includes('title')?['title']:[])]){if(!Object.hasOwn(b,key))continue;const value=b[key];if(typeof value!=='string'||value.trim().length>100)return respond({error:'Invalid structured name'},400);nameParts.push(db.prepare('UPDATE persons SET '+key+'=? WHERE person_id=?').bind(value.trim()||null,id))}
   await db.batch([db.prepare('UPDATE persons SET display_name=?,birth_month=?,birth_day=?,birth_year=?,life_status=?,death_date=? WHERE person_id=?').bind(name,m,d,y,life,death,id),...updates,...nameParts,db.prepare('INSERT INTO comm_audit(person_id,action,before_json,after_json,actor) VALUES(?,?,?,?,?)').bind(id,'person-edit',JSON.stringify(before),JSON.stringify({name,title:cols.includes('title')?(b.title??before.person.title):undefined,given_name:b.given_name??before.person.given_name,family_name:b.family_name??before.person.family_name,month:m,day:d,year:y,lifeStatus:life,deathDate:death,emails:b.emails}),role)]);
  }
  const data=await read();return respond({ok:true,...data,expected:JSON.stringify(data)});
 }
 if(action==='communications-preview'&&request.method==='GET'){
  if(!(await state())?.complete)return respond({error:'Import not finalized'},409);
  const rows=(await db.prepare("SELECT p.person_id,p.display_name,p.membership_status,c.value AS email,c.review_status FROM persons p LEFT JOIN contact_methods c ON c.person_id=p.person_id AND lower(c.method_type)='email' ORDER BY p.display_name,p.person_id").all()).results;
  const people=new Map(),addresses=new Map();
  for(const r of rows){if(!people.has(r.person_id))people.set(r.person_id,{personId:r.person_id,name:r.display_name,membership:r.membership_status,emails:[]});const email=String(r.email||'').trim().toLowerCase();if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))continue;people.get(r.person_id).emails.push(email);if(!addresses.has(email))addresses.set(email,new Set());addresses.get(email).add(r.person_id)}
  return respond({ok:true,previewOnly:true,people:[...people.values()],counts:{people:people.size,withEmail:[...people.values()].filter(p=>p.emails.length).length,unclassified:[...people.values()].filter(p=>!p.membership).length,current:[...people.values()].filter(p=>p.membership==='Current').length,uniqueEmails:addresses.size,sharedEmails:[...addresses.values()].filter(x=>x.size>1).length},deliveryEnabled:false});
 }
 if(action==='mailing-reconciliation'&&request.method==='GET'){
  if(!(await state())?.complete)return respond({error:'Import not finalized'},409);
  if(!env.CTI_MAILING_LISTS)return respond({error:'Mailing list storage unavailable'},503);
  const q=new URL(request.url).searchParams,offset=Number(q.get('offset')||0);
  if(!Number.isSafeInteger(offset)||offset<0)return respond({error:'Invalid offset'},400);
  const lists={};for(const key of ['congregation','torah']){const raw=JSON.parse(await env.CTI_MAILING_LISTS.get(key)||'[]');if(!Array.isArray(raw))return respond({error:'Invalid mailing list format'},409);lists[key]=new Set(raw.filter(x=>typeof x==='string').map(x=>x.trim().toLowerCase()).filter(Boolean))}
  const info=(await db.prepare('PRAGMA table_info("contact_methods")').all()).results.map(x=>x.name);
  if(!['person_id','value'].every(x=>info.includes(x)))return respond({error:'Contact schema requires review'},409);
  const contacts=(await db.prepare("SELECT person_id,value FROM contact_methods WHERE lower(method_type)='email' AND person_id IS NOT NULL AND instr(value,'@')>0").all()).results;
  const byEmail=new Map();for(const c of contacts){const email=String(c.value).trim().toLowerCase();if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))continue;if(!byEmail.has(email))byEmail.set(email,new Set());byEmail.get(email).add(c.person_id)}
  const emails=[...new Set([...lists.congregation,...lists.torah,...byEmail.keys()])].sort();
  const rows=await Promise.all(emails.slice(offset,offset+20).map(async email=>({email,personIds:[...(byEmail.get(email)||[])],congregation:lists.congregation.has(email),torah:lists.torah.has(email),suppressed:!!(await env.CTI_MAILING_LISTS.get('unsubscribed:'+email))})));
  return respond({ok:true,counts:{congregation:lists.congregation.size,torah:lists.torah.size,contactEmails:byEmail.size,uniqueEmails:emails.length},rows,next:offset+20<emails.length?offset+20:null});
 }
 if(action==='schema-audit'&&request.method==='GET'){
  if(!(await state())?.complete)return respond({error:'Import not finalized'},409);
  const definitions=(await db.prepare("SELECT name,type,tbl_name,sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY type,name").all()).results.filter(x=>config.tables.includes(x.tbl_name));
  const fk=await db.batch(config.tables.map(t=>db.prepare('PRAGMA foreign_key_list("'+t+'")')));
  return respond({ok:true,database:parts[2],definitions,foreignKeys:Object.fromEntries(config.tables.map((t,i)=>[t,fk[i].results])),counts:await counts()});
 }
 if(parts[2]==='contacts'&&['people','person'].includes(action)&&request.method==='GET'){
  if(!(await state())?.complete)return respond({error:'Import not finalized'},409);
  const q=new URL(request.url).searchParams;
  if(action==='people'){
   const term=(q.get('q')||'').trim();if(term.length>120)return respond({error:'Search too long'},400);
   const offset=Number(q.get('offset')||0);if(!Number.isSafeInteger(offset)||offset<0||offset>100000)return respond({error:'Invalid offset'},400);
   const membership=q.get('membership')||'members';if(!['members','former','associates','meldathos','all'].includes(membership))return respond({error:'Invalid membership filter'},400);
   const filter=q.get('life')||'living';if(!['living','deceased','all'].includes(filter))return respond({error:'Invalid life filter'},400);
   const category=q.get('category')==='1';
   const associations=membership==='associates'&&category&&await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='person_associations'").first();
   const membershipClause=membership==='members'?"p.membership_status='Current'":membership==='former'?"p.membership_status='Former'":membership==='meldathos'?"p.life_status='deceased' AND EXISTS (SELECT 1 FROM memorial_links m WHERE m.person_id=p.person_id)":membership==='associates'?(category?(associations?"COALESCE(p.membership_status,'')<>'Current' AND EXISTS (SELECT 1 FROM person_associations a WHERE a.person_id=p.person_id)":"0=1"):"COALESCE(p.membership_status,'')<>'Current'"):"1=1";
   const where=" FROM persons p WHERE ("+membershipClause+") AND (?='all' OR (?='living' AND p.life_status<>'deceased') OR (?='deceased' AND p.life_status='deceased')) AND (instr(lower(p.display_name),lower(?))>0 OR instr(lower(COALESCE(p.family_name,'')),lower(?))>0 OR instr(lower(p.person_id),lower(?))>0 OR EXISTS (SELECT 1 FROM contact_methods c WHERE c.person_id=p.person_id AND instr(lower(c.value),lower(?))>0))";
   const args=[filter,filter,filter,term,term,term,term];
   const result=await db.prepare("SELECT p.person_id,p.display_name,p.membership_status,p.identity_status,p.life_status"+where+" ORDER BY p.family_name COLLATE NOCASE,p.given_name COLLATE NOCASE,p.display_name COLLATE NOCASE,p.person_id LIMIT 51 OFFSET ?").bind(...args,offset).all();
   const total=await db.prepare("SELECT COUNT(*) AS n"+where).bind(...args).first();
   return respond({ok:true,people:result.results.slice(0,50),next:result.results.length>50?offset+50:null,total:total.n});
  }
  const id=q.get('id')||'';if(!/^P[0-9]+$/.test(id))return respond({error:'Invalid person ID'},400);
  const person=await db.prepare('SELECT * FROM persons WHERE person_id=?').bind(id).first();if(!person)return respond({error:'Person not found'},404);
  const results=await db.batch([db.prepare('SELECT contact_id,method_type,value,review_status FROM contact_methods WHERE person_id=? ORDER BY method_type,contact_id').bind(id),db.prepare('SELECT h.*,m.relationship_label FROM household_members m JOIN households h ON h.household_id=m.household_id WHERE m.person_id=?').bind(id),db.prepare('SELECT meldatho_id,relationship_type,review_status FROM memorial_links WHERE person_id=?').bind(id)]);
  return respond({ok:true,person,contacts:results[0].results,households:results[1].results,memorials:results[2].results});
 }
 if(action==='consolidated-import-apply-plan'&&request.method==='POST'){
  if(role!=='rabbi'||parts[2]!=='contacts')return respond({error:'Rabbi contacts access required'},403);
  if(!(await state())?.complete)return respond({error:'Import not finalized'},409);
  const b=await request.json(),p=b.preview;
  if(!p||p.format!=='cti-consolidated-preview-v1'||p.ok!==true||!Array.isArray(p.errors)||p.errors.length||!Array.isArray(p.records)||!p.records.length||p.records.length>3000)return respond({error:'Successful reviewed preview required'},400);
  const specs={person:{table:'persons',id:'person_id',rank:0},group:{table:'person_groups',id:'group_id',rank:1},membership:{table:'person_group_memberships',id:'membership_id',rank:2},relationship:{table:'relationships',id:'relationship_id',rank:3},memorial:{table:'memorial_links',id:'link_id',rank:4}};
  const conflicts=[],steps=[],seen=new Set();
  for(const item of p.records){
   const spec=item&&Object.hasOwn(specs,item.kind)?specs[item.kind]:null,row=item?.record;
   if(!spec||!row||typeof row[spec.id]!=='string'||typeof item.expected!=='string'||!['create','update','unchanged'].includes(item.operation))return respond({error:'Invalid reviewed record'},400);
   const id=row[spec.id],key=item.kind+':'+id;if(seen.has(key))return respond({error:'Duplicate reviewed record'},400);seen.add(key);
   const live=await db.prepare('SELECT * FROM '+spec.table+' WHERE '+spec.id+'=?').bind(id).first();
   if(JSON.stringify(live)!==item.expected)conflicts.push({kind:item.kind,id,error:'Record changed since preview'});
   steps.push({kind:item.kind,id,rank:spec.rank,operation:item.operation});
  }
  steps.sort((a,c)=>a.rank-c.rank);
  return respond({ok:conflicts.length===0,format:'cti-consolidated-apply-plan-v1',readOnly:true,applyEnabled:false,conflicts,steps,warning:'Stale-record check only; no records written. Full validation and backup required before application.'});
 }
 if(action==='consolidated-import-preview'&&request.method==='POST'){
  if(role!=='rabbi'||parts[2]!=='contacts')return respond({error:'Rabbi contacts access required'},403);
  if(!(await state())?.complete)return respond({error:'Import not finalized'},409);
  const b=await request.json();
  if(b.format!=='cti-consolidated-import-v1'||!Array.isArray(b.records)||!b.records.length||b.records.length>3000)return respond({error:'Invalid consolidated package'},400);
  const specs={person:{table:'persons',id:'person_id',rank:0},group:{table:'person_groups',id:'group_id',rank:1},membership:{table:'person_group_memberships',id:'membership_id',rank:2},relationship:{table:'relationships',id:'relationship_id',rank:3},memorial:{table:'memorial_links',id:'link_id',rank:4}};
  const errors=[],seen=new Set(),planned=new Map(),summary={},records=[];
  for(const [index,item] of b.records.entries()){
   const spec=item&&Object.hasOwn(specs,item.kind)?specs[item.kind]:null,row=item?.record;
   if(!spec||!row||typeof row!=='object'||Array.isArray(row)||typeof row[spec.id]!=='string'||!/^[A-Za-z0-9_-]{1,100}$/.test(row[spec.id])){errors.push({index,error:'Invalid record identity'});continue}
   const key=item.kind+':'+row[spec.id];if(seen.has(key)){errors.push({index,error:'Duplicate package identity'});continue}seen.add(key);
   planned.set(key,row);records.push({index,kind:item.kind,record:row,rank:spec.rank});
  }
  const allowed={person:['person_id','display_name','given_name','family_name','title','membership_status','birth_month','birth_day','birth_year','life_status','death_date'],group:['group_id','name'],membership:['membership_id','group_id','person_id','position','notes','start_date','end_date','display_order'],relationship:['relationship_id','person_id_1','person_id_2','relationship_type','status'],memorial:['link_id','person_id','meldatho_id','relationship_type','review_status']};
  for(const {kind,record,index} of records)if(Object.keys(record).some(k=>!allowed[kind].includes(k))||Object.values(record).some(v=>v!==null&&typeof v!=='string'&&!(typeof v==='number'&&Number.isFinite(v))))errors.push({index,error:'Unsupported field or value'});
  const existing=new Map();
  for(const [kind,spec] of Object.entries(specs)){
   const cols=(await db.prepare('PRAGMA table_info('+spec.table+')').all()).results.map(c=>c.name);
   if(!cols.includes(spec.id)){errors.push({kind,error:'Required schema missing'});continue}
   for(const row of (await db.prepare('SELECT * FROM '+spec.table).all()).results)existing.set(kind+':'+row[spec.id],row);
  }
  const resolve=(kind,id)=>{const key=kind+':'+id,old=existing.get(key),next=planned.get(key);return old||next?{...old,...next}:null};
  for(const item of records){
   const {kind,record:row,index}=item,spec=specs[kind],old=existing.get(kind+':'+row[spec.id])||null;
   const after={...old,...row},changes=Object.keys(row).filter(k=>!old||old[k]!==row[k]).map(k=>({field:k,before:old?.[k]??null,after:row[k]}));
   const operation=old?(changes.length?'update':'unchanged'):'create';
   if(kind==='membership'&&(!resolve('group',after.group_id)||!resolve('person',after.person_id)))errors.push({index,error:'Missing group or person dependency'});
   if(kind==='relationship'&&(!resolve('person',after.person_id_1)||!resolve('person',after.person_id_2)||after.person_id_1===after.person_id_2))errors.push({index,error:'Invalid relationship dependency'});
   if(kind==='memorial'){const p=resolve('person',after.person_id);if(!p||p.life_status!=='deceased'||p.membership_status==='Current')errors.push({index,error:'Invalid memorial subject dependency'})}
   if(kind==='person'&&after.life_status==='deceased'&&after.membership_status==='Current')errors.push({index,error:'Deceased Person cannot be current member'});
   summary[kind]??={create:0,update:0,unchanged:0};summary[kind][operation]++;
   Object.assign(item,{operation,expected:JSON.stringify(old),changes});
  }
  const aliases=new Set((await db.prepare('SELECT retired_person_id FROM person_identity_aliases').all()).results.map(x=>x.retired_person_id));
  const all=new Map(existing);for(const [key,row] of planned)all.set(key,{...existing.get(key),...row});
  const names=new Map(),groupNames=new Map(),links=new Map(),relations=new Map(),memberships=new Map(),graph=new Map();
  const normalize=v=>typeof v==='string'?v.trim().toLowerCase():'';
  const unique=(map,key,id)=>{if(map.has(key)&&map.get(key)!==id&&(planned.has(id)||planned.has(map.get(key))))errors.push({record:id,error:'Conflicting identity: '+map.get(key)});else if(!map.has(key))map.set(key,id)};
  for(const [key,row] of all){
   const kind=key.split(':')[0],old=existing.get(key),changed=planned.has(key);
   if(kind==='person'){
    if(changed&&(!/^P[0-9]{1,5}$/.test(row.person_id)||!normalize(row.display_name)||aliases.has(row.person_id)||![null,undefined,'Current','Former','Future'].includes(row.membership_status)||!['living','deceased','unknown',undefined].includes(row.life_status)))errors.push({record:key,error:'Invalid Person identity or classification'});
    if(!old&&changed)unique(names,normalize(row.display_name),key);else if(old)unique(names,normalize(row.display_name),key);
   }
   if(kind==='group'){if(changed&&(!normalize(row.name)||row.name.length>150))errors.push({record:key,error:'Invalid group name'});unique(groupNames,normalize(row.name),key)}
   if(kind==='membership'){
    if(changed&&old&&(old.group_id!==row.group_id||old.person_id!==row.person_id))errors.push({record:key,error:'Membership reassignment forbidden'});
    unique(memberships,JSON.stringify([row.group_id,row.person_id,row.position??null,row.start_date??null,row.end_date??null]),key);
   }
   if(kind==='memorial'){
    if(changed&&(row.relationship_type!=='subject'||row.review_status!=='confirmed_by_user'||!row.meldatho_id||old&&['person_id','meldatho_id','relationship_type'].some(k=>old[k]!==row[k])))errors.push({record:key,error:'Invalid memorial subject or reassignment'});
    if(row.relationship_type==='subject')unique(links,row.meldatho_id,key);
   }
   if(kind==='relationship'){
    if(changed&&(!['parent','grandparent','guardian','spouse','former_spouse','sibling','other'].includes(row.relationship_type)||row.status!=='confirmed_by_user'||old&&['person_id_1','person_id_2','relationship_type'].some(k=>old[k]!==row[k])))errors.push({record:key,error:'Invalid relationship or reassignment'});
    const inverse={child:'parent',grandchild:'grandparent',dependent:'guardian'},reverse=Object.hasOwn(inverse,row.relationship_type),type=reverse?inverse[row.relationship_type]:row.relationship_type,a=reverse?row.person_id_2:row.person_id_1,c=reverse?row.person_id_1:row.person_id_2;
    const pair=['spouse','former_spouse','sibling','other'].includes(type)?[a,c].sort():[a,c];unique(relations,JSON.stringify([type,...pair]),key);
    if(['parent','grandparent'].includes(type)&&['confirmed','confirmed_by_user'].includes(row.status)){if(!graph.has(a))graph.set(a,[]);graph.get(a).push(c)}
   }
  }
  for(const {kind,record:row} of records)if(kind==='relationship'&&['parent','grandparent'].includes(row.relationship_type)){const pending=[row.person_id_2],visited=new Set();while(pending.length){const id=pending.pop();if(id===row.person_id_1){errors.push({record:row.relationship_id,error:'Circular ancestry in package'});break}if(visited.has(id))continue;visited.add(id);pending.push(...(graph.get(id)||[]))}}
  for(const {kind,record:row,index} of records){
   const spec=specs[kind],old=existing.get(kind+':'+row[spec.id]),after={...old,...row};
   const fail=error=>errors.push({index,error});
   if(kind==='person'){
    if(!old&&!row.display_name)fail('New Person requires display name');
    for(const k of ['display_name','given_name','family_name','title'])if(after[k]!=null&&(typeof after[k]!=='string'||after[k].length>(k==='display_name'?200:100)))fail('Invalid name field: '+k);
    for(const [k,min,max] of [['birth_month',1,12],['birth_day',1,31],['birth_year',1800,new Date().getFullYear()]])if(after[k]!=null&&(!Number.isInteger(after[k])||after[k]<min||after[k]>max))fail('Invalid birthday field: '+k);
    if(after.birth_month&&after.birth_day&&after.birth_day>new Date(Date.UTC(after.birth_year||2000,after.birth_month,0)).getUTCDate())fail('Invalid birthday');
    if(after.death_date!=null&&(after.life_status!=='deceased'||typeof after.death_date!=='string'||!/^\\d{4}-\\d{2}-\\d{2}$/.test(after.death_date)||!Number.isFinite(Date.parse(after.death_date))||new Date(after.death_date).toISOString().slice(0,10)!==after.death_date||after.death_date>new Date().toISOString().slice(0,10)))fail('Invalid death date');
   }
   if(kind==='membership'){
    for(const k of ['position','notes','start_date','end_date'])if(after[k]!=null&&(typeof after[k]!=='string'||after[k].length>1000))fail('Invalid membership field: '+k);
    if(after.display_order!=null&&!Number.isSafeInteger(after.display_order))fail('Invalid display order');
   }
   if(kind==='memorial'&&![after.link_id,after.person_id,after.meldatho_id].every(v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(v)))fail('Invalid memorial identifier');
  }
  records.sort((a,c)=>a.rank-c.rank||a.index-c.index);
  return respond({ok:errors.length===0,format:'cti-consolidated-preview-v1',stage:'dependency-preflight',applyEnabled:false,summary,errors,records});
 }
 if(action==='relationship-bulk-import'&&request.method==='POST'){
  if(role!=='rabbi'||parts[2]!=='contacts')return respond({error:'Rabbi contacts access required'},403);
  if(!(await state())?.complete)return respond({error:'Import not finalized'},409);
  const b=await request.json(),row=b.record,fields=['relationship_id','person_id_1','person_id_2','relationship_type','status'];
  if(!row||typeof row!=='object'||Array.isArray(row)||Object.keys(row).some(k=>!fields.includes(k))||!['preview','apply'].includes(b.mode)||typeof row.relationship_id!=='string'||!/^[A-Za-z0-9_-]{1,100}$/.test(row.relationship_id)||!['parent','spouse','former_spouse','sibling','guardian','grandparent','other'].includes(row.relationship_type)||row.status!=='confirmed_by_user'||row.person_id_1===row.person_id_2)return respond({error:'Invalid canonical relationship'},400);
  for(const id of [row.person_id_1,row.person_id_2])if(typeof id!=='string'||!/^P[0-9]+$/.test(id)||!await db.prepare('SELECT person_id FROM persons WHERE person_id=?').bind(id).first())return respond({error:'Missing Person reference'},409);
  const before=await db.prepare('SELECT * FROM relationships WHERE relationship_id=?').bind(row.relationship_id).first();
  if(before&&fields.slice(1,4).some(k=>before[k]!==row[k]))return respond({error:'Existing relationship cannot be reassigned'},409);
  const edges=(await db.prepare('SELECT relationship_id,person_id_1,person_id_2,relationship_type,status FROM relationships WHERE relationship_id<>?').bind(row.relationship_id).all()).results;
  const inverse={child:'parent',grandchild:'grandparent',dependent:'guardian'},symmetric=['spouse','former_spouse','sibling','other'];
  const graph=new Map();
  for(const edge of edges){
   const reverse=Object.hasOwn(inverse,edge.relationship_type),type=reverse?inverse[edge.relationship_type]:edge.relationship_type,a=reverse?edge.person_id_2:edge.person_id_1,c=reverse?edge.person_id_1:edge.person_id_2;
   if(type===row.relationship_type&&((a===row.person_id_1&&c===row.person_id_2)||(symmetric.includes(type)&&a===row.person_id_2&&c===row.person_id_1)))return respond({error:'Equivalent relationship exists; reuse its ID'},409);
   if(['parent','grandparent'].includes(type)&&['confirmed','confirmed_by_user'].includes(edge.status)){if(!graph.has(a))graph.set(a,[]);graph.get(a).push(c)}
  }
  if(['parent','grandparent'].includes(row.relationship_type)){const pending=[row.person_id_2],seen=new Set();while(pending.length){const p=pending.pop();if(p===row.person_id_1)return respond({error:'Circular ancestry'},409);if(seen.has(p))continue;seen.add(p);pending.push(...(graph.get(p)||[]))}}
  const expected=JSON.stringify(before),operation=before?(before.status===row.status?'unchanged':'update'):'create';
  if(b.mode==='preview')return respond({ok:true,expected,operation,record:row});
  if(b.expected!==expected)return respond({error:'Record changed; preview again'},409);
  if(operation==='unchanged')return respond({ok:true,operation});
  const stmt=before?db.prepare('UPDATE relationships SET status=? WHERE '+Object.keys(before).map(k=>'"'+k+'" IS ?').join(' AND ')).bind(row.status,...Object.values(before)):db.prepare('INSERT INTO relationships(relationship_id,person_id_1,person_id_2,relationship_type,status) VALUES(?,?,?,?,?)').bind(...fields.map(k=>row[k]));
  const audit=db.prepare('INSERT INTO comm_audit(person_id,action,before_json,after_json,actor) SELECT ?,?,?,?,? WHERE changes()=1').bind(row.person_id_1,'relationship-bulk-import',expected,JSON.stringify({...before,...row}),role);
  const result=await db.batch([stmt,audit]);if(result[0].meta.changes!==1)return respond({error:'Concurrent change; preview again'},409);
  return respond({ok:true,operation,relationship_id:row.relationship_id});
 }
 if(action==='memorial-bulk-import'&&request.method==='POST'){
  if(role!=='rabbi'||parts[2]!=='contacts')return respond({error:'Rabbi contacts access required'},403);
  if(!(await state())?.complete)return respond({error:'Import not finalized'},409);
  const b=await request.json(),row=b.record;
  const fields=['link_id','person_id','meldatho_id','relationship_type','review_status'];
  if(!row||typeof row!=='object'||Array.isArray(row)||Object.keys(row).some(k=>!fields.includes(k))||!['preview','apply'].includes(b.mode)||!fields.slice(0,3).every(k=>typeof row[k]==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(row[k]))||row.relationship_type!=='subject'||row.review_status!=='confirmed_by_user')return respond({error:'Invalid memorial subject record'},400);
  const person=await db.prepare('SELECT person_id,life_status,membership_status FROM persons WHERE person_id=?').bind(row.person_id).first();
  if(!person||person.life_status!=='deceased'||person.membership_status==='Current')return respond({error:'Memorial subject must be a deceased non-current Person'},409);
  const before=await db.prepare('SELECT * FROM memorial_links WHERE link_id=?').bind(row.link_id).first();
  if(before&&(before.person_id!==row.person_id||before.meldatho_id!==row.meldatho_id||before.relationship_type!==row.relationship_type))return respond({error:'Existing memorial link cannot be reassigned'},409);
  if(await db.prepare("SELECT link_id FROM memorial_links WHERE meldatho_id=? AND relationship_type='subject' AND link_id<>?").bind(row.meldatho_id,row.link_id).first())return respond({error:'Memorial subject already linked; reuse existing ID'},409);
  const expected=JSON.stringify(before),operation=before?(before.review_status===row.review_status?'unchanged':'update'):'create';
  if(b.mode==='preview')return respond({ok:true,expected,operation,record:row});
  if(b.expected!==expected)return respond({error:'Record changed; preview again'},409);
  if(operation==='unchanged')return respond({ok:true,operation});
  const stmt=before?db.prepare('UPDATE memorial_links SET review_status=? WHERE '+Object.keys(before).map(k=>'"'+k+'" IS ?').join(' AND ')).bind(row.review_status,...Object.values(before)):db.prepare('INSERT INTO memorial_links(link_id,person_id,meldatho_id,relationship_type,review_status) VALUES(?,?,?,?,?)').bind(...fields.map(k=>row[k]));
  const audit=db.prepare('INSERT INTO comm_audit(person_id,action,before_json,after_json,actor) SELECT ?,?,?,?,? WHERE changes()=1').bind(row.person_id,'memorial-bulk-import',expected,JSON.stringify({...before,...row}),role);
  const result=await db.batch([stmt,audit]);
  if(result[0].meta.changes!==1)return respond({error:'Concurrent change; preview again'},409);
  return respond({ok:true,operation,link_id:row.link_id});
 }
 if(action==='group-bulk-import'&&request.method==='POST'){
  if(role!=='rabbi'||parts[2]!=='contacts')return respond({error:'Rabbi contacts access required'},403);
  if(!(await state())?.complete)return respond({error:'Import not finalized'},409);
  const b=await request.json();
  const specs={group:{table:'person_groups',id:'group_id',fields:['group_id','name']},membership:{table:'person_group_memberships',id:'membership_id',fields:['membership_id','group_id','person_id','position','notes','start_date','end_date','display_order']}};
  const spec=Object.hasOwn(specs,b.kind)?specs[b.kind]:null, row=b.record;
  if(!spec||!row||typeof row!=='object'||Array.isArray(row)||!['preview','apply'].includes(b.mode)||Object.keys(row).some(k=>!spec.fields.includes(k))||typeof row[spec.id]!=='string'||!/^[A-Za-z0-9_-]{1,80}$/.test(row[spec.id]))return respond({error:'Invalid group import record'},400);
  const cols=(await db.prepare('PRAGMA table_info('+spec.table+')').all()).results.map(c=>c.name);
  if(!spec.fields.every(k=>cols.includes(k)))return respond({error:'Groups schema migration required'},409);
  const before=await db.prepare('SELECT * FROM '+spec.table+' WHERE '+spec.id+'=?').bind(row[spec.id]).first();
  const after={...before,...row};
  if(b.kind==='group'){
   if(typeof after.name!=='string'||!after.name.trim()||after.name.length>150)return respond({error:'Invalid group name'},400);
   if(await db.prepare('SELECT group_id FROM person_groups WHERE name=? COLLATE NOCASE AND group_id<>?').bind(after.name,after.group_id).first())return respond({error:'Group name already exists'},409);
  }else{
   if(typeof after.group_id!=='string'||typeof after.person_id!=='string'||!await db.prepare('SELECT group_id FROM person_groups WHERE group_id=?').bind(after.group_id).first()||!await db.prepare('SELECT person_id FROM persons WHERE person_id=?').bind(after.person_id).first())return respond({error:'Missing group or person reference'},409);
   if(before&&(before.group_id!==after.group_id||before.person_id!==after.person_id))return respond({error:'Membership identity cannot be reassigned'},409);
   for(const k of ['position','notes','start_date','end_date'])if(after[k]!=null&&(typeof after[k]!=='string'||after[k].length>1000))return respond({error:'Invalid membership field'},400);
   if(after.display_order!=null&&!Number.isSafeInteger(after.display_order))return respond({error:'Invalid display order'},400);
   if(await db.prepare('SELECT membership_id FROM person_group_memberships WHERE group_id=? AND person_id=? AND position IS ? AND start_date IS ? AND end_date IS ? AND membership_id<>?').bind(after.group_id,after.person_id,after.position??null,after.start_date??null,after.end_date??null,after.membership_id).first())return respond({error:'Equivalent membership already exists; reuse its ID'},409);
  }
  const keys=Object.keys(row).filter(k=>k!==spec.id&&(!before||before[k]!==row[k])),expected=JSON.stringify(before),operation=before?(keys.length?'update':'unchanged'):'create';
  if(b.mode==='preview')return respond({ok:true,kind:b.kind,id:row[spec.id],expected,operation,changes:keys.map(k=>({field:k,before:before?.[k]??null,after:row[k]}))});
  if(b.expected!==expected)return respond({error:'Record changed; preview again'},409);
  if(operation==='unchanged')return respond({ok:true,operation});
  const insert=Object.keys(row);
  const stmt=before?db.prepare('UPDATE '+spec.table+' SET '+keys.map(k=>k+'=?').join(',')+' WHERE '+Object.keys(before).map(k=>'"'+k+'" IS ?').join(' AND ')).bind(...keys.map(k=>row[k]),...Object.values(before)):db.prepare('INSERT INTO '+spec.table+' ('+insert.join(',')+') VALUES ('+insert.map(()=>'?').join(',')+')').bind(...insert.map(k=>row[k]));
  const result=await stmt.run();
  if(result.meta.changes!==1)return respond({error:'Concurrent change; preview again'},409);
  return respond({ok:true,operation,kind:b.kind,id:row[spec.id]});
 }
 if(action==='person-bulk-import'&&request.method==='POST'){
  if(role!=='rabbi'||parts[2]!=='contacts')return respond({error:'Rabbi contacts access required'},403);
  if(!(await state())?.complete)return respond({error:'Import not finalized'},409);
  const b=await request.json(),id=b.person_id,patch=b.fields;
  if(typeof id!=='string'||!/^P[0-9]{1,5}$/.test(id)||!patch||typeof patch!=='object'||Array.isArray(patch)||!['preview','apply'].includes(b.mode))return respond({error:'Invalid import record'},400);
  const allowed=['display_name','given_name','family_name','title','membership_status','birth_month','birth_day','birth_year','life_status','death_date'];
  const keys=Object.keys(patch),info=(await db.prepare('PRAGMA table_info(persons)').all()).results;
  if(!keys.length||keys.some(k=>!allowed.includes(k)||!info.some(c=>c.name===k)))return respond({error:'Unsupported import field'},400);
  const before=await db.prepare('SELECT * FROM persons WHERE person_id=?').bind(id).first();
  const after={...(before||{person_id:id,identity_status:'confirmed_by_user',life_status:'unknown'}),...patch};
  for(const k of ['display_name','given_name','family_name','title'])if(after[k]!=null&&(typeof after[k]!=='string'||after[k].length>(k==='display_name'?200:100)))return respond({error:'Invalid name field'},400);
  if(!after.display_name?.trim()||![null,undefined,'Current','Former','Future'].includes(after.membership_status)||!['unknown','living','deceased'].includes(after.life_status))return respond({error:'Invalid name or classification'},400);
  for(const [k,min,max] of [['birth_month',1,12],['birth_day',1,31],['birth_year',1800,new Date().getFullYear()]])if(after[k]!=null&&(!Number.isInteger(after[k])||after[k]<min||after[k]>max))return respond({error:'Invalid birthday'},400);
  if(after.birth_month&&after.birth_day&&after.birth_day>new Date(Date.UTC(after.birth_year||2000,after.birth_month,0)).getUTCDate())return respond({error:'Invalid birthday'},400);
  if(after.death_date!=null&&(after.life_status!=='deceased'||typeof after.death_date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(after.death_date)||!Number.isFinite(Date.parse(after.death_date))||new Date(after.death_date).toISOString().slice(0,10)!==after.death_date||after.death_date>new Date().toISOString().slice(0,10)))return respond({error:'Invalid death date'},400);
  if(!before){
   if(b.create!==true)return respond({error:'Unknown ID; explicit create required'},409);
   if(await db.prepare('SELECT retired_person_id FROM person_identity_aliases WHERE retired_person_id=?').bind(id).first())return respond({error:'Retired ID'},409);
   if(await db.prepare('SELECT person_id FROM persons WHERE lower(trim(display_name))=lower(trim(?))').bind(after.display_name).first())return respond({error:'Matching name exists'},409);
  }
  const changed=keys.filter(k=>!before||before[k]!==patch[k]),expected=JSON.stringify(before);
  if(b.mode==='preview')return respond({ok:true,person_id:id,expected,changes:changed.map(k=>({field:k,before:before?.[k]??null,after:patch[k]})),operation:before?(changed.length?'update':'unchanged'):'create'});
  if(b.expected!==expected)return respond({error:'Record changed; preview again'},409);
  if(before&&!changed.length)return respond({ok:true,person_id:id,operation:'unchanged'});
  // Guard the write with the entire previously read row, including null values.
  const guard=before?Object.keys(before).map(k=>'"'+k+'" IS ?').join(' AND '):'';
  const vals=before?Object.values(before):[];
  const insertKeys=Object.keys(after);
  const statement=before?db.prepare('UPDATE persons SET '+changed.map(k=>k+'=?').join(',')+' WHERE '+guard).bind(...changed.map(k=>patch[k]),...vals):db.prepare('INSERT INTO persons ('+insertKeys.join(',')+') VALUES ('+insertKeys.map(()=>'?').join(',')+')').bind(...insertKeys.map(k=>after[k]));
  const audit=db.prepare('INSERT INTO comm_audit(person_id,action,before_json,after_json,actor) SELECT ?,?,?,?,? WHERE changes()=1').bind(id,'person-bulk-import',expected,JSON.stringify(after),role);
  const statements=[statement,audit];
  if(changed.includes('life_status')||!before){
   statements.push(db.prepare('INSERT INTO comm_person_status(person_id,life_status) SELECT ?,? WHERE changes()=1 AND EXISTS (SELECT 1 FROM persons WHERE person_id=? AND life_status IS ?) ON CONFLICT(person_id) DO UPDATE SET life_status=excluded.life_status,updated_at=CURRENT_TIMESTAMP').bind(id,after.life_status,id,after.life_status));
   if(after.life_status==='deceased'&&await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='person_directory_preferences'").first())statements.push(db.prepare("UPDATE person_directory_preferences SET opted_in=0,consent_at=NULL WHERE changes()=1 AND person_id=? AND EXISTS (SELECT 1 FROM persons WHERE person_id=? AND life_status='deceased')").bind(id,id));
  }
  const result=await db.batch(statements);
  if(result[0].meta.changes!==1)return respond({error:'Concurrent change; preview again'},409);
  return respond({ok:true,person_id:id,operation:before?'update':'create'});
 }
 if(action==='replacement-preview'&&request.method==='POST'){
  if(!(await state())?.complete)return respond({error:'Import not finalized'},409);
  const raw=await request.text();if(raw.length>25000000)return respond({error:'Export too large'},413);
  const p=JSON.parse(raw);
  if(p.format!=='cti-database-export-v1'||p.database!==parts[2]||!Array.isArray(p.data)||!p.counts)return respond({error:'Invalid export'},400);
  const inventory=(await db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all()).results.map(x=>x.name).filter(n=>/^[A-Za-z][A-Za-z0-9_]*$/.test(n)&&!n.startsWith('sqlite_'));
  const names=p.data.map(t=>t.name);
  if(JSON.stringify([...names].sort())!==JSON.stringify(inventory))return respond({error:'Table inventory differs from production'},409);
  const tables=[];let total=0;
  for(const t of p.data){
   const info=(await db.prepare('PRAGMA table_info("'+t.name+'")').all()).results;
   const columns=info.map(c=>c.name);
   if(JSON.stringify(t.columns)!==JSON.stringify(columns)||!Array.isArray(t.rows)||t.rows.length!==p.counts[t.name]||t.rows.some(r=>!Array.isArray(r)||r.length!==columns.length||r.some(v=>v!==null&&typeof v!=='string'&&!(typeof v==='number'&&Number.isFinite(v)))))return respond({error:'Invalid columns or rows: '+t.name},400);
   const pk=info.filter(c=>c.pk).sort((a,b)=>a.pk-b.pk).map(c=>columns.indexOf(c.name)),keys=new Set();
   for(const row of t.rows){if(pk.length){const key=JSON.stringify(pk.map(i=>row[i]));if(keys.has(key)||pk.some(i=>row[i]===null))return respond({error:'Duplicate or missing primary key: '+t.name},400);keys.add(key)}}
   const live=(await db.prepare('SELECT COUNT(*) AS n FROM "'+t.name+'"').first()).n;
   tables.push({name:t.name,live,uploaded:t.rows.length});total+=t.rows.length;
  }
  if(total!==p.totalRows)return respond({error:'Total row count differs'},400);
  // Validate references against the uploaded dataset, never against live rows.
  // SQLite affinity and collation can make differently represented values equal;
  // this conservative preview requires exact exported key representations.
  const uploaded=new Map(p.data.map(t=>[t.name,t]));
  let foreignKeysChecked=0;
  for(const t of p.data){
   const refs=(await db.prepare('PRAGMA foreign_key_list("'+t.name+'")').all()).results;
   const groups=new Map();
   for(const f of refs){if(!groups.has(f.id))groups.set(f.id,[]);groups.get(f.id).push(f)}
   for(const group of groups.values()){
    group.sort((a,b)=>a.seq-b.seq);
    const parent=uploaded.get(group[0].table);
    if(!parent)return respond({error:'Missing referenced table: '+group[0].table},400);
    const parentInfo=(await db.prepare('PRAGMA table_info("'+parent.name+'")').all()).results;
    const primary=parentInfo.filter(c=>c.pk).sort((a,b)=>a.pk-b.pk).map(c=>c.name);
    const from=group.map(f=>t.columns.indexOf(f.from));
    const to=group.map((f,i)=>parent.columns.indexOf(f.to||primary[i]));
    if([...from,...to].some(i=>i<0))return respond({error:'Unresolved foreign key: '+t.name},400);
    const keys=new Set(parent.rows.map(row=>JSON.stringify(to.map(i=>row[i]))));
    for(const row of t.rows){
     const values=from.map(i=>row[i]);
     if(values.some(v=>v===null))continue;
     foreignKeysChecked++;
     if(!keys.has(JSON.stringify(values)))return respond({error:'Unmatched foreign key: '+t.name+' -> '+parent.name},400);
    }
   }
  }

  return respond({ok:true,readOnly:true,replacementEnabled:false,total,tables,digest:await dbDigest(p.data),foreignKeysChecked,warning:'Preview validates inventory, columns, primary keys and exact foreign-key representations. Atomic replacement is not enabled.'});
 }
 if(action==='intake-retirement-audit'&&request.method==='GET'){
  if(!(await state())?.complete)return respond({error:'Import not finalized'},409);
  const candidates='newsletter_issues newsletter_pages intake_rows newsletter_blocks newsletter_mentions reconciliation_candidates newsletter_calendar_entries calendar_identity_matches contact_identity_candidates proposed_calendar_matches tiered_calendar_matches newsletter_birthday_evidence'.split(' ');
  const schema=(await db.prepare("SELECT type,name,sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY type,name").all()).results;
  const tables=schema.filter(x=>x.type==='table'&&/^[A-Za-z][A-Za-z0-9_]*$/.test(x.name));
  const inventory=[],dependencies=[];
  for(const t of tables){
   const refs=(await db.prepare('PRAGMA foreign_key_list("'+t.name+'")').all()).results;
   if(candidates.includes(t.name))inventory.push({name:t.name,count:(await db.prepare('SELECT COUNT(*) AS n FROM "'+t.name+'"').first()).n,sql:t.sql});
   for(const f of refs)if(candidates.includes(f.table))dependencies.push({from:t.name,to:f.table,column:f.from,retained:!candidates.includes(t.name)});
  }
  const objects=schema.filter(x=>['view','trigger'].includes(x.type)&&candidates.some(n=>new RegExp('\\b'+n+'\\b','i').test(x.sql)));
  return respond({ok:true,format:'cti-intake-retirement-audit-v1',readOnly:true,inventory,dependencies,objects,total:inventory.reduce((n,t)=>n+t.count,0),deletionEnabled:false});
 }
 if(action==='export'&&request.method==='GET'){
  const s=await state();if(!s?.complete)return respond({error:'Import not finalized'},409);
  const q=new URL(request.url).searchParams,table=q.get('table');
  const extras=(await db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all()).results.map(x=>x.name).filter(n=>!config.tables.includes(n)&&/^[A-Za-z][A-Za-z0-9_]*$/.test(n)&&!n.startsWith('sqlite_'));const exportTables=[...config.tables,...extras];
  if(!table){const manifest=JSON.parse(s.manifest);const schema=(await db.prepare("SELECT type,name,sql FROM sqlite_master WHERE sql IS NOT NULL AND type IN ('table','index','trigger','view') ORDER BY type,name").all()).results.filter(x=>!x.name.startsWith('_cf_')&&!x.name.startsWith('sqlite_'));return respond({ok:true,format:'cti-database-export-v1',database:parts[2],packageId:s.package_id,tables:[...manifest.tables,...extras.map(name=>({name}))],counts:Object.fromEntries(await Promise.all(exportTables.map(async name=>[name,(await db.prepare('SELECT COUNT(*) AS n FROM "'+name+'"').first()).n]))),schema,importState:{completedAt:s.completed_at,total:s.total}})}
  if(!exportTables.includes(table))return respond({error:'Unknown table'},400);
  const offset=Number(q.get('offset')||0);if(!Number.isSafeInteger(offset)||offset<0)return respond({error:'Invalid offset'},400);
  const info=(await db.prepare('PRAGMA table_info("'+table+'")').all()).results;
  const columns=info.map(c=>c.name),pk=info.filter(c=>c.pk).sort((a,b)=>a.pk-b.pk).map(c=>'"'+c.name+'"');
  const order=pk.length?pk.join(','):'rowid';
  const limit=Number(q.get('limit')||20);if(!Number.isSafeInteger(limit)||limit<1||limit>200)return respond({error:'Invalid export page size'},400);
  const rows=(await db.prepare('SELECT * FROM "'+table+'" ORDER BY '+order+' LIMIT ? OFFSET ?').bind(limit,offset).all()).results;
  return respond({ok:true,table,columns,offset,rows:rows.map(r=>columns.map(c=>r[c])),next:rows.length===limit?offset+limit:null});
 }
 if(request.method!=='POST')return respond({error:'Method not allowed'},405);
 if(Number(request.headers.get('content-length')||0)>300000)return respond({error:'Batch too large'},413);
 const raw=await request.text();if(raw.length>300000)return respond({error:'Batch too large'},413);const b=JSON.parse(raw);
 if(action==='initialize'){
  if(!Array.isArray(b.schema)||await dbDigest(b.schema)!==config.schemaHash)return respond({error:'Unapproved schema'},400);
  if(!Array.isArray(b.tables)||b.tables.length!==config.tables.length||b.tables.some((t,i)=>t.name!==config.tables[i]||!Number.isSafeInteger(t.count)||t.count<0||!Array.isArray(t.columns)||t.columns.some(c=>typeof c!=='string'||!/^\w+$/.test(c))))return respond({error:'Invalid manifest'},400);
  if(!Array.isArray(b.hashes)||!b.hashes.length||b.hashes.length>1000||b.hashes.some(h=>typeof h!=='string'||! /^[a-f0-9]{64}$/.test(h)))return respond({error:'Invalid batch manifest'},400);
  const packageId=await dbDigest([b.tables,b.hashes]);const old=await state();if(old)return old.package_id===packageId?respond({ok:true,next:old.next,complete:!!old.complete}):respond({error:'A different import already exists; no overwrite allowed'},409);
  const existing=await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'").all();if(existing.results.length)return respond({error:'Database is not empty'},409);
  await db.batch([...b.schema.map(s=>db.prepare(s)),db.prepare('CREATE TABLE _cti_import (id INTEGER PRIMARY KEY CHECK(id=1),package_id TEXT NOT NULL,manifest TEXT NOT NULL,next INTEGER NOT NULL,total INTEGER NOT NULL,complete INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL,completed_at TEXT)'),db.prepare('CREATE TABLE _cti_import_receipts (batch_no INTEGER PRIMARY KEY, digest TEXT NOT NULL, imported_at TEXT NOT NULL)'),db.prepare('INSERT INTO _cti_import(id,package_id,manifest,next,total,created_at) VALUES(1,?,?,0,?,?)').bind(packageId,JSON.stringify({tables:b.tables,hashes:b.hashes}),b.hashes.length,new Date().toISOString())]);
  return respond({ok:true,next:0,packageId});
 }
 const s=await state();if(!s)return respond({error:'Initialize first'},409);if(s.complete)return respond({error:'Import already finalized'},409);
 const manifest=JSON.parse(s.manifest);
 if(action==='batch'){
  if(!Number.isInteger(b.index)||b.index<0||b.index>=s.total||!b.batch||await dbDigest(b.batch)!==manifest.hashes[b.index])return respond({error:'Batch digest mismatch'},400);
  if(b.index<s.next)return respond({ok:true,next:s.next});if(b.index!==s.next)return respond({error:'Batch out of sequence'},409);
  const t=manifest.tables.find(t=>t.name===b.batch.table);const rows=b.batch.rows;
  if(!t||!Array.isArray(rows)||!rows.length||rows.length>20||rows.some(r=>!Array.isArray(r)||r.length!==t.columns.length||r.some(v=>v!==null&&typeof v!=='string'&&!(typeof v==='number'&&Number.isFinite(v)))))return respond({error:'Invalid rows'},400);
  const columns=(await db.prepare('PRAGMA table_info("'+t.name+'")').all()).results.map(x=>x.name);
  if(JSON.stringify(columns)!==JSON.stringify(t.columns))return respond({error:'Column mismatch'},400);
  const sql='INSERT INTO "'+t.name+'" ('+columns.map(c=>'"'+c+'"').join(',')+') VALUES ('+columns.map(()=>'?').join(',')+')';
  await db.batch([db.prepare('INSERT INTO _cti_import_receipts VALUES (?,?,?)').bind(b.index,manifest.hashes[b.index],new Date().toISOString()),...rows.map(r=>db.prepare(sql).bind(...r)),db.prepare('UPDATE _cti_import SET next=next+1 WHERE id=1 AND next=?').bind(b.index)]);
  return respond({ok:true,next:b.index+1});
 }
 if(action==='finalize'){
  if(s.next!==s.total)return respond({error:'Import incomplete'},409);const actual=await counts();
  if(manifest.tables.some(t=>actual[t.name]!==t.count))return respond({error:'Record counts differ',counts:actual},409);
  const fk=await db.prepare('PRAGMA foreign_key_check').all();if(fk.results.length)return respond({error:'Foreign key violations'},409);
  await db.prepare('UPDATE _cti_import SET complete=1,completed_at=? WHERE id=1').bind(new Date().toISOString()).run();return respond({ok:true,complete:true,counts:actual});
 }
 return respond({error:'Unknown operation'},404);
}

// Campaign processor is intentionally hard-locked until controlled delivery verification.
async function processEmailCampaigns(env){
 const enabled=false;
 if(!enabled||env.EMAIL_ENABLED!=='true'||env.CTI_CAMPAIGN_QUEUE_ENABLED!=='true')return {status:'locked'};
 const db=env.CTI_V2_DB;
 if(!db||!env.RESEND_API_KEY||!env.CTI_MAILING_LISTS)throw Error('Campaign dependencies unavailable');
 const campaign=await db.prepare("SELECT * FROM comm_email_campaigns WHERE status='queued' ORDER BY created_at,campaign_key LIMIT 1").first();
 if(!campaign)return {status:'idle'};
 const claim=await db.prepare("UPDATE comm_email_campaigns SET status='processing' WHERE campaign_key=? AND status='queued'").bind(campaign.campaign_key).run();
 if(claim.meta?.changes!==1)return {status:'busy'};
 const pause=()=>db.prepare("UPDATE comm_email_campaigns SET status='paused' WHERE campaign_key=? AND status='processing'").bind(campaign.campaign_key).run();
 try{
  const payload=JSON.parse(campaign.payload_json);
  if(payload.attachments){
   payload.attachments=await Promise.all(payload.attachments.map(async (file,index)=>{
    if(typeof file.content==='string')return file;
    const rows=(await db.prepare("SELECT chunk_index,content FROM comm_email_attachment_chunks WHERE campaign_key=? AND attachment_index=? ORDER BY chunk_index").bind(campaign.campaign_key,index).all()).results;
    if(rows.length!==file.chunkCount||rows.some((row,i)=>row.chunk_index!==i))throw Error('Campaign attachment incomplete');
    const content=rows.map(row=>row.content).join('');
    if(await dbDigest(content)!==file.contentDigest)throw Error('Campaign attachment integrity check failed');
    const {chunkCount,contentDigest,...metadata}=file;
    return {...metadata,content};
   }));
  }
  const eligible=new Set((await v2GroupRecipients(db,env,campaign.category)).result.filter(x=>x.eligible).map(x=>x.email));
  const rows=(await db.prepare("SELECT delivery_id,recipient FROM comm_delivery_history WHERE occurrence_key=? AND status='pending' ORDER BY delivery_id LIMIT 10").bind(campaign.campaign_key).all()).results;
  for(const row of rows){
   if(!eligible.has(row.recipient)||await env.CTI_MAILING_LISTS.get('unsubscribed:'+row.recipient)){await pause();return {status:'paused',reason:'Recipient eligibility changed'};}
   // Reserve uncertain before the external side effect. Interrupted work is never automatically retried.
   const reservation=await db.prepare("UPDATE comm_delivery_history SET status='uncertain' WHERE delivery_id=? AND status='pending'").bind(row.delivery_id).run();
   if(reservation.meta?.changes!==1){await pause();return {status:'paused'};}
   const hash=await dbDigest(row.recipient);
   const response=await sendResend(env,{method:'POST',headers:{authorization:'Bearer '+env.RESEND_API_KEY,'content-type':'application/json','Idempotency-Key':'cti-'+campaign.campaign_key.slice(6)+'-'+hash},body:JSON.stringify({...payload,to:[row.recipient]})});
   if(!response.ok){if(response.status<500&&response.status!==429)await db.prepare("UPDATE comm_delivery_history SET status='failed' WHERE delivery_id=?").bind(row.delivery_id).run();await pause();return {status:'paused'};}
   const receipt=await response.json();
   if(typeof receipt.id!=='string'||!receipt.id){await pause();return {status:'paused'};}
   await db.prepare("UPDATE comm_delivery_history SET status='sent',provider_id=? WHERE delivery_id=? AND status='uncertain'").bind(receipt.id,row.delivery_id).run();
  }
  const remaining=await db.prepare("SELECT COUNT(*) AS n FROM comm_delivery_history WHERE occurrence_key=? AND status='pending'").bind(campaign.campaign_key).first();
  const status=remaining.n?'queued':'complete';
  await db.prepare("UPDATE comm_email_campaigns SET status=? WHERE campaign_key=? AND status='processing'").bind(status,campaign.campaign_key).run();
  return {status};
 }catch(e){await pause();throw e;}
}
export default {async scheduled(event,env,ctx){if(env.CTI_CAMPAIGN_QUEUE_ENABLED==='true')ctx.waitUntil(processEmailCampaigns(env).catch(e=>console.error('Campaign processor failed',e.message)));if(env.TORAH_SCHEDULED_ENABLED==='true')ctx.waitUntil(torahRunQueue(env).catch(e=>console.error('Reader scheduler',e.message)));if(env.SCHEDULED_ENABLED==='true'&&env.EMAIL_ENABLED==='true')ctx.waitUntil(sendMeldathoReminders(env).then(result=>console.log('Meldatho reminders',JSON.stringify(result))).catch(error=>console.error('Meldatho reminder run failed',error.message)))},async fetch(request,env){const ORIGIN=siteOrigin(env);if(!ORIGIN)return json({error:'Site origin not configured'},503);const ALLOWED_ORIGIN=new URL(ORIGIN).origin;const origin=request.headers.get('origin');const headers={'access-control-allow-origin':ALLOWED_ORIGIN,'access-control-allow-methods':'GET, POST, OPTIONS','access-control-allow-headers':'Authorization, Content-Type','vary':'Origin'};if(request.method==='OPTIONS')return new Response(null,{status:204,headers});if(origin&&origin!==ALLOWED_ORIGIN)return json({error:'Origin not allowed'},403,headers);const url=new URL(request.url);const respond=(o,s=200)=>json(o,s,headers);try{
if(url.pathname.startsWith('/v2/persons/')){const action=url.pathname.split('/')[3];if(['people','person'].includes(action)&&request.method==='GET')return await v2PersonRead(request,env,respond,action);return await v2PersonWrite(request,env,respond,action);}
if(url.pathname==='/v2-communications-retirement-audit'&&request.method==='GET'){
  if(await verify(request,env)!=='rabbi')return respond({error:'Rabbi access required'},403);
  if(!env.CTI_CONTACTS_DB||!env.CTI_V2_DB)return respond({error:'Both databases required'},503);
  const tables=['comm_preferences','comm_delivery_history','comm_provider_outcomes','comm_email_campaigns','comm_email_attachment_chunks','email_verification','comm_audit','person_groups','person_group_memberships','person_associates'];
  const inspect=async(db,table)=>{
    if(!await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").bind(table).first())return {exists:false};
    const columns=(await db.prepare('PRAGMA table_info('+table+')').all()).results.map(c=>({name:c.name,type:c.type,required:c.notnull,pk:c.pk}));
    const count=(await db.prepare('SELECT COUNT(*) AS n FROM '+table).first()).n;
    return {exists:true,columns,count};
  };
  const inventory=[];
  for(const table of tables){
    const v1=await inspect(env.CTI_CONTACTS_DB,table),v2=await inspect(env.CTI_V2_DB,table);
    inventory.push({table,v1,v2});
  }
  return respond({ok:true,readOnly:true,inventory,deliveryEnabled:false});
}
if(url.pathname==='/v2-suppression-migration'&&request.method==='POST'){
  if(await verify(request,env)!=='rabbi')return respond({error:'Rabbi access required'},403);
  const db=env.CTI_V2_DB,kv=env.CTI_MAILING_LISTS;
  if(!db||!kv)return respond({error:'Migration dependencies unavailable'},503);
  const b=await request.json();
  if(b.confirm!==true)return respond({error:'Confirmation required'},400);
  await db.prepare("CREATE TABLE IF NOT EXISTS comm_address_suppression (email TEXT PRIMARY KEY, reason TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)").run();
  const page=await kv.list({prefix:'unsubscribed:',limit:100,...(b.cursor?{cursor:b.cursor}:{})});
  const emails=[...new Set(page.keys.map(k=>k.name.slice(13).trim().toLowerCase()))];
  if(emails.length)await db.batch(emails.map(email=>db.prepare("INSERT OR IGNORE INTO comm_address_suppression(email,reason) VALUES(?,'unsubscribe')").bind(email)));
  for(const email of emails)if(!await db.prepare('SELECT 1 FROM comm_address_suppression WHERE email=?').bind(email).first())throw Error('Suppression verification failed');
  return respond({ok:true,verified:emails.length,complete:page.list_complete,cursor:page.list_complete?null:page.cursor});
}
if(url.pathname.startsWith('/database/')){try{return await databaseManagement(request,env,respond)}catch{return respond({error:'Database operation failed; check status before retrying'},400)}}
if(url.pathname==='/v2/person-memorial'){
const role=await verify(request,env);
if(!role)return respond({error:'Unauthorized'},401);
if(!['rabbi','secretary'].includes(role))return respond({error:'Forbidden'},403);
const db=env.CTI_V2_DB;
const id=url.searchParams.get('id');
const fields=['hebrew_given_name','hebrew_death_day','hebrew_death_month','hebrew_death_year','biography','memorial_active'];
if(request.method==='GET'&&!id){
  const {results}=await db.prepare("SELECT person_id,display_name,life_status FROM persons ORDER BY display_name").all();
  return respond({people:results});
}
if(!/^P[0-9]+$/.test(id||''))return respond({error:'Invalid Person ID'},400);
const read=()=>db.prepare('SELECT person_id,display_name,life_status,'+fields.join(',')+' FROM persons WHERE person_id=?').bind(id).first();
const before=await read();if(!before)return respond({error:'Person not found'},404);
if(request.method==='GET')return respond({person:before});
if(request.method!=='POST')return respond({error:'Method not allowed'},405);
const b=await request.json().catch(()=>null);
if(!b||JSON.stringify(b.expected)!==JSON.stringify(before))return respond({error:'Reload the Person before saving'},409);
const v=b.values;
if(!v||typeof v.hebrew_given_name!=='string'||v.hebrew_given_name.length>200||typeof v.biography!=='string'||v.biography.length>50000||![0,1].includes(v.memorial_active)||v.memorial_active&&before.life_status!=='deceased')return respond({error:'Invalid memorial fields'},400);
if(v.hebrew_death_day!==null&&(!Number.isInteger(v.hebrew_death_day)||v.hebrew_death_day<1||v.hebrew_death_day>30))return respond({error:'Invalid Hebrew day'},400);
if(v.hebrew_death_year!==null&&(!Number.isInteger(v.hebrew_death_year)||v.hebrew_death_year<1||v.hebrew_death_year>9999))return respond({error:'Invalid Hebrew year'},400);
if(v.hebrew_death_month!==null&&!['Tishrei','Cheshvan','Kislev','Tevet','Shevat','Adar','Adar I','Adar II','Nisan','Iyar','Sivan','Tammuz','Av','Elul'].includes(v.hebrew_death_month))return respond({error:'Invalid Hebrew month'},400);
const result=await db.prepare('UPDATE persons SET '+fields.map(k=>k+'=?').join(',')+' WHERE person_id=? AND '+fields.map(k=>k+' IS ?').join(' AND ')+' AND life_status IS ?').bind(...fields.map(k=>v[k]),id,...fields.map(k=>before[k]),before.life_status).run();
if(result.meta.changes!==1)return respond({error:'Person changed; reload before saving'},409);
return respond({person:await read()});
}
if(url.pathname==='/public/leadership'&&request.method==='GET'){
const {results}=await env.CTI_V2_DB.prepare("SELECT p.person_id AS id,p.display_name AS name,p.life_status AS lifeStatus,CASE WHEN p.life_status='living' THEN p.public_biography ELSE NULL END AS biography,p.public_portrait AS photo,g.name AS category,m.position AS role,m.start_date AS startDate,m.end_date AS endDate,m.display_order AS displayOrder FROM persons p JOIN person_group_memberships m ON p.person_id=m.person_id JOIN person_groups g ON g.group_id=m.group_id WHERE g.name IN ('Board','Founders','Presidents','Historical Leadership','Rabbinic Leadership') AND (g.name!='Board' OR (p.life_status='living' AND (m.end_date IS NULL OR m.end_date>=date('now')))) ORDER BY m.display_order,p.person_id").all();
return respond({leaders:results});}
if(url.pathname==='/public/meldathos'&&request.method==='GET'){
const {results}=await env.CTI_V2_DB.prepare("SELECT person_id AS id,display_name AS englishName,hebrew_given_name AS hebrewName,hebrew_death_day AS hebrewDay,hebrew_death_month AS hebrewMonth,hebrew_death_year AS hebrewYearOfDeath,death_date AS dateOfDeath,public_portrait AS portrait,memorial_photo AS memorialPhoto FROM persons WHERE life_status='deceased' AND memorial_active=1 ORDER BY display_name").all();
return respond({people:results.map(({portrait,memorialPhoto,...p})=>({...p,approved:true,photo:[portrait,memorialPhoto].find(v=>typeof v==='string'&&/^assets\/[a-zA-Z0-9_./ -]+\.(jpg|jpeg|png|webp)$/i.test(v)&&!v.includes('..'))||null}))});}
if(url.pathname==='/health')return respond({ok:true,service:'CTI administration API'});
if(url.pathname==='/congregation/zoom'&&request.method==='POST'){
 const body=await request.json().catch(()=>null);
 if(!body||typeof body.password!=='string'||!body.password||body.password.length>256)return respond({error:'Enter the congregation password.'},400);
 if(!env.CONGREGATION_PASSWORD||!env.CTI_PRIVATE_SETTINGS)return respond({error:'Congregation access is not configured.'},503);
 if(!(await passwordCheck(body.password,env.CONGREGATION_PASSWORD)))return respond({error:'Incorrect congregation password.'},401);
 const settings=await env.CTI_PRIVATE_SETTINGS.get('congregation:zoom','json');
 const link=settings?.url||'';
 return link?respond({ok:true,configured:true,url:link}):respond({ok:true,configured:false,message:'Zoom link coming soon'});
}
if(['/email-templates','/rabbinical-email-templates'].includes(url.pathname)){
 const role=await verify(request,env),rabbi=url.pathname==='/rabbinical-email-templates';
 if(!role)return respond({error:'Unauthorized'},401);
 if(rabbi?role!=='rabbi':!['rabbi','secretary'].includes(role))return respond({error:'Forbidden'},403);
 const path=rabbi?'templates/email/rabbinical.json':'templates/email/index.json',file=await gh(env,path);
 const catalog=JSON.parse(new TextDecoder().decode(un64(file.content.replace(/\s/g,''))));
 if(request.method==='GET')return respond({catalog,sha:file.sha,installed:true});
 if(request.method!=='POST')return respond({error:'Method not allowed'},405);
 const b=await request.json().catch(()=>null);
 if(!b||b.confirm!==true||b.sha!==file.sha)return respond({error:'Reload templates before saving changes'},409);
 const {id,label,subject,heading,message,greeting}=b;
 if(typeof id!=='string'||!/^[a-z][a-z0-9-]{0,59}$/.test(id)||['constructor','prototype'].includes(id))return respond({error:'Invalid template ID'},400);
 if(b.action==='delete'){
  if(!id.startsWith('custom-')||!Object.hasOwn(catalog.templates,id))return respond({error:'Only user-created templates may be deleted'},400);
  delete catalog.templates[id];
 }else{
  if(!Object.hasOwn(catalog.templates,id)&&!/^custom-[a-f0-9-]{36}$/.test(id))return respond({error:'Invalid new template ID'},400);
  if(typeof label!=='string'||!label.trim()||label.length>100||typeof subject!=='string'||!subject.trim()||subject.length>200||typeof heading!=='string'||heading.length>180||typeof message!=='string'||message.length>5000)return respond({error:'Invalid template'},400);
  if(greeting!==undefined&&(typeof greeting!=='string'||greeting.length>240))return respond({error:'Invalid closing greeting'},400);
  catalog.templates[id]={label:label.trim(),subject,heading,message,greeting:greeting??catalog.templates[id]?.greeting??''};
 }
 await save(env,path,JSON.stringify(catalog,null,2)+'\n',file.sha,'Update reusable email templates');
 return respond({ok:true});
}
if(url.pathname==='/settings/automatic-communications'){
 const role=await verify(request,env);
 if(!role)return respond({error:'Unauthorized'},401);
 if(!['rabbi','secretary'].includes(role))return respond({error:'Forbidden'},403);
 if(!env.CTI_PRIVATE_SETTINGS)return respond({error:'Private settings unavailable'},503);
 const key='communications:automatic',ids=['birthday','anniversary','meldatho'];
 const stored=await env.CTI_PRIVATE_SETTINGS.get(key,'json');
 const settings=Object.fromEntries(ids.map(id=>[id,stored?.[id]===true]));
 if(request.method==='GET')return respond({settings,deliveryEnabled:false,activationAvailable:false});
 if(request.method!=='POST')return respond({error:'Method not allowed'},405);
 const body=await request.json().catch(()=>null);
 if(!body||!ids.includes(body.id)||body.enabled!==false)return respond({error:'Activation is locked until delivery verification is complete'},400);
 settings[body.id]=false;
 await env.CTI_PRIVATE_SETTINGS.put(key,JSON.stringify({...settings,updatedAt:new Date().toISOString(),updatedBy:role}));
 return respond({settings,deliveryEnabled:false,activationAvailable:false});
}
if(url.pathname==='/settings/congregation/zoom'){
 const role=await verify(request,env);
 if(!role)return respond({error:'Unauthorized'},401);
 if(!['rabbi','secretary'].includes(role))return respond({error:'Forbidden'},403);
 if(!env.CTI_PRIVATE_SETTINGS)return respond({error:'Private settings unavailable'},503);
 const key='congregation:zoom';
 if(request.method==='GET')return respond({ok:true,settings:await env.CTI_PRIVATE_SETTINGS.get(key,'json')||{url:''}});
 if(request.method==='POST'){
  const body=await request.json().catch(()=>null);
  if(!body||typeof body.url!=='string'||body.url.length>2048)return respond({error:'Invalid Zoom URL'},400);
  const link=body.url.trim();
  if(link){try{const target=new URL(link);if(target.protocol!=='https:'||!/(^|\.)zoom\.us$/.test(target.hostname)||target.username||target.password||target.port)throw Error('Invalid URL')}catch{return respond({error:'Enter a valid HTTPS Zoom URL'},400)}}
  const previous=await env.CTI_PRIVATE_SETTINGS.get(key,'json')||{};
  const passcode=body.passcode??(previous.url===link?previous.passcode:'')??'';
  if(typeof passcode!=='string'||passcode.length>64||/[\r\n]/.test(passcode))return respond({error:'Invalid meeting details'},400);
  const meetingId=link?new URL(link).pathname.match(/\/(?:j|my\/)?\/?(\d{9,11})(?:\/|$)/)?.[1]||'':'';
  if(link&&!meetingId)return respond({error:'Use a Zoom meeting link containing the numeric meeting ID'},400);
  const settings={url:link,meetingId:link?meetingId:'',passcode:link?passcode:'',updatedAt:new Date().toISOString(),updatedBy:role};
  await env.CTI_PRIVATE_SETTINGS.put(key,JSON.stringify(settings));
  return respond({ok:true,settings});
 }
 return respond({error:'Method not allowed'},405);
}

if(url.pathname==='/login'&&request.method==='POST'){const body=await request.json();if(typeof body.password!=='string'||body.password.length>256)return respond({error:'Invalid password'},400);let role=null;if(await passwordCheck(body.password,env.ADMIN_PASSWORD))role='rabbi';else if(await passwordCheck(body.password,env.SECRETARY_PASSWORD))role='secretary';else if(await passwordCheck(body.password,env.BOARD_PASSWORD))role='board';else if(await passwordCheck(body.password,env.MELDADOS_PASSWORD))role='congregant';if(!role)return respond({error:'Incorrect password'},401);if(!env.SESSION_SECRET)return respond({error:'Server session secret is not configured'},503);const session=await issue(role,env.SESSION_SECRET);
 return respond({token:session,role,expiresIn:28800})}

const subs=env.CTI_MELDATHO_SUBSCRIPTIONS;
const site=ORIGIN;
const sendMail=async(to,subject,body)=>{
 if(!env.RESEND_API_KEY||!env.CTI_MELDATHO_EMAIL_FROM)throw Error('Reminder email service is not configured');
 const response=await sendResend(env,{method:'POST',headers:{authorization:'Bearer '+env.RESEND_API_KEY,'content-type':'application/json'},body:JSON.stringify({from:env.CTI_MELDATHO_EMAIL_FROM,to:[to],subject,text:body})});
 if(!response.ok)throw Error('Unable to send confirmation email');
};
const token=()=>crypto.randomUUID()+crypto.randomUUID();
const subKey=async(email)=>'subscriber:'+b64(new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(email))));
const serviceMonths=new Set(['Tishrei','Cheshvan','Kislev','Tevet','Shevat','Adar','Nisan','Iyar','Sivan','Tammuz','Av','Elul']);
const validMonths=value=>Array.isArray(value)&&value.length<=12&&value.every(m=>typeof m==='string'&&serviceMonths.has(m))&&new Set(value).size===value.length;
if(url.pathname==='/meldathos/subscribe'&&request.method==='POST'){
 if(!subs)return respond({error:'Subscriptions are not configured yet'},503);
 const b=await request.json(),email=String(b.email||'').trim().toLowerCase(),name=String(b.name||'').trim();
 if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254||!name||name.length>120||b.consent!==true||!Array.isArray(b.memorialIds)||b.memorialIds.length>500||!validMonths(b.serviceMonths||[])||(!b.memorialIds.length&&!(b.serviceMonths||[]).length))return respond({error:'Please provide your name, valid email, and selected memorials'},400);
 const ids=[...new Set(b.memorialIds)];
 if(ids.length!==b.memorialIds.length||ids.some(id=>typeof id!=='string'||id.length>150))return respond({error:'Invalid memorial selection'},400);
 const file=await gh(env,'content/meldados.json');
 const people=JSON.parse(new TextDecoder().decode(un64(file.content.replace(/\s/g,'')))).people||[];
 const valid=new Set(people.filter(p=>['approved','published','stub'].includes(p.reviewStatus)).map(p=>p.id));
 if(ids.some(id=>!valid.has(id)))return respond({error:'A selected memorial is unavailable'},400);
 const confirmation=token(),key=await subKey(email);
 await subs.put('pending:'+confirmation,JSON.stringify({email,name,ids,serviceMonths:b.serviceMonths||[],key}),{expirationTtl:86400});
 try{await sendMail(email,'Confirm your CTI Meldatho reminders','Please confirm your Meldatho reminder selections by opening this link within 24 hours:\n\n'+site+'/subscribe-meldados.html?confirm='+encodeURIComponent(confirmation)+'\n\nIf you did not request this, ignore this email.')}catch(e){await subs.delete('pending:'+confirmation);throw e}
 return respond({ok:true});
}
if(url.pathname==='/meldathos/confirm'&&request.method==='POST'){
 if(!subs)return respond({error:'Subscriptions are not configured'},503);
 const b=await request.json(),confirmation=String(b.token||'');
 if(!/^[a-f0-9-]{72}$/.test(confirmation))return respond({error:'Invalid confirmation link'},400);
 const pending=await subs.get('pending:'+confirmation,'json');
 if(!pending)return respond({error:'Confirmation expired or already used'},410);
 const previous=await subs.get(pending.key,'json');
 const manage=previous?.manageToken||token();
 await subs.put(pending.key,JSON.stringify({email:pending.email,name:pending.name,ids:pending.ids,serviceMonths:pending.serviceMonths||[],manageToken:manage,confirmedAt:new Date().toISOString()}));
 await subs.put('manage:'+manage,pending.key);
 await subs.delete('pending:'+confirmation);
 await sendMail(pending.email,'Your CTI Meldatho reminders are confirmed','Your reminders are active. You will receive a candle-lighting reminder eight days before each selected Hebrew memorial anniversary.\n\nManage or unsubscribe here:\n'+site+'/subscribe-meldados.html?manage='+encodeURIComponent(manage));
 return respond({ok:true});
}
if(url.pathname==='/meldathos/manage'&&['GET','POST'].includes(request.method)){
 if(!subs)return respond({error:'Subscriptions are not configured'},503);
 const b=request.method==='POST'?await request.json():null,manage=String(b?.token||url.searchParams.get('token')||'');
 if(!/^[a-f0-9-]{72}$/.test(manage))return respond({error:'Invalid management link'},400);
 const key=await subs.get('manage:'+manage);
 if(!key)return respond({error:'Management link not found'},404);
 const record=await subs.get(key,'json');
 if(!record||record.manageToken!==manage)return respond({error:'Subscription unavailable'},404);
 if(request.method==='GET')return respond({name:record.name,email:record.email,memorialIds:record.ids,serviceMonths:record.serviceMonths||[]});
 if(b.unsubscribe===true){await subs.delete(key);await subs.delete('manage:'+manage);return respond({ok:true,unsubscribed:true})}
 if(!Array.isArray(b.memorialIds)||b.memorialIds.length>500||!validMonths(b.serviceMonths||[])||(!b.memorialIds.length&&!(b.serviceMonths||[]).length))return respond({error:'Choose at least one memorial or unsubscribe'},400);
 const ids=[...new Set(b.memorialIds)];
 const f=await gh(env,'content/meldados.json'),people=JSON.parse(new TextDecoder().decode(un64(f.content.replace(/\s/g,'')))).people||[];
 const valid=new Set(people.filter(p=>['approved','published','stub'].includes(p.reviewStatus)).map(p=>p.id));
 if(ids.length!==b.memorialIds.length||ids.some(id=>typeof id!=='string'||!valid.has(id)))return respond({error:'Invalid memorial selection'},400);
 record.ids=ids;record.serviceMonths=b.serviceMonths||[];await subs.put(key,JSON.stringify(record));return respond({ok:true});
}

// Public double-opt-in subscriptions; never add an address until its email link is confirmed.
if((url.pathname==='/subscriptions/request'||url.pathname==='/subscriptions/confirm')&&request.method==='POST'){
 const store=env.CTI_MAILING_LISTS;
 if(!store||!env.RESEND_API_KEY||!env.CTI_ANNOUNCE_EMAIL_FROM)return respond({error:'Subscription service is not configured'},503);
 const b=await request.json().catch(()=>null);
 if(!b||typeof b!=='object')return respond({error:'Invalid request'},400);
 if(url.pathname==='/subscriptions/request'){
  const kind=b.kind, email=String(b.email||'').trim().toLowerCase(), name=String(b.name||'').trim();
  if(!['torah','newsletter'].includes(kind)||b.consent!==true||name.length<1||name.length>120||email.length>254||!(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)))return respond({error:'Valid name, email, and consent are required'},400);
  const throttle='subscription-rate:'+kind+':'+email;
  if(await store.get(throttle))return respond({ok:true,message:'If this address can receive mail, a confirmation link has been sent.'});
  const confirmation=crypto.randomUUID()+crypto.randomUUID();
  await store.put('subscription-pending:'+confirmation,JSON.stringify({kind,email,name}),{expirationTtl:86400});
  await store.put(throttle,'1',{expirationTtl:120});
  const link=siteOrigin(env)+'/subscribe-'+(kind==='torah'?'torah':'newsletter')+'.html?confirm='+encodeURIComponent(confirmation);
  const response=await sendResend(env,{method:'POST',headers:{authorization:'Bearer '+env.RESEND_API_KEY,'content-type':'application/json'},body:JSON.stringify({from:env.CTI_ANNOUNCE_EMAIL_FROM,to:[email],subject:'Confirm your CTI '+(kind==='torah'?"D’var Torah":'newsletter')+' subscription',text:'Hello '+name+',\n\nPlease confirm your Congregation Tifereth Israel email subscription by opening this link within 24 hours:\n'+link+'\n\nIf you did not request this, ignore this message.'})});
  if(!response.ok){await store.delete('subscription-pending:'+confirmation);return respond({error:'Unable to send confirmation email'},503)}
  return respond({ok:true,message:'Check your email for a confirmation link.'});
 }
 const confirmation=String(b.token||'');
 if(!/^[a-f0-9-]{72}$/.test(confirmation))return respond({error:'Invalid confirmation link'},400);
 const key='subscription-pending:'+confirmation,pending=await store.get(key,'json');
 if(!pending)return respond({error:'Confirmation link expired or already used'},410);
 const listKey=pending.kind==='newsletter'?'congregation':'torah';
 const existing=JSON.parse(await store.get(listKey)||'[]');
 if(!Array.isArray(existing))return respond({error:'Subscription list unavailable'},503);
 const emails=[...new Set([...existing.filter(x=>typeof x==='string'),pending.email].map(x=>x.trim().toLowerCase()).filter(Boolean))].sort();
 await store.put(listKey,JSON.stringify(emails));
 // A new confirmation must not silently reverse an existing global unsubscribe.
 await store.delete(key);
 return respond({ok:true,message:'Your subscription is confirmed.'});
}
const role=await verify(request,env);
if(url.pathname==='/meldathos/subscribers'&&request.method==='GET'){
 if(!permitted(role,routeArea(url.pathname)||'history'))return respond({error:'Access not permitted for this role'},403);
 if(!env.CTI_MELDATHO_SUBSCRIPTIONS)return respond({error:'Private subscription storage is not configured'},503);
 const entries=[];let cursor;
 do{
  const page=await env.CTI_MELDATHO_SUBSCRIPTIONS.list({prefix:'subscriber:',limit:1000,...(cursor?{cursor}:{})});
  for(const item of page.keys){const record=await env.CTI_MELDATHO_SUBSCRIPTIONS.get(item.name,'json');if(record&&record.confirmedAt)entries.push({name:record.name,email:record.email,memorialIds:record.ids||[],serviceMonths:record.serviceMonths||[],confirmedAt:record.confirmedAt})}
  cursor=page.list_complete?null:page.cursor;
 }while(cursor);
 const month=url.searchParams.get('month'),memorial=url.searchParams.get('memorial');
 if(month&&!serviceMonths.has(month))return respond({error:'Invalid Hebrew month'},400);
 const filtered=entries.filter(r=>(!month||r.serviceMonths.includes(month))&&(!memorial||r.memorialIds.includes(memorial)));
 return respond({count:filtered.length,subscribers:filtered});
}

if(url.pathname==='/meldathos/reminder-dashboard'&&request.method==='GET'){
 if(!permitted(role,routeArea(url.pathname)||'history'))return respond({error:'Access not permitted for this role'},403);
 if(!subs)return respond({error:'Subscription storage unavailable'},503);
 const file=await gh(env,'content/meldados.json');
 const people=JSON.parse(new TextDecoder().decode(un64(file.content.replace(/\s/g,'')))).people||[];
 const approved=people.filter(p=>p.approved===true&&p.reviewStatus==='approved');
 const counts=new Map(),subscribers=[],history=[];
 let cursor;
 do{
  const page=await subs.list({prefix:'subscriber:',limit:1000,...(cursor?{cursor}:{})});
  for(const item of page.keys){
   const s=await subs.get(item.name,'json');if(!s?.confirmedAt)continue;
   subscribers.push({name:s.name,email:s.email,memorialCount:(s.ids||[]).length,serviceMonths:s.serviceMonths||[],confirmedAt:s.confirmedAt});
   for(const id of new Set(s.ids||[]))counts.set(id,(counts.get(id)||0)+1);
  }
  cursor=page.list_complete?null:page.cursor;
 }while(cursor);
 const memorials=approved.filter(p=>counts.has(p.id)).map(p=>({id:p.id,name:p.englishName,hebrewDay:p.hebrewDay,hebrewMonth:p.hebrewMonth,subscriberCount:counts.get(p.id)})).sort((a,b)=>b.subscriberCount-a.subscriberCount||a.name.localeCompare(b.name));
 const upcoming=[];
 for(let offset=0;offset<=35;offset++){
  const date=new Date(Date.now()+offset*86400000),h=hebrewDateFor(date);
  const dateLabel=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).format(date);
  for(const p of approved)if(reminderMatch(p,h)&&counts.has(p.id))upcoming.push({id:p.id,name:p.englishName,date:dateLabel,hebrewDate:h.day+' '+h.month+' '+h.year,subscriberCount:counts.get(p.id),reminderDate:new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(date.getTime()-8*86400000))});
 }
 cursor=undefined;
 do{
  const page=await subs.list({prefix:'reminder-sent:',limit:1000,...(cursor?{cursor}:{})});
  for(const item of page.keys){const value=await subs.get(item.name,'json');history.push({date:item.name.split(':')[1],sentAt:value?.sentAt||'',memorialCount:(value?.memorialIds||[]).length})}
  cursor=page.list_complete?null:page.cursor;
 }while(cursor);
 history.sort((a,b)=>b.sentAt.localeCompare(a.sentAt));
 return respond({subscriberCount:subscribers.length,subscribers,memorials,upcoming,history:history.slice(0,100),historyCount:history.length});
}
if(url.pathname==='/meldathos/reminder-test'&&request.method==='POST'){
 if(!permitted(role,routeArea(url.pathname)||'history'))return respond({error:'Access not permitted for this role'},403);
 const b=await request.json(),email=String(b.email||'').trim().toLowerCase();
 if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254)return respond({error:'Enter a valid test email address'},400);
 const today=hebrewDateFor(new Date());
 await sendMail(email,'CTI Meldatho reminder — administrator test','This is a TEST of the CTI eight-day candle-lighting reminder email system.\n\nNo actual memorial reminder is being issued.\n\nCurrent Hebrew date: '+today.day+' '+today.month+' '+today.year+'\n\nCongregation Tifereth Israel, Peabody');
 return respond({ok:true});
}
if(!role&&!['/unsubscribe/request','/unsubscribe/confirm'].includes(url.pathname))return respond({error:'Please sign in'},401);
if(url.pathname==='/session')return respond({role});
if(url.pathname==='/site-colors'&&request.method==='GET'){
 if(!['rabbi','secretary','board'].includes(role))return respond({error:'Access not permitted'},403);
 const file=await gh(env,'content/site-colors.json');
 const data=JSON.parse(new TextDecoder().decode(un64(file.content.replace(/\s/g,''))));
 return respond({colors:data.colors,updatedAt:data.updatedAt||null,updatedBy:data.updatedBy||null,sha:file.sha});
}
if(url.pathname==='/site-colors/propose'&&request.method==='POST'){
 if(!['rabbi','secretary','board'].includes(role))return respond({error:'Access not permitted'},403);
 if(!env.RESEND_API_KEY||!env.CTI_ANNOUNCE_EMAIL_FROM)return respond({error:'Proposal email is not configured'},503);
 const b=await request.json().catch(()=>null);
 const keys=['primary','background','accent'];
 const allowed={heading:['GE','PA','AR'],body:['IS','AR','GE'],hebrew:['NS','TN','AR']};
 if(!b||!b.colors||Object.keys(b.colors).length!==3||keys.some(k=>typeof b.colors[k]!=='string'||!/^#[0-9a-fA-F]{6}$/.test(b.colors[k]))||!b.fonts||Object.keys(b.fonts).length!==3||Object.keys(allowed).some(k=>!allowed[k].includes(b.fonts[k])))return respond({error:'Invalid proposed appearance'},400);
 const code='CTI2-'+keys.map(k=>b.colors[k].slice(1).toUpperCase()).join('-')+'-'+Object.keys(allowed).map(k=>b.fonts[k]).join('-');
 const names={heading:{GE:'Georgia',PA:'Palatino',AR:'Arial'},body:{IS:'Inter / System',AR:'Arial',GE:'Georgia'},hebrew:{NS:'Noto Serif Hebrew',TN:'Times New Roman',AR:'Arial'}};
 const body=['CTI Website Appearance Proposal','','Proposed by administrator role: '+role,'Date/time (UTC): '+new Date().toISOString(),'','Proposed colors:',...keys.map(k=>k+': '+b.colors[k]),'','Proposed fonts:',...Object.keys(allowed).map(k=>k+': '+names[k][b.fonts[k]]),'','Preview without changing the website:',siteOrigin(env)+'/admin/site-colors.html','','Paste this into the Appearance Code field and click Load Appearance from Code.','','Proposed Appearance Code:',code].join(String.fromCharCode(10));
 const email=await sendResend(env,{method:'POST',headers:{authorization:'Bearer '+env.RESEND_API_KEY,'content-type':'application/json'},body:JSON.stringify({from:env.CTI_ANNOUNCE_EMAIL_FROM,to:['rabbi@ctipeabody.org'],subject:'CTI Website — Proposed Appearance Scheme',text:body})});
 if(!email.ok)return respond({error:'Proposal email could not be sent; no website changes were made'},502);
 return respond({ok:true,message:'Appearance proposal emailed. Website unchanged.'});
}
if(url.pathname==='/site-colors'&&request.method==='POST'){
 if(role!=='rabbi')return respond({error:'Only the Rabbi may publish website colors'},403);
 if(!env.RESEND_API_KEY||!env.CTI_ANNOUNCE_EMAIL_FROM)return respond({error:'Notification email is not configured; no changes made'},503);
 const b=await request.json();
 const keys=['primary','background','accent'];
 if(!b||!b.colors||typeof b.expectedSha!=='string'||keys.some(k=>typeof b.colors[k]!=='string'||!/^#[0-9a-fA-F]{6}$/.test(b.colors[k]))||Object.keys(b.colors).length!==3)return respond({error:'Invalid colors'},400);
 const file=await gh(env,'content/site-colors.json');
 if(file.sha!==b.expectedSha)return respond({error:'Colors changed since you opened this page; reload first'},409);
 const old=JSON.parse(new TextDecoder().decode(un64(file.content.replace(/\s/g,''))));
 if(keys.every(k=>old.colors[k].toLowerCase()===b.colors[k].toLowerCase()))return respond({ok:true,unchanged:true,sha:file.sha});
 const original={primary:'#244642',background:'#fffdf8',accent:'#a78042'};
 const stamp=new Date().toISOString();
 const format=colors=>keys.map(k=>k+': '+colors[k]).join('\n');
 const restoreCode=colors=>'CTI1-'+keys.map(k=>colors[k].replace('#','').toUpperCase()).join('-');
 const textBody='CTI website color scheme changed\n\nChanged by role: '+role+'\nDate/time (UTC): '+stamp+'\n\nOriginal CTI colors:\n'+format(original)+'\n\nPrevious colors:\n'+format(old.colors)+'\n\nNew colors:\n'+format(b.colors)+'\n\nOriginal color restoration code:\n'+restoreCode(original)+'\n\nPrevious color restoration code:\n'+restoreCode(old.colors)+'\n\nRestore at: '+siteOrigin(env)+'/admin/site-colors.html';
 const next={colors:Object.fromEntries(keys.map(k=>[k,b.colors[k].toLowerCase()])),updatedAt:stamp,updatedBy:role};
 const saved=await save(env,'content/site-colors.json',JSON.stringify(next,null,2)+'\n',file.sha,'CTI administration: update site color scheme');
 const email=await sendResend(env,{method:'POST',headers:{authorization:'Bearer '+env.RESEND_API_KEY,'content-type':'application/json'},body:JSON.stringify({from:env.CTI_ANNOUNCE_EMAIL_FROM,to:['rabbi@ctipeabody.org'],subject:'CTI Website Color Scheme Changed',text:textBody})});
 if(!email.ok)return respond({ok:true,sha:saved.content?.sha||null,updatedAt:stamp,notificationSent:false,warning:'Colors published, but notification delivery failed'},200);
 return respond({ok:true,sha:saved.content?.sha||null,updatedAt:stamp,notificationSent:true});
}

 const area=routeArea(url.pathname);
 if(area&&!['/unsubscribe/request','/unsubscribe/confirm'].includes(url.pathname)&&!permitted(role,area))return respond({error:'This role cannot access '+area+' administration'},403);
if(url.pathname==='/file'&&request.method==='GET'){if(!permitted(role,routeArea(url.pathname)||'history'))return respond({error:'Access not permitted for this role'},403);const path=url.searchParams.get('path');if(!adminFiles.has(path))return respond({error:'File not allowed'},400);if(!permitted(role,path==='content/services.json'?'schedule':'meldados'))return respond({error:'Access not permitted'},403);const f=await gh(env,path);return respond({sha:f.sha,content:new TextDecoder().decode(un64(f.content.replace(/\s/g,'')))});}
if(url.pathname==='/torah/source'&&request.method==='GET'){
 if(!permitted(role,routeArea(url.pathname)||'history'))return respond({error:'Access not permitted for this role'},403);
 const path=url.searchParams.get('path')||'';
  if(!/^content\/dvar-torah\/(?:Genesis|Exodus|Leviticus|Numbers|Deuteronomy|Holiday|Holidays|2026)\/[A-Za-z0-9 ()'._-]+\.md$/.test(path))return respond({error:'Invalid Torah Markdown path'},400);
 const file=await gh(env,path);
 return respond({path,sha:file.sha,content:new TextDecoder().decode(un64(file.content.replace(/\s/g,'')))});
}
if(url.pathname==='/torah/catalog'&&request.method==='GET'){
 if(!permitted(role,routeArea(url.pathname)||'history'))return respond({error:'Access not permitted for this role'},403);
 const file=await gh(env,'content/dvar-torah/index.json');
 const data=JSON.parse(new TextDecoder().decode(un64(file.content.replace(/\s/g,''))));
 return respond({sha:file.sha,items:data.items||[]});
}
if(url.pathname==='/torah/publication'&&request.method==='POST'){
 if(!permitted(role,routeArea(url.pathname)||'history'))return respond({error:'Access not permitted for this role'},403);
 const b=await request.json();
 if(typeof b.recordId!=='string'||!/^[-a-z0-9]{3,100}$/.test(b.recordId)||typeof b.published!=='boolean'||typeof b.expectedSha!=='string'||! /^[a-f0-9]{40}$/.test(b.expectedSha))return respond({error:'Invalid publication request'},400);
 const file=await gh(env,'content/dvar-torah/index.json');
 if(file.sha!==b.expectedSha)return respond({error:'The Dvar Torah catalog changed. Reload before changing publication status.'},409);
 const catalog=JSON.parse(new TextDecoder().decode(un64(file.content.replace(/\s/g,''))));
 const key=r=>r.holidayCode?'holiday-'+String(r.holidayCode).toLowerCase()+'-'+r.year+'-'+String(r.name).toLowerCase().replace(/[^a-z0-9]+/g,'-'):'torah-'+r.book+'-'+String(r.portion).padStart(2,'0')+'-'+r.year;
 const item=catalog.items.find(r=>key(r)===b.recordId);
 if(!item)return respond({error:'Dvar Torah not found'},404);
 if((item.status!=='unpublished'&&item.published!==false)===b.published)return respond({ok:true,sha:file.sha,unchanged:true,published:b.published});
 item.status=b.published?'published':'unpublished';delete item.published;
 const saved=await save(env,'content/dvar-torah/index.json',JSON.stringify(catalog,null,2)+'\\n',file.sha,(b.published?'Publish':'Unpublish')+' CTI Dvar Torah: '+b.recordId);
 return respond({ok:true,sha:saved.content.sha,commit:saved.commit.sha,published:b.published});
}
if(url.pathname==='/torah/metadata'&&request.method==='POST'){
 if(role!=='rabbi')return respond({error:'Rabbi access required'},403);
 const b=await request.json();
 if(b.confirm!==true||typeof b.recordId!=='string'||!/^[-a-z0-9]{3,100}$/.test(b.recordId)||typeof b.expectedSha!=='string'||!/^[a-f0-9]{40}$/.test(b.expectedSha)||typeof b.title!=='string'||!b.title.trim()||b.title.length>200||typeof b.description!=='string'||b.description.length>1000||typeof b.date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(b.date))return respond({error:'Invalid metadata'},400);
 const date=new Date(b.date+'T12:00:00Z');if(!Number.isFinite(date.getTime())||date.toISOString().slice(0,10)!==b.date)return respond({error:'Invalid date'},400);
 const file=await gh(env,'content/dvar-torah/index.json');if(file.sha!==b.expectedSha)return respond({error:'Catalog changed. Reload before editing.'},409);
 const catalog=torahDecode(file),item=catalog.items.find(r=>torahRecordKey(r)===b.recordId);if(!item)return respond({error:'Record not found'},404);
 if(Number(b.date.slice(0,4))!==Number(item.year))return respond({error:'Date must remain within the record year'},400);
 item.title=b.title.trim();item.description=b.description.trim();item.date=b.date;
 item.eyebrow=(item.category==='holiday'?'High Holiday Sermon':'D’var Torah · '+item.name)+' · '+date.toLocaleDateString('en-US',{timeZone:'UTC',month:'long',day:'numeric',year:'numeric'});
 const saved=await save(env,'content/dvar-torah/index.json',JSON.stringify(catalog,null,2)+'\n',file.sha,'Update CTI sermon metadata: '+b.recordId);
 return respond({ok:true,item,sha:saved.content.sha});
}
if(url.pathname==='/torah/podcast'&&request.method==='POST'){
 if(!permitted(role,routeArea(url.pathname)||'history'))return respond({error:'Access not permitted for this role'},403);
 const b=await request.json();
 if(typeof b.recordId!=='string'||!/^[-a-z0-9]{3,100}$/.test(b.recordId)||typeof b.expectedSha!=='string'||!/^[a-f0-9]{40}$/.test(b.expectedSha)||typeof b.podcast!=='string'||(b.podcast!==''&&(!/^https:\/\//i.test(b.podcast)||b.podcast.length>2048)))return respond({error:'Invalid podcast update'},400);
 const file=await gh(env,'content/dvar-torah/index.json');
 if(file.sha!==b.expectedSha)return respond({error:'Catalog changed. Reload before saving the podcast URL.'},409);
 const catalog=JSON.parse(new TextDecoder().decode(un64(file.content.replace(/\s/g,''))));
 const key=r=>r.holidayCode?'holiday-'+String(r.holidayCode).toLowerCase()+'-'+r.year+'-'+String(r.name).toLowerCase().replace(/[^a-z0-9]+/g,'-'):'torah-'+r.book+'-'+String(r.portion).padStart(2,'0')+'-'+r.year;
 const item=catalog.items.find(r=>key(r)===b.recordId);
 if(!item)return respond({error:'Dvar Torah not found'},404);
 if((item.podcast||'')===b.podcast)return respond({ok:true,sha:file.sha,unchanged:true});
 item.podcast=b.podcast||null;
 const saved=await save(env,'content/dvar-torah/index.json',JSON.stringify(catalog,null,2)+'\n',file.sha,'Update CTI Dvar Torah podcast: '+b.recordId);
 return respond({ok:true,sha:saved.content.sha,commit:saved.commit.sha});
}
// Reader Edition: protected three-stage editorial workflow. Direct commits are forbidden.
if(url.pathname==='/torah/commit')return respond({error:'Direct Markdown commits are disabled. Use Save Draft, Approve, Publish.'},410);
if(url.pathname==='/torah/schedule'&&request.method==='GET'){
 if(!permitted(role,'torah'))return respond({error:'Access not permitted'},403);
 const id=url.searchParams.get('recordId');if(!/^[-a-z0-9]{3,100}$/.test(id||''))return respond({error:'Invalid record'},400);
 const item=await torahQueue(env).get('reader:'+id,'json');if(!item)return respond({item:null});
 const {content,...publicItem}=item;return respond({item:publicItem});
}
if(url.pathname==='/torah/schedule'&&request.method==='POST'){
 if(!permitted(role,'torah'))return respond({error:'Access not permitted'},403);
 const b=await request.json(),id=b.recordId;if(!/^[-a-z0-9]{3,100}$/.test(id||''))return respond({error:'Invalid record'},400);
 const kv=torahQueue(env),current=await kv.get('reader:'+id,'json');if(!current)return respond({error:'No scheduled Reader exists'},404);
 if(!['pending','failed'].includes(current.status))return respond({error:'Only pending or failed releases may be changed'},409);
 if(b.action==='cancel'){await kv.put('reader:'+id,JSON.stringify({...current,status:'cancelled',content:undefined}));return respond({ok:true,status:'cancelled'})}
 if(b.action!=='reschedule')return respond({error:'Invalid schedule action'},400);
 const schedule=await torahScheduleTime(env,b.date,b.time||null);if(Date.parse(schedule.releaseAt)<=Date.now())return respond({error:'Choose a future release'},400);
 await kv.put('reader:'+id,JSON.stringify({...current,...schedule,status:'pending',error:null,revision:crypto.randomUUID()}));
 return respond({ok:true,status:'pending',...schedule});
}
if(url.pathname==='/torah/email-source'){
 if(role!=='rabbi'||!permitted(role,'torah'))return respond({error:'Access not permitted'},403);
 const b=request.method==='POST'?await request.json():{},id=request.method==='GET'?url.searchParams.get('recordId'):b.recordId;
 if(!/^torah-[1-5]-\d{2}-20\d{2}$/.test(id||''))return respond({error:'Invalid weekly record'},400);
 const kv=torahQueue(env),key='email-source:'+id,current=await kv.get(key,'json');
 if(request.method==='GET')return respond({item:current||null});
 if(request.method!=='POST')return respond({error:'Method not allowed'},405);
 const s=b.source;
 if(!s||s.artifactType!=='EmailPath'||typeof s.fileId!=='string'||!/^[A-Za-z0-9_-]{10,200}$/.test(s.fileId)||typeof s.filename!=='string'||s.filename.length>500||!/\b(?:APPROVED|PUBLISHED)\b/i.test(s.filename)||!Number.isInteger(s.hebrewYear)||s.hebrewYear<5700||s.hebrewYear>5900||typeof b.content!=='string'||!b.content.trim()||b.content.length>200000)return respond({error:'Invalid EmailPath source'},400);
 const revision=String(s.sourceRevision||'').slice(0,100);
 if(current?.fileId===s.fileId&&current.sourceRevision===revision&&current.content===b.content)return respond({ok:true,unchanged:true,item:current});
 if(current&&current.fileId!==s.fileId)return respond({error:'Different EmailPath source already registered; review required'},409);
 const item={recordId:id,fileId:s.fileId,url:'https://drive.google.com/open?id='+s.fileId,filename:s.filename,artifactType:'EmailPath',approvalStatus:'filename-approved',hebrewYear:s.hebrewYear,occasion:String(s.occasion||'').slice(0,150),sourceRevision:revision,content:b.content,importedAt:new Date().toISOString(),distributionStatus:'not-sent'};
 await kv.put(key,JSON.stringify(item));return respond({ok:true,item});
}
if(['/torah/draft','/torah/approve','/torah/publish'].includes(url.pathname)){
 if(!permitted(role,routeArea(url.pathname)||'history'))return respond({error:'Access not permitted for this role'},403);
 const body=request.method==='POST'?await request.json():{};
 const recordId=request.method==='GET'?url.searchParams.get('recordId'):body.recordId;
 if(typeof recordId!=='string'||!/^[-a-z0-9]{3,100}$/.test(recordId))return respond({error:'Invalid record'},400);
 const index=await gh(env,'content/dvar-torah/index.json');
 const catalog=JSON.parse(new TextDecoder().decode(un64(index.content.replace(/\s/g,''))));
 const key=r=>r.holidayCode?'holiday-'+String(r.holidayCode).toLowerCase()+'-'+r.year+'-'+String(r.name).toLowerCase().replace(/[^a-z0-9]+/g,'-'):'torah-'+r.book+'-'+String(r.portion).padStart(2,'0')+'-'+r.year;
 let item=catalog.items.find(r=>key(r)===recordId);
 const privateQueue=torahQueue(env),previous=await privateQueue.get('draft:'+recordId,'json');
 let proposed=null;
 if(!item){if(role!=='rabbi')return respond({error:'Rabbi access required for new records'},403);
 const p=previous?.proposed||body.proposed;
 if(!p||!Number.isInteger(p.book)||p.book<1||p.book>5||!Number.isInteger(p.portion)||p.portion<1||p.portion>12||!Number.isInteger(p.year)||p.year<2000||p.year>2099||typeof p.name!=='string'||!/^[A-Za-z0-9 '()-]{1,60}$/.test(p.name)||typeof p.title!=='string'||!p.title.trim()||p.title.length>200)return respond({error:'Valid new weekly record required'},404);
 proposed={book:p.book,portion:p.portion,year:p.year,name:p.name,title:p.title,category:'weekly',byline:'A Reader’s Edition · Rabbi Phillip Blue',eyebrow:'D’var Torah · '+p.name+' · '+p.year,description:'',podcast:null,legacyIds:[],status:'unpublished'};
 if(key(proposed)!==recordId)return respond({error:'Record identity mismatch'},400);item=proposed;
 }
 const bookNames=['','Genesis','Exodus','Leviticus','Numbers','Deuteronomy'];
 const sourcePath=item.holidayCode?'content/dvar-torah/Holiday/'+item.holidayCode+'-'+String(item.year).slice(-2)+' ('+item.name+')-Reader.md':'content/dvar-torah/'+bookNames[item.book]+'/'+item.book+'-'+String(item.portion).padStart(2,'0')+'-'+String(item.year).slice(-2)+'-Reader ('+item.name+').md';
 const draftPath='content/dvar-torah/editorial-drafts/'+recordId+'.json';
 const kv=torahQueue(env);let draft=await kv.get('draft:'+recordId,'json');const draftFile=draft?{sha:draft.revision}:null;
 if(request.method==='GET'&&url.pathname==='/torah/draft')return respond({draft,sha:draftFile?.sha||null});
 if(request.method!=='POST')return respond({error:'Method not allowed'},405);
 if(url.pathname==='/torah/draft'){
  if(typeof body.content!=='string'||!body.content.trim()||body.content.length>200000||typeof body.sourceSha!=='string'||!(/^[a-f0-9]{40}$/.test(body.sourceSha)||body.sourceSha==='unpublished'))return respond({error:'Invalid draft content'},400);
  if((body.expectedDraftSha||null)!==(draftFile?.sha||null))return respond({error:'Draft changed. Reload before saving.'},409);
  let source=null;try{source=await gh(env,sourcePath)}catch(e){if(e.status!==404)throw e}
  if((source?.sha||'unpublished')!==body.sourceSha)return respond({error:'Published Reader Edition changed. Reload before saving.'},409);
  let manuscriptSource=draft?.manuscriptSource||null;
  if(body.manuscriptSource!==undefined){
   const s=body.manuscriptSource;
   if(!s||s.artifactType!=='ReaderPath'||typeof s.fileId!=='string'||!/^[A-Za-z0-9_-]{10,200}$/.test(s.fileId)||typeof s.filename!=='string'||s.filename.length>500||!/\b(?:APPROVED|PUBLISHED)\b/i.test(s.filename)||!Number.isInteger(s.hebrewYear)||s.hebrewYear<5700||s.hebrewYear>5900)return respond({error:'Invalid ReaderPath source metadata'},400);
   if(manuscriptSource&&manuscriptSource.fileId!==s.fileId)return respond({error:'Different ReaderPath source already registered; review required'},409);
   manuscriptSource={fileId:s.fileId,url:'https://drive.google.com/open?id='+s.fileId,filename:s.filename,artifactType:'ReaderPath',approvalStatus:'filename-approved',hebrewYear:s.hebrewYear,occasion:String(s.occasion||'').slice(0,150),sourceRevision:String(s.sourceRevision||'').slice(0,100),recordId,importedAt:new Date().toISOString()};
  }
  const next={recordId,sourcePath,proposed,sourceSha:source?.sha||'unpublished',content:body.content,manuscriptSource,approved:false,updatedAt:new Date().toISOString()};
  if(draft&&draft.content===next.content&&draft.sourceSha===next.sourceSha&&JSON.stringify(draft.proposed)===JSON.stringify(next.proposed)&&draft.manuscriptSource?.fileId===next.manuscriptSource?.fileId&&draft.manuscriptSource?.sourceRevision===next.manuscriptSource?.sourceRevision&&draft.manuscriptSource?.filename===next.manuscriptSource?.filename&&!draft.approved)return respond({ok:true,sha:draft.revision,approved:false,unchanged:true});
  next.revision=crypto.randomUUID();await kv.put('draft:'+recordId,JSON.stringify(next));return respond({ok:true,sha:next.revision,approved:false});
 }
 if(!draft||!draftFile)return respond({error:'Save a draft first'},409);
 if(body.expectedDraftSha!==draftFile.sha)return respond({error:'Draft changed. Reload before continuing.'},409);
 if(url.pathname==='/torah/approve'||url.pathname==='/torah/publish'){
  const immediate=url.pathname==='/torah/publish';if(immediate&&(role!=='rabbi'||body.confirm!==true))return respond({error:'Explicit Rabbi publication confirmation required'},403);
  if(draft.approved)return respond({ok:true,sha:draft.revision,approved:true});
  const now=new Date();const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(now);const part=k=>parts.find(p=>p.type===k)?.value;const schedule=immediate?{date:part('year')+'-'+part('month')+'-'+part('day'),time:part('hour')+':'+part('minute'),releaseAt:now.toISOString()}:await torahScheduleTime(env,body.date,body.time||null);if(!immediate&&Date.parse(schedule.releaseAt)<=Date.now())return respond({error:'Choose a future release'},400);
  draft.approved=true;draft.approvedAt=new Date().toISOString();draft.revision=crypto.randomUUID();
  const release={recordId,sourcePath,proposed:draft.proposed,sourceSha:draft.sourceSha,content:draft.content,manuscriptSource:draft.manuscriptSource||null,status:'pending',revision:crypto.randomUUID(),...schedule};await kv.put('draft:'+recordId,JSON.stringify(draft));await kv.put('reader:'+recordId,JSON.stringify(release));if(immediate){await torahRelease(env,release);const result=await kv.get('reader:'+recordId,'json');return respond({ok:result?.status==='published',status:result?.status,sha:draft.revision},result?.status==='published'?200:409)}
  return respond({ok:true,sha:draft.revision,approved:true,scheduled:true,...schedule});
 }
 return respond({error:'Immediate publishing is disabled. Approve and schedule the Reader.'},410);
}
if(url.pathname==='/github-check'&&request.method==='GET'){if(!permitted(role,routeArea(url.pathname)||'history'))return respond({error:'Access not permitted for this role'},403);const f=await gh(env,'content/meldados.json');return respond({ok:true,repository:env.GITHUB_REPOSITORY,sha:f.sha,access:'read'});}
if(url.pathname==='/meldados/state'&&request.method==='GET'){const f=await gh(env,'content/meldados.json');return respond({sha:f.sha,people:JSON.parse(new TextDecoder().decode(un64(f.content.replace(/\s/g,'')))).people})}

if(url.pathname==='/meldados/create'&&request.method==='POST'){
 if(!permitted(role,routeArea(url.pathname)||'history'))return respond({error:'Access not permitted for this role'},403);
 try{
 const b=await request.json(),name=String(b.englishName||'').trim().replace(/\s+/g,' ');
 if(!name||name.length>200)return respond({error:'Enter a valid name'},400);
 let month=String(b.hebrewMonth||''),day=Number(b.hebrewDay),dateOfDeath='';
 if(b.mode==='english'){
   if(typeof b.dateOfDeath!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(b.dateOfDeath)||!['before','after'].includes(b.sunset))return respond({error:'Enter a valid English date and sunset selection'},400);
   const d=new Date(b.dateOfDeath+'T12:00:00Z');
   if(!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==b.dateOfDeath)return respond({error:'Invalid date'},400);
   dateOfDeath=b.dateOfDeath;
   if(b.sunset==='after')d.setUTCDate(d.getUTCDate()+1);
   const parts=new Intl.DateTimeFormat('en-u-ca-hebrew',{day:'numeric',month:'long',year:'numeric',timeZone:'UTC'}).formatToParts(d);
   const rawMonth=parts.find(x=>x.type==='month')?.value||'';
   const mapping={'Tishri':'Tishrei','Heshvan':'Cheshvan','Cheshvan':'Cheshvan','Tevet':'Tevet','Shvat':'Shevat','Shevat':'Shevat','Adar I':'Adar I','Adar II':'Adar II','Adar':'Adar','Nisan':'Nisan','Iyar':'Iyar','Sivan':'Sivan','Tamuz':'Tammuz','Tammuz':'Tammuz','Av':'Av','Elul':'Elul','Kislev':'Kislev'};
   month=mapping[rawMonth]||rawMonth;day=Number(parts.find(x=>x.type==='day')?.value);
 }else if(b.mode!=='hebrew')return respond({error:'Choose a date entry method'},400);
 if(!months.has(month)||!Number.isInteger(day)||day<1||day>30)return respond({error:'Invalid Hebrew memorial date'},400);
 const file=await gh(env,'content/meldados.json');
 if(file.truncated)return respond({error:'Memorial database too large to update safely'},500);
 const doc=JSON.parse(new TextDecoder().decode(un64(file.content.replace(/\s/g,''))));
 const normalized=x=>String(x||'').toLocaleLowerCase('en').replace(/[^a-z0-9]/g,'');
 const matches=doc.people.filter(p=>{const existing=normalized(p.englishName),incoming=normalized(name);const sameName=existing===incoming;const sameSurname=String(p.englishName||'').trim().split(/\s+/).pop().toLowerCase()===name.split(/\s+/).pop().toLowerCase();const sameDate=Number(p.hebrewDay)===day&&String(p.hebrewMonth||'').toLowerCase()===month.toLowerCase();return sameName||(sameSurname&&sameDate)});
 if(matches.length)return respond({error:'Possible duplicate memorial with the same surname and Hebrew anniversary. Review the existing record before creating another: '+matches.map(p=>p.englishName+' ('+p.id+')').join(', ')},409);
 const base=name.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,90);
 if(!base)return respond({error:'Name cannot be converted into a memorial ID'},400);
 const taken=new Set(doc.people.map(p=>p.id));
 let id=base,n=2;while(taken.has(id)){id=base+'-'+n++;if(n>9999)return respond({error:'Cannot assign a unique memorial ID'},409)}
 const person={id,englishName:name,hebrewName:'',hebrewDay:day,hebrewMonth:month,hebrewYearOfDeath:null,dateOfDeath,rememberedBy:'',biography:'',photo:'',source:'CTI administrator entry',reviewStatus:'approved',approved:true,notes:dateOfDeath?'Entered using English date of death ('+b.sunset+' sunset).':''};
 doc.people.push(person);
 await save(env,'content/meldados.json',JSON.stringify(doc,null,2)+'\n',file.sha,'Add Meldatho: '+id);
 return respond({ok:true,id,englishName:name,hebrewDay:day,hebrewMonth:month});
 }catch(e){return respond({error:'Could not add Meldatho: '+(e?.message||'Unknown error')},500)}
}
if(url.pathname==='/meldados/update'&&request.method==='POST'){
let stage='parse request';
try{
const b=await request.json();
stage='validate changes';
if(typeof b.recordId!=='string'||b.recordId.length>150||typeof b.expectedSha!=='string')return respond({error:'Invalid record'},400);
checkChanges(b.changes);
stage='fetch memorial database';
const file=await gh(env,'content/meldados.json');
if(file.sha!==b.expectedSha)return respond({error:'Memorials changed since you loaded this page. Reload before saving.'},409);
stage='decode memorial database';
const doc=JSON.parse(new TextDecoder().decode(un64(file.content.replace(/\s/g,''))));
stage='apply memorial changes';
const person=doc.people.find(p=>p.id===b.recordId);
if(!person)return respond({error:'Memorial not found'},404);
if(role==='congregant'&&!['approved','published','stub'].includes(person.reviewStatus))return respond({error:'Record is not editable'},403);
Object.assign(person,b.changes);
stage='encode and publish memorial database';
await save(env,'content/meldados.json',JSON.stringify(doc,null,2)+'\n',file.sha,'Update memorial information: '+person.id);
return respond({ok:true,message:'Memorial changes published to GitHub'});
}catch(e){return respond({error:'Memorial update failed at '+stage+': '+(e?.message||'Unknown error')},500)}
}
if(url.pathname==='/meldados/delete'&&request.method==='POST'){
 if(!['rabbi','secretary'].includes(role))return respond({error:'Only the rabbi or secretary may remove memorials'},403);
 const b=await request.json();
 if(typeof b.recordId!=='string'||!/^[a-zA-Z0-9_-]{1,150}$/.test(b.recordId)||typeof b.expectedSha!=='string'||typeof b.confirmName!=='string')return respond({error:'Invalid removal request'},400);
 const file=await gh(env,'content/meldados.json');
 if(file.sha!==b.expectedSha)return respond({error:'Memorials changed since you loaded this page. Reload before removing.'},409);
 const doc=JSON.parse(new TextDecoder().decode(un64(file.content.replace(/\s/g,''))));
 const index=doc.people.findIndex(p=>p.id===b.recordId);
 if(index<0)return respond({error:'Memorial not found'},404);
 const person=doc.people[index];
 if(person.englishName.trim()!==b.confirmName.trim())return respond({error:'Confirmation name does not match'},400);
 doc.people.splice(index,1);
 await save(env,'content/meldados.json',JSON.stringify(doc,null,2)+'\n',file.sha,'Remove duplicate memorial: '+person.id+' ('+person.englishName+')');
 return respond({ok:true,removedId:person.id});
}
if(url.pathname==='/meldados/portrait'&&request.method==='POST'){const b=await request.json();if(typeof b.recordId!=='string'||!b.recordId.match(/^[a-zA-Z0-9_-]{1,150}$/)||typeof b.image!=='string'||b.image.length>1400000||!/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(b.image))return respond({error:'Invalid portrait'},400);const file=await gh(env,'content/meldados.json');const doc=JSON.parse(new TextDecoder().decode(un64(file.content.replace(/\s/g,''))));const person=doc.people.find(p=>p.id===b.recordId);if(!person||role==='congregant'&&!['approved','published','stub'].includes(person.reviewStatus))return respond({error:'Memorial not editable'},403);const path='assets/images/meldados/portraits/'+b.recordId+'.jpg';let sha;try{sha=(await gh(env,path)).sha}catch(e){if(e.status!==404)throw e}await gh(env,path,'PUT',{message:'Update memorial portrait: '+b.recordId,content:b.image.split(',')[1],sha,branch:'main'});const fresh=await gh(env,'content/meldados.json');const current=JSON.parse(new TextDecoder().decode(un64(fresh.content.replace(/\s/g,''))));const p=current.people.find(x=>x.id===b.recordId);p.photo=path;await save(env,'content/meldados.json',JSON.stringify(current,null,2)+'\n',fresh.sha,'Publish memorial portrait: '+b.recordId);return respond({ok:true})}
if(url.pathname==='/announcements/email'&&request.method==='POST'){
 if(!permitted(role,routeArea(url.pathname)||'history'))return respond({error:'Access not permitted for this role'},403);
 if(env.EMAIL_ENABLED!=='true')return respond({error:'Email delivery disabled'},503);
 const body=await request.json();
 if(typeof body.announcement!=='string'||!body.announcement.trim()||body.announcement.length>1000)return respond({error:'Enter an announcement before sending email'},400);
 if(!env.RESEND_API_KEY)return respond({error:'Email is not configured yet. The website announcement can still be published.'},503);
 if(!env.CTI_MAILING_LISTS)return respond({error:'Private mailing-list storage is not configured'},503);
 const db=env.CTI_V2_DB;if(!db)return respond({error:'Database unavailable'},503);
 const group=await db.prepare('SELECT group_id FROM person_groups WHERE name=?').bind('Service Notifications').first();
 if(!group)return respond({error:'Group unavailable'},503);
 const recipients=(await v2GroupRecipients(db,env,group.group_id)).result.filter(r=>r.eligible).map(r=>r.email);
 if(!recipients.length)return respond({error:'Test recipient list is not configured'},503);
 if(recipients.some(s=>!(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s))))return respond({error:'Invalid recipient email configuration'},503);
 const sender=env.CTI_ANNOUNCE_EMAIL_FROM;
 if(!sender||!/^([^<>]*<)?[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+>?$/.test(sender))return respond({error:'Sender address is not configured'},503);
 const response=await sendResend(env,{method:'POST',headers:{authorization:'Bearer '+env.RESEND_API_KEY,'content-type':'application/json'},body:JSON.stringify({from:sender,to:recipients,subject:'CTI Service Announcement',text:body.announcement.trim()+'\\n\\nCongregation Tifereth Israel\\n'+ORIGIN+'/services.html'})});
 const result=await response.json();
 if(!response.ok)return respond({error:'Email was not sent: '+(result.message||response.status)},502);
 return respond({ok:true,recipientCount:recipients.length});
}
if(url.pathname==='/newsletter/import-events'&&request.method==='POST'){
 if(!permitted(role,routeArea(url.pathname)||'history'))return respond({error:'Access not permitted for this role'},403);
 const b=await request.json();if(!Array.isArray(b.events)||b.events.length>100) return respond({error:'Invalid events'},400);
 const file=await gh(env,'content/events.json');const doc=JSON.parse(new TextDecoder().decode(un64(file.content.replace(/\s/g,''))));let added=0;
 for(const e of b.events){if(typeof e.title!=='string'||e.title.length>160||!/^\\d{4}-\\d{2}-\\d{2}$/.test(e.date)||typeof e.source!=='string')continue;if(doc.events.some(x=>x.date===e.date&&x.title===e.title))continue;doc.events.push({date:e.date,title:e.title,time:'',location:'',description:'',source:e.source});added++}
 if(added)await save(env,'content/events.json',JSON.stringify(doc,null,2)+'\\n',file.sha,'Import newsletter events');return respond({ok:true,added});
}
if(url.pathname==='/newsletter/import-meldados'&&request.method==='POST'){
 if(!permitted(role,routeArea(url.pathname)||'history'))return respond({error:'Access not permitted for this role'},403);
 const b=await request.json();if(!Array.isArray(b.people)||b.people.length>150)return respond({error:'Invalid memorial entries'},400);
 const file=await gh(env,'content/meldados.json'),doc=JSON.parse(new TextDecoder().decode(un64(file.content.replace(/\s/g,''))));let added=0,updated=0,exceptions=[];
 const norm=s=>String(s||'').toLowerCase().replace(/[^a-z]/g,'');
 for(const p of b.people){if(typeof p.name!=='string'||p.name.length>120||!Number.isInteger(p.day)||p.day<1||p.day>30||!months.has(p.month)||typeof p.source!=='string'||p.source.length>150)continue;
 const sameName=doc.people.find(x=>norm(x.englishName)===norm(p.name));if(sameName){if(sameName.hebrewDay!==p.day||sameName.hebrewMonth!==p.month){exceptions.push(p.name+': memorial date differs');continue}if(p.rememberedBy&&typeof p.rememberedBy==='string'&&p.rememberedBy.length<=500){if(!sameName.rememberedBy){sameName.rememberedBy=p.rememberedBy;updated++}else if(sameName.rememberedBy.trim()!==p.rememberedBy.trim())exceptions.push(p.name+': Remembered By differs')}continue}
 const match=doc.people.some(x=>x.hebrewDay===p.day&&x.hebrewMonth===p.month&&(norm(x.englishName)===norm(p.name)));if(match)continue;
 doc.people.push({id:'newsletter-'+crypto.randomUUID(),englishName:p.name,hebrewName:'',hebrewDay:p.day,hebrewMonth:p.month,hebrewYearOfDeath:null,dateOfDeath:'',rememberedBy:typeof p.rememberedBy==='string'?p.rememberedBy.slice(0,500):'',biography:'',photo:'',source:p.source,reviewStatus:'approved',approved:true,notes:'Imported from newsletter; death year not supplied.'});added++}
 if(Array.isArray(b.rememberedByUpdates)&&b.rememberedByUpdates.length<=150)for(const proposal of b.rememberedByUpdates){if(typeof proposal.recordId!=='string'||typeof proposal.name!=='string'||typeof proposal.rememberedBy!=='string'||!proposal.rememberedBy.trim()||proposal.rememberedBy.length>500)continue;const record=doc.people.find(x=>x.id===proposal.recordId&&norm(x.englishName)===norm(proposal.name));if(!record){exceptions.push(proposal.name+': memorial identity not confirmed');continue}if(record.rememberedBy){if(record.rememberedBy.trim()!==proposal.rememberedBy.trim())exceptions.push(proposal.name+': Remembered By differs');continue}record.rememberedBy=proposal.rememberedBy.trim();updated++}
 if(added||updated)await save(env,'content/meldados.json',JSON.stringify(doc,null,2)+'\\n',file.sha,'Import newsletter memorial records');return respond({ok:true,added,updated,exceptions});
}
const validEventDate=d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number(d.slice(0,4))>=2000&&Number.isFinite(Date.parse(d+'T12:00:00Z'))&&new Date(d+'T12:00:00Z').toISOString().slice(0,10)===d;
const validEventTime=t=>!t||/^(?:0?[1-9]|1[0-2])(?::[0-5]\d)?\s*(?:AM|PM)$/i.test(t);
if(url.pathname==='/leadership/list'&&request.method==='GET'){
 if(!permitted(role,routeArea(url.pathname)||'history'))return respond({error:'Access not permitted for this role'},403);
 const f=await gh(env,'content/leaders.json'),d=JSON.parse(new TextDecoder().decode(un64(f.content.replace(/\s/g,''))));
 return respond({leaders:(d.leaders||[]).map(p=>({id:p.id,name:p.name,types:p.types||[],role:p.role||'',serviceYears:p.serviceYears||'',bio:p.introduction||'',fullBio:p.biography||'',photo:p.photo||'',ctiId:p.ctiId||'',photoOriginals:p.photoOriginals||[]}))});
}
if(url.pathname==='/leadership/update'&&request.method==='POST'){
 if(!permitted(role,routeArea(url.pathname)||'history'))return respond({error:'Access not permitted for this role'},403);
 const b=await request.json();
 if(typeof b.id!=='string'||!/^[a-z0-9-]+$/.test(b.id)||typeof b.bio!=='string'||typeof b.fullBio!=='string'||b.bio.length>500||b.fullBio.length>12000)return respond({error:'Check biography text and length'},400);
 const f=await gh(env,'content/leaders.json'),d=JSON.parse(new TextDecoder().decode(un64(f.content.replace(/\s/g,''))));
 const person=d.leaders?.find(x=>x.id===b.id);if(!person)return respond({error:'Leader not found'},404);
 person.introduction=b.bio.trim();person.biography=b.fullBio.trim();
 await save(env,'content/leaders.json',JSON.stringify(d,null,2)+'\n',f.sha,'Update leadership biography: '+person.name);
 return respond({ok:true});
}
if(url.pathname==='/leadership/photo'&&request.method==='POST'){
 if(!permitted(role,routeArea(url.pathname)||'history'))return respond({error:'Access not permitted for this role'},403);
 const b=await request.json();
 const formats={'image/jpeg':'jpg','image/png':'png','image/webp':'webp'};
 if(typeof b.id!=='string'||!/^[a-z0-9-]+$/.test(b.id)||typeof b.thumbnail!=='string'||typeof b.original!=='string'||!formats[b.originalType]||b.thumbnail.length>3000000||b.original.length>11000000||!/^\/9j\/[A-Za-z0-9+/=]+$/.test(b.thumbnail))return respond({error:'Invalid photograph or file too large'},400);
 const magic={'image/jpeg':/^\/9j\//,'image/png':/^iVBORw0KGgo/,'image/webp':/^UklGR/};
 if(!magic[b.originalType].test(b.original)||!/^[A-Za-z0-9+/=]+$/.test(b.original))return respond({error:'Original image format does not match upload'},400);
 const f=await gh(env,'content/leaders.json'),d=JSON.parse(new TextDecoder().decode(un64(f.content.replace(/\s/g,''))));
 const person=d.leaders?.find(x=>x.id===b.id);if(!person||!/^CTI-BIO-\d{3,}$/.test(person.ctiId||''))return respond({error:'CTI-BIO record not found'},404);
 const prefix='assets/biographies/'+person.ctiId+'/'+person.ctiId;
 const thumbPath=prefix+'-THM.jpg';
 const originals=Array.isArray(person.photoOriginals)?person.photoOriginals.slice():[];
 const existingNumbers=new Set(originals.map(x=>Number(x.number)).filter(Number.isInteger));
 // Also inspect filenames in the actual repository, so missing database entries never cause an overwrite.
 let next=1;
 async function fileAt(path){try{return await gh(env,path)}catch(e){if(e.status===404)return null;throw e}}
 let currentThumb=await fileAt(thumbPath);
 if(!originals.length&&currentThumb){
  const first=prefix+'-ORG-1.jpg';
  const found=await fileAt(first);
  if(!found){
   await gh(env,first,'PUT',{message:'Preserve existing CTI-BIO thumbnail before replacement: '+person.ctiId,content:currentThumb.content.replace(/\s/g,''),branch:'main'});
  }
  originals.push({number:1,path:first});existingNumbers.add(1);
 }
 let originalPath;
 for(;;){
  while(existingNumbers.has(next))next++;
  originalPath=prefix+'-ORG-'+next+'.'+formats[b.originalType];
  const collisions=await Promise.all(['jpg','jpeg','png','webp'].map(ext=>fileAt(prefix+'-ORG-'+next+'.'+ext)));
  if(!collisions.some(Boolean))break;
  existingNumbers.add(next);next++;
 }
 await gh(env,originalPath,'PUT',{message:'Preserve CTI-BIO original: '+person.ctiId+' #'+next,content:b.original,branch:'main'});
 originals.push({number:next,path:originalPath});
 // Re-read the thumbnail SHA immediately before overwriting it.
 currentThumb=await fileAt(thumbPath);
 await gh(env,thumbPath,'PUT',{message:'Update CTI-BIO thumbnail: '+person.ctiId,content:b.thumbnail,...(currentThumb?{sha:currentThumb.sha}:{}),branch:'main'});
 const fresh=await gh(env,'content/leaders.json'),latest=JSON.parse(new TextDecoder().decode(un64(fresh.content.replace(/\s/g,''))));
 const target=latest.leaders?.find(x=>x.id===b.id);if(!target)return respond({error:'Photographs saved; database update requires attention'},409);
 const merged=new Map((target.photoOriginals||[]).map(x=>[x.path,x]));
 for(const item of originals)merged.set(item.path,item);
 target.photoOriginals=[...merged.values()].sort((x,y)=>x.number-y.number);
 target.originalPhoto=target.photoOriginals[0]?.path||'';
 target.photo=thumbPath;
 target.thumbnailStatus='published';
 target.thumbnailSpecification={width:600,height:800,aspectRatio:'3:4',format:'jpeg',padding:true,backgroundExtensionAllowed:true};
 await save(env,'content/leaders.json',JSON.stringify(latest,null,2)+'\n',fresh.sha,'Update CTI-BIO photograph inventory: '+person.ctiId);
 return respond({ok:true,photo:thumbPath,originalPath,photoOriginals:target.photoOriginals});
}
if(url.pathname==='/events/list'&&request.method==='GET'){if(!permitted(role,routeArea(url.pathname)||'history'))return respond({error:'Access not permitted for this role'},403);const f=await gh(env,'content/events.json');const d=JSON.parse(new TextDecoder().decode(un64(f.content.replace(/\s/g,''))));const events=d.events||[];if(['rabbi','secretary'].includes(role)&&env.CTI_PRIVATE_SETTINGS){for(const e of events)e.zoomUrl=(await env.CTI_PRIVATE_SETTINGS.get('event:zoom:'+e.id,'json'))?.url||''}return respond({events})}
if(url.pathname==='/events/add'&&request.method==='POST'){
 if(!permitted(role,routeArea(url.pathname)||'history'))return respond({error:'Access not permitted for this role'},403);
 const b=await request.json();
 if(b.zoomUrl!==undefined){if(!['rabbi','secretary'].includes(role))return respond({error:'Forbidden'},403);if(!env.CTI_PRIVATE_SETTINGS)return respond({error:'Private settings unavailable'},503);if(typeof b.zoomUrl!=='string'||b.zoomUrl.length>2048)return respond({error:'Invalid Zoom URL'},400);if(b.zoomUrl.trim()){try{const z=new URL(b.zoomUrl.trim());if(z.protocol!=='https:'||!/(^|\.)zoom\.us$/.test(z.hostname)||z.username||z.password||z.port)throw Error()}catch{return respond({error:'Enter a valid HTTPS Zoom URL'},400)}}}
 if(typeof b.title!=='string'||!b.title.trim()||b.title.length>140||typeof b.date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(b.date)||Number(b.date.slice(0,4))<2000||Number.isNaN(Date.parse(b.date+'T12:00:00Z'))||new Date(b.date+'T12:00:00Z').toISOString().slice(0,10)!==b.date)return respond({error:'A valid event name and date are required'},400);
 for(const [k,max] of [['time',80],['endTime',80],['location',160],['description',1500]])if(typeof b[k]!=='string'||b[k].length>max)return respond({error:'Invalid '+k},400);
 if(!validEventDate(b.date)||!validEventDate(b.endDate||b.date)||(b.endDate&&b.endDate<b.date)||!validEventTime(b.time)||!validEventTime(b.endTime))return respond({error:'Check event dates and times'},400);const f=await gh(env,'content/events.json'),d=JSON.parse(new TextDecoder().decode(un64(f.content.replace(/\s/g,''))));if(!Array.isArray(d.events))d.events=[];
 if(d.events.some(e=>e.date===b.date&&e.title.toLowerCase().trim()===b.title.toLowerCase().trim()))return respond({error:'An event with that title and date already exists'},409);
 const id='event-'+crypto.randomUUID();
 d.events.push({id,title:b.title.trim(),date:b.date,time:b.time.trim(),endDate:b.endDate||'',endTime:b.endTime.trim(),location:b.location.trim(),description:b.description.trim()});
 await save(env,'content/events.json',JSON.stringify(d,null,2)+'\n',f.sha,'Add upcoming CTI event: '+b.title.trim());if(b.zoomUrl!==undefined)await env.CTI_PRIVATE_SETTINGS.put('event:zoom:'+id,JSON.stringify({url:b.zoomUrl.trim()}));return respond({ok:true});
}
if(url.pathname==='/events/edit'&&request.method==='POST'){
 if(!permitted(role,routeArea(url.pathname)||'history'))return respond({error:'Access not permitted for this role'},403);
 const b=await request.json();
 if(b.zoomUrl!==undefined){if(!['rabbi','secretary'].includes(role))return respond({error:'Forbidden'},403);if(!env.CTI_PRIVATE_SETTINGS)return respond({error:'Private settings unavailable'},503);if(typeof b.zoomUrl!=='string'||b.zoomUrl.length>2048)return respond({error:'Invalid Zoom URL'},400);if(b.zoomUrl.trim()){try{const z=new URL(b.zoomUrl.trim());if(z.protocol!=='https:'||!/(^|\.)zoom\.us$/.test(z.hostname)||z.username||z.password||z.port)throw Error()}catch{return respond({error:'Enter a valid HTTPS Zoom URL'},400)}}}
 if(typeof b.id!=='string'||typeof b.originalDate!=='string'||typeof b.originalTitle!=='string'||typeof b.title!=='string'||!b.title.trim()||b.title.length>140||typeof b.date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(b.date)||Number(b.date.slice(0,4))<2000||!Number.isFinite(Date.parse(b.date+'T12:00:00Z'))||new Date(b.date+'T12:00:00Z').toISOString().slice(0,10)!==b.date)return respond({error:'Enter a valid event name and date'},400);
 for(const [k,max] of [['time',80],['endTime',80],['location',160],['description',1500]])if(typeof b[k]!=='string'||b[k].length>max)return respond({error:'Invalid '+k},400);
 if(!validEventDate(b.date)||!validEventDate(b.endDate||b.date)||(b.endDate&&b.endDate<b.date)||!validEventTime(b.time)||!validEventTime(b.endTime))return respond({error:'Check event dates and times'},400);const f=await gh(env,'content/events.json'),d=JSON.parse(new TextDecoder().decode(un64(f.content.replace(/\s/g,''))));
 const e=d.events.find(x=>x.id===b.id&&x.date===b.originalDate&&x.title===b.originalTitle);
 if(!e)return respond({error:'Event changed since you opened it. Reload and try again.'},409);
 if(d.events.some(x=>x.id!==b.id&&x.date===b.date&&x.title.toLowerCase().trim()===b.title.toLowerCase().trim()))return respond({error:'An event with that name and date already exists'},409);
 Object.assign(e,{title:b.title.trim(),date:b.date,time:b.time.trim(),endDate:b.endDate||'',endTime:b.endTime.trim(),location:b.location.trim(),description:b.description.trim()});
 await save(env,'content/events.json',JSON.stringify(d,null,2)+'\n',f.sha,'Edit CTI event: '+e.title);
 if(b.zoomUrl!==undefined)await env.CTI_PRIVATE_SETTINGS.put('event:zoom:'+e.id,JSON.stringify({url:b.zoomUrl.trim()}));return respond({ok:true});
}
if(url.pathname==='/events/delete'&&request.method==='POST'){
 if(!permitted(role,routeArea(url.pathname)||'history'))return respond({error:'Access not permitted for this role'},403);const b=await request.json();
 if(typeof b.id!=='string'||typeof b.date!=='string'||typeof b.title!=='string')return respond({error:'Invalid event'},400);
 if(!validEventDate(b.date))return respond({error:'Check event dates and times'},400);const f=await gh(env,'content/events.json'),d=JSON.parse(new TextDecoder().decode(un64(f.content.replace(/\s/g,''))));const i=d.events.findIndex(e=>e.id===b.id&&e.date===b.date&&e.title===b.title);
 if(i<0)return respond({error:'Event no longer exists. Reload the list.'},409);d.events.splice(i,1);
 await save(env,'content/events.json',JSON.stringify(d,null,2)+'\n',f.sha,'Remove CTI event: '+b.title);if(env.CTI_PRIVATE_SETTINGS)await env.CTI_PRIVATE_SETTINGS.delete('event:zoom:'+b.id);return respond({ok:true});
}
if(url.pathname==='/unsubscribe/request'&&request.method==='POST'){
 if(!env.CTI_MAILING_LISTS||!env.RESEND_API_KEY||!env.CTI_ANNOUNCE_EMAIL_FROM)return respond({error:'Unsubscribe service is not configured'},503);
 const body=await request.json();const email=String(body.email||'').trim().toLowerCase();
 if(email.length>254||!(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)))return respond({error:'Enter a valid email address'},400);
 const db=env.CTI_V2_DB;if(!db)return respond({error:'Database unavailable'},503);
 const known=await db.prepare("SELECT 1 FROM contact_methods WHERE lower(method_type)='email' AND lower(trim(value))=? LIMIT 1").bind(email).first();
 if(known){
  const token=crypto.randomUUID()+crypto.randomUUID();
  await env.CTI_MAILING_LISTS.put('unsubscribe-token:'+token,email,{expirationTtl:3600});
  const link=site+'/unsubscribe.html?token='+encodeURIComponent(token);
  const response=await sendResend(env,{method:'POST',headers:{authorization:'Bearer '+env.RESEND_API_KEY,'content-type':'application/json'},body:JSON.stringify({from:env.CTI_ANNOUNCE_EMAIL_FROM,to:[email],subject:'Confirm your CTI email unsubscribe',text:'To unsubscribe from CTI congregational and D’var Torah emails, please confirm here:\n'+link+'\n\nThis does not affect individual Meldatho reminders. If you did not request this, ignore this message.'})});
  if(!response.ok)return respond({error:'Unable to send confirmation email'},502);
 }
 return respond({ok:true,message:'If that address is subscribed, a confirmation link has been emailed.'});
}
if(url.pathname==='/unsubscribe/confirm'&&request.method==='POST'){
 if(!env.CTI_MAILING_LISTS)return respond({error:'Unsubscribe service is not configured'},503);
 const body=await request.json();const token=String(body.token||'');
 if(!/^[0-9a-f-]{72}$/.test(token))return respond({error:'Invalid or expired confirmation link'},400);
 const key='unsubscribe-token:'+token;const email=await env.CTI_MAILING_LISTS.get(key);
 if(!email)return respond({error:'Invalid or expired confirmation link'},400);
 await env.CTI_MAILING_LISTS.put('unsubscribed:'+email,new Date().toISOString());
 await env.CTI_V2_DB.prepare("INSERT OR IGNORE INTO comm_address_suppression(email,reason) VALUES(?,'unsubscribe')").bind(email.trim().toLowerCase()).run();
 await env.CTI_MAILING_LISTS.delete(key);
 return respond({ok:true,message:'You have been unsubscribed from CTI congregational and D’var Torah emails.'});
}
if(url.pathname==='/mailing-list'&&(request.method==='GET'||request.method==='POST')){
 if(!permitted(role,routeArea(url.pathname)||'history'))return respond({error:'Access not permitted for this role'},403);
 if(!env.CTI_MAILING_LISTS)return respond({error:'Private mailing-list storage is not configured'},503);
 const key='congregation';
 if(request.method==='GET'){
  const emails=JSON.parse(await env.CTI_MAILING_LISTS.get(key)||'[]');
  const records=await Promise.all((Array.isArray(emails)?emails:[]).map(async email=>({email,doNotSend:!!(await env.CTI_MAILING_LISTS.get('unsubscribed:'+email))})));
  return respond({emails:Array.isArray(emails)?emails:[],records});
 }
 const body=await request.json();
 if(body.confirm!==true||!Array.isArray(body.emails)||body.emails.length>10000)return respond({error:'Confirm a valid mailing list'},400);
 const emails=[...new Set(body.emails.map(s=>typeof s==='string'?s.trim().toLowerCase():'').filter(Boolean))].sort();
 if(emails.some(s=>s.length>254||!(/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(s))))return respond({error:'Invalid email address'},400);

 await env.CTI_MAILING_LISTS.put(key,JSON.stringify(emails));
 return respond({ok:true,emails});
}
// Unified email workflow. Sending is deliberately gated until domain verification and live testing.
if(url.pathname==='/congregational-email/config'&&request.method==='POST'){
 if(role!=='rabbi')return respond({error:'Rabbi access required'},403);
 if(!env.CTI_MAILING_LISTS)return respond({error:'Configuration storage unavailable'},503);
 const b=await request.json();
 if(b.confirm!==true||typeof b.explicitReplyTo!=='boolean')return respond({error:'Confirm Reply-To policy change'},400);
 await env.CTI_MAILING_LISTS.put('email-config:explicit-reply-to',String(b.explicitReplyTo));
 return respond({ok:true,explicitReplyTo:b.explicitReplyTo,deliveryEnabled:false});
}
if(url.pathname==='/congregational-email/config'&&request.method==='GET'){
 if(!permitted(role,'email'))return respond({error:'Access not permitted'},403);
 const explicitReplyTo=env.CTI_REQUIRE_EXPLICIT_REPLY_TO==='true'||(await env.CTI_MAILING_LISTS?.get('email-config:explicit-reply-to'))==='true';
 return respond({ok:true,provider:'Resend',configured:!!(env.RESEND_API_KEY&&env.CTI_ANNOUNCE_EMAIL_FROM),sender:env.CTI_ANNOUNCE_EMAIL_FROM||null,fixedRabbiReplyTo:'rabbi@ctipeabody.org',editableReplyToDefault:explicitReplyTo?'':'notifications@ctipeabody.org',explicitReplyTo,testEnabled:role==='rabbi'&&env.EMAIL_ENABLED==='true'&&env.CTI_TEST_EMAIL_ENABLED==='true'&&!!env.RESEND_API_KEY&&!!env.CTI_ANNOUNCE_EMAIL_FROM&&!!env.CTI_TEST_EMAIL_TO,testRecipient:role==='rabbi'?env.CTI_TEST_EMAIL_TO||null:null,deliveryEnabled:false});
}
if(url.pathname==='/congregational-email/history'&&request.method==='GET'){
 if(!permitted(role,'email'))return respond({error:'Access not permitted'},403);
 const db=env.CTI_V2_DB;if(!db)return respond({error:'Persons database unavailable'},503);
 const rows=(await db.prepare("SELECT category,occurrence_key,status,COUNT(*) AS count,MIN(created_at) AS created_at FROM comm_delivery_history WHERE occurrence_key LIKE 'email:%' GROUP BY category,occurrence_key,status ORDER BY created_at DESC LIMIT 200").all()).results;
 const installed=await db.prepare("SELECT name FROM sqlite_master WHERE name='comm_email_campaigns' AND type='table'").first();
 const campaigns=installed?(await db.prepare("SELECT campaign_key,category,subject,recipient_count,status,created_at FROM comm_email_campaigns ORDER BY created_at DESC LIMIT 100").all()).results:[];
 return respond({ok:true,rows,campaigns,queueInstalled:!!installed,deliveryEnabled:false});
}
if(url.pathname==='/congregational-email/history'&&request.method==='POST'){
 if(role!=='rabbi')return respond({error:'Rabbi access required'},403);
 const db=env.CTI_V2_DB;if(!db)return respond({error:'Persons database unavailable'},503);
 const b=await request.json();
 if(b.action==='recover'){
  if(b.confirm!==true||typeof b.campaignKey!=='string'||!/^email:[a-f0-9]{64}$/.test(b.campaignKey))return respond({error:'Explicit recovery confirmation required'},400);
  // Recovery is allowed only while the campaign processor is hard-locked.
  if(env.CTI_CAMPAIGN_QUEUE_ENABLED==='true')return respond({error:'Disable campaign scheduling before recovery'},409);
  const result=await db.prepare("UPDATE comm_email_campaigns SET status='paused' WHERE campaign_key=? AND status='processing'").bind(b.campaignKey).run();
  if(result.meta?.changes!==1)return respond({error:'No interrupted processing campaign found'},409);
  return respond({ok:true,status:'paused',deliveryAttempted:false});
 }
 if(b.action==='reconcile'){
  if(b.confirm!==true||typeof b.campaignKey!=='string'||!/^email:[a-f0-9]{64}$/.test(b.campaignKey))return respond({error:'Explicit reconciliation confirmation required'},400);
  if(!env.RESEND_API_KEY)return respond({error:'Provider configuration unavailable'},503);
  const records=(await db.prepare("SELECT delivery_id,provider_id FROM comm_delivery_history WHERE occurrence_key=? AND provider_id IS NOT NULL ORDER BY delivery_id LIMIT 20").bind(b.campaignKey).all()).results;
  const outcomes=[];
  for(const row of records){
   if(!/^[a-zA-Z0-9-]{1,128}$/.test(row.provider_id))continue;
   try{
    const response=await fetch('https://api.resend.com/emails/'+encodeURIComponent(row.provider_id),{headers:{authorization:'Bearer '+env.RESEND_API_KEY}});
    if(!response.ok){outcomes.push({deliveryId:row.delivery_id,status:'unavailable'});continue}
    const data=await response.json();
    const status=String(data.last_event||'unknown');
    if(data.id!==row.provider_id){outcomes.push({deliveryId:row.delivery_id,status:'receipt mismatch'});continue}
    const known=['sent','delivered','delivery_delayed','bounced','complained','failed','opened','clicked','scheduled','canceled'];
    if(!known.includes(status)){outcomes.push({deliveryId:row.delivery_id,status:'unknown'});continue}
    await db.prepare("INSERT INTO comm_provider_outcomes(delivery_id,provider_id,last_event,checked_at) VALUES(?,?,?,CURRENT_TIMESTAMP) ON CONFLICT(delivery_id) DO UPDATE SET provider_id=excluded.provider_id,last_event=CASE WHEN comm_provider_outcomes.last_event IN ('bounced','complained') THEN comm_provider_outcomes.last_event ELSE excluded.last_event END,checked_at=CURRENT_TIMESTAMP").bind(row.delivery_id,row.provider_id,status).run();
    outcomes.push({deliveryId:row.delivery_id,status});
   }catch{outcomes.push({deliveryId:row.delivery_id,status:'unavailable'})}
  }
  return respond({ok:true,outcomes,readOnly:false,deliveryAttempted:false,limit:20});
 }
 if(b.confirm!==true||b.action!=='cancel'||typeof b.campaignKey!=='string'||!/^email:[a-f0-9]{64}$/.test(b.campaignKey))return respond({error:'Explicit campaign cancellation required'},400);
 const result=await db.prepare("UPDATE comm_email_campaigns SET status='cancelled' WHERE campaign_key=? AND status IN ('queued','paused')").bind(b.campaignKey).run();
 if(result.meta?.changes!==1)return respond({error:'Campaign not cancellable; processing or interrupted campaigns require reconciliation'},409);
 return respond({ok:true,status:'cancelled'});
}
if(url.pathname==='/rabbinical-recipients'&&request.method==='GET'){
 const role=await verify(request,env);if(role!=='rabbi')return respond({error:'Rabbi access required'},403);
 const db=env.CTI_V2_DB;if(!db)return respond({error:'Persons database unavailable'},503);

 const rows=(await db.prepare("SELECT p.person_id,p.display_name,c.value AS email FROM persons p JOIN contact_methods c ON c.person_id=p.person_id WHERE p.life_status='living' AND lower(c.method_type)='email' ORDER BY p.display_name").all()).results;
 return respond({people:rows.filter(x=>/^[^\s<>@,;]+@[^\s<>@,;]+\.[^\s<>@,;]+$/.test(String(x.email||'').trim()))});
}
if(url.pathname==='/congregational-email'&&request.method==='POST'){
 if(!permitted(role,routeArea(url.pathname)||'history'))return respond({error:'Access not permitted for this role'},403);
 if(!env.CTI_MAILING_LISTS)return respond({error:'Mailing list storage is not configured'},503);
 const b=await request.json();
 if(!['shabbat','newsletter','event','custom','rabbinical'].includes(b.type)||typeof b.subject!=='string'||!b.subject.trim()||b.subject.length>200||typeof b.html!=='string'||b.html.length>80000||typeof b.text!=='string'||b.text.length>20000)return respond({error:'Invalid email draft'},400);
 if(!/^<(div|table)[\s>]/i.test(b.html.trim())||!b.html.includes('unsubscribe.html'))return respond({error:'Email template or unsubscribe link is missing'},400);
 if(b.type==='rabbinical'&&role!=='rabbi')return respond({error:'Rabbi access required'},403);
 const fixedReply=b.type==='rabbinical';
 const explicitReplyTo=env.CTI_REQUIRE_EXPLICIT_REPLY_TO==='true'||(await env.CTI_MAILING_LISTS.get('email-config:explicit-reply-to'))==='true';
 const replyTo=fixedReply?'rabbi@ctipeabody.org':String(b.replyTo??(explicitReplyTo?'':'notifications@ctipeabody.org')).trim();
 if(!/^[^\s<>@,;]+@[^\s<>@,;]+\.[^\s<>@,;]+$/.test(replyTo))return respond({error:'Enter a valid Reply-To email address'},400);
 if(fixedReply&&b.replyTo!==undefined&&b.replyTo!==replyTo)return respond({error:'Rabbinical Reply-To is fixed'},400);
 let eventAttachment=null,attachmentRevision=null;
 if(b.type==='event'){
  if(typeof b.eventId!=='string'||!b.eventId)return respond({error:'Select a published event'},400);
  const f=await gh(env,'content/events.json');const d=JSON.parse(new TextDecoder().decode(un64(f.content.replace(/\s/g,''))));const event=(d.events||[]).find(e=>e.id===b.eventId);
  if(!event)return respond({error:'Event not found'},404);
  attachmentRevision=JSON.stringify(event);
  try{eventAttachment={filename:'event.ics',content:githubBase64(enc.encode(eventCalendar(event))),content_type:'text/calendar'};}catch(e){return respond({error:e.message},400)}
 }
 let newsletterAttachment=null;
 if(b.type==='newsletter'){
  if(typeof b.issueUrl!=='string'||!/^assets\/newsletters\/[0-9]{4}\/[a-zA-Z0-9._-]+\.pdf$/.test(b.issueUrl))return respond({error:'Select a valid archived newsletter PDF'},400);
  const archiveFile=await gh(env,'content/newsletters.json');
  const archive=JSON.parse(new TextDecoder().decode(un64(archiveFile.content.replace(/\s/g,''))));
  const issue=(archive.issues||[]).find(x=>x.url===b.issueUrl);
  if(!issue)return respond({error:'Selected newsletter is not in the archive'},404);
  const site=siteOrigin(env)+'/';
  if(!b.html.includes(site+b.issueUrl))return respond({error:'Newsletter email must link to the same selected PDF that will be attached'},400);
  if(['send','preflight','test'].includes(b.action)){
   const pdf=await gh(env,b.issueUrl);attachmentRevision=pdf.sha;
   if(pdf.size>7*1024*1024)return respond({error:'Newsletter PDF exceeds the 7 MB attachment limit'},400);
   const base64=pdf.content.replace(/\s/g,'');
   if(!base64||pdf.encoding!=='base64')return respond({error:'Archived newsletter PDF is unavailable'},503);
   newsletterAttachment={filename:b.issueUrl.split('/').pop(),content:base64};
  }
 }else if(b.issueUrl)return respond({error:'PDF archive selection is reserved for newsletter emails'},400);
 if(!['custom','rabbinical'].includes(b.type)&&b.attachments?.length)return respond({error:'Direct attachments are available only for custom emails'},400);
 if(['custom','rabbinical'].includes(b.type)&&b.attachments!==undefined){
  if(!Array.isArray(b.attachments)||b.attachments.length>5)return respond({error:'Maximum 5 custom attachments'},400);
  let total=0;
  for(const file of b.attachments){
   if(!file||typeof file.filename!=='string'||!(/^[a-zA-Z0-9 _().-]{1,120}\.(pdf|jpe?g|png|txt|docx?|xlsx|zip)$/i.test(file.filename))||typeof file.content!=='string'||!/^[A-Za-z0-9+/]*={0,2}$/.test(file.content))return respond({error:'Invalid custom attachment filename or content'},400);
   const bytes=Math.floor(file.content.length*3/4)-(file.content.endsWith('==')?2:file.content.endsWith('=')?1:0);
   if(bytes>7*1024*1024)return respond({error:'Custom attachment exceeds 7 MB'},400);
   total+=bytes;
  }
  if(total>7*1024*1024)return respond({error:'Custom attachments exceed 7 MB total'},400);
 }

 const db=env.CTI_V2_DB;if(!db)return respond({error:'Persons database unavailable'},503);

 const defaultName=b.type==='shabbat'?'Service Notifications':b.type==='event'?'Events':b.type==='newsletter'?'Newsletter':'Dvar Torah';
const flexible=['rabbinical','custom'].includes(b.type),individual=b.type==='rabbinical'&&b.recipientMode==='person';
if(b.type==='rabbinical'&&!['person','list'].includes(b.recipientMode))return respond({error:'Select recipient mode'},400);
if(b.type==='rabbinical'&&['custom-9b24565a-3e80-4a9c-a70a-69d109e89f02','custom-5f4f351d-3a1d-4d9a-82b7-5e15c4b4d23f'].includes(b.templateId)&&!individual)return respond({error:'Pastoral templates require an individual recipient'},400);
if(b.audience!==undefined&&(!flexible||individual||typeof b.audience!=='string'))return respond({error:'Invalid audience for email type'},400);
const templateNames={newsletter:'Newsletter',torah:'Dvar Torah',service:'Service Notifications',event:'Events'};
const selected=individual?null:await db.prepare('SELECT group_id FROM person_groups WHERE group_id=? OR name=?').bind(b.audience||'',templateNames[b.audience]||(!b.audience?defaultName:'')).first();
if(!individual&&!selected)return respond({error:'Unknown Group'},400);
const category=individual?'rabbinical-person':selected.group_id;
 let records;
 if(individual){
  if(typeof b.personId!=='string'||typeof b.recipientEmail!=='string')return respond({error:'Select a person and email address'},400);
  const email=b.recipientEmail.trim().toLowerCase();
  if(!/^[^\s<>@,;]+@[^\s<>@,;]+\.[^\s<>@,;]+$/.test(email))return respond({error:'Invalid email'},400);
  const p=await db.prepare("SELECT p.person_id,p.display_name FROM persons p JOIN contact_methods c ON c.person_id=p.person_id WHERE p.person_id=? AND p.life_status='living' AND lower(c.method_type)='email' AND lower(trim(c.value))=?").bind(b.personId,email).first();
  if(!p)return respond({error:'Recipient no longer available'},409);
  const verification=await db.prepare("SELECT name FROM sqlite_master WHERE name='email_verification' AND type='table'").first();
  const invalid=verification&&(await db.prepare("SELECT status FROM email_verification WHERE email=?").bind(email).first())?.status==='invalid';
  const outcomes=await db.prepare("SELECT name FROM sqlite_master WHERE name='comm_provider_outcomes' AND type='table'").first();
  const blocked=outcomes&&await db.prepare("SELECT 1 FROM comm_delivery_history h JOIN comm_provider_outcomes o ON o.delivery_id=h.delivery_id WHERE lower(h.recipient)=? AND o.last_event IN ('bounced','complained') LIMIT 1").bind(email).first();
  const eligible=!invalid&&!blocked&&!await env.CTI_MAILING_LISTS.get('unsubscribed:'+email);
  records=[{email,eligible,people:[{name:p.display_name,eligible}]}];
 }else{
  if(flexible&&!b.audience)return respond({error:'Explicit audience selection required'},400);
  records=(await v2GroupRecipients(db,env,category)).result;
 }
 const unique=records.map(x=>x.email);
 const recipients=records.filter(x=>x.eligible).map(x=>x.email);
 const configured=!!(env.RESEND_API_KEY&&env.CTI_ANNOUNCE_EMAIL_FROM);
 const enabled=false; // Keep sending locked until verified sender and controlled delivery tests.
 const digest=async value=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(JSON.stringify(value))))).map(v=>v.toString(16).padStart(2,'0')).join('');
 const draftHash=await digest([b.type,b.subject,b.html,b.text,b.eventId,b.issueUrl,b.attachments,replyTo,category,attachmentRevision,b.personId,b.recipientEmail,b.templateId]);
 const reviewFingerprint=await digest([draftHash,recipients,env.CTI_ANNOUNCE_EMAIL_FROM||null]);

 if(b.action==='preflight')return respond({ok:true,total:unique.length,suppressed:records.filter(x=>!x.eligible).length,recipientSource:'persons',reviewFingerprint,category,recipients:records.filter(x=>x.eligible).map(x=>({email:x.email,names:x.people.filter(p=>p.eligible).map(p=>p.name)})),eligible:recipients.length,configured,enabled,testEnabled:role==='rabbi'&&configured&&env.CTI_TEST_EMAIL_ENABLED==='true'&&env.EMAIL_ENABLED==='true',testRecipient:role==='rabbi'?env.CTI_TEST_EMAIL_TO||null:null,sender:env.CTI_ANNOUNCE_EMAIL_FROM||null,siteOrigin:siteOrigin(env),replyTo,attachmentCount:b.type==='custom'?(b.attachments||[]).length:['newsletter','event'].includes(b.type)?1:0,attachmentBytes:b.type==='custom'?(b.attachments||[]).reduce((n,f)=>n+Math.floor(f.content.length*3/4)-(f.content.endsWith('==')?2:f.content.endsWith('=')?1:0),0):null});
 if(b.action==='test'){
  if(role!=='rabbi'||b.confirm!==true)return respond({error:'Rabbi test confirmation required'},403);
  if(!configured||env.CTI_TEST_EMAIL_ENABLED!=='true'||env.EMAIL_ENABLED!=='true')return respond({error:'Test delivery is disabled'},503);
  const to=String(env.CTI_TEST_EMAIL_TO||'').trim().toLowerCase();
  if(!/^[^\s<>@,;]+@[^\s<>@,;]+\.[^\s<>@,;]+$/.test(to)||b.testRecipient!==to)return respond({error:'Confirm the configured test address'},400);
  if(b.reviewFingerprint!==reviewFingerprint)return respond({error:'Review the exact message again'},409);
  if(b.testAttempt!==undefined&&!/^[a-f0-9-]{36}$/i.test(b.testAttempt))return respond({error:'Invalid test attempt'},400);
  const payload={from:env.CTI_ANNOUNCE_EMAIL_FROM,to:[to],subject:'[CTI TEST] '+b.subject.trim(),html:b.html,text:b.text,...(replyTo?{reply_to:replyTo}:{}),...(eventAttachment?{attachments:[eventAttachment]}:newsletterAttachment?{attachments:[newsletterAttachment]}:['custom','rabbinical'].includes(b.type)&&b.attachments?.length?{attachments:b.attachments}:{})};
  const response=await sendResend(env,{method:'POST',headers:{authorization:'Bearer '+env.RESEND_API_KEY,'content-type':'application/json','Idempotency-Key':'cti-test-'+await digest([draftHash,to,env.CTI_ANNOUNCE_EMAIL_FROM,b.testAttempt||null])},body:JSON.stringify(payload)});
  if(!response.ok)return respond({error:'Test submission not confirmed',providerStatus:response.status},502);
  const receipt=await response.json();if(!receipt.id)return respond({error:'Test receipt missing; inspect provider before retrying'},502);
  return respond({ok:true,test:true,providerId:receipt.id,recipient:to});
 }
 if(b.action!=='send'||b.confirm!==true)return respond({error:'Explicit send confirmation required'},400);
 if(!configured||!enabled)return respond({error:'Live sending is locked pending verified DNS, provider setup, and durable delivery safeguards'},503);
 if(!recipients.length)return respond({error:'No eligible recipients'},400);
 if(recipients.length>500)return respond({error:'Campaign exceeds current 500-recipient reservation limit'},400);
 const sender=env.CTI_ANNOUNCE_EMAIL_FROM;
 if(!/^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(sender)&&!/^.{1,80}<[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+>$/.test(sender))return respond({error:'Invalid sender configuration'},503);
 const site=siteOrigin(env)+'/';
 if(!b.html.includes(site+'unsubscribe.html'))return respond({error:'Unsubscribe URL must match configured website origin'},400);
 if(b.reviewFingerprint!==reviewFingerprint)return respond({error:'Message, attachment, sender or recipients changed. Review again before sending.'},409);
 // Persist the immutable campaign and all recipients in one atomic D1 batch.
 const campaignKey='email:'+draftHash;
 const payload={from:sender,subject:b.subject.trim(),html:b.html,text:b.text,...(replyTo?{reply_to:replyTo}:{}),...(eventAttachment?{attachments:[eventAttachment]}:newsletterAttachment?{attachments:[newsletterAttachment]}:['custom','rabbinical'].includes(b.type)&&b.attachments?.length?{attachments:b.attachments}:{})};
 const attachmentClaims=[];
 if(payload.attachments){
  payload.attachments=await Promise.all(payload.attachments.map(async (file,index)=>{
   const content=file.content;
   const digest=await dbDigest(content);
   let count=0;
   for(let offset=0;offset<content.length;offset+=240000){
    attachmentClaims.push(db.prepare("INSERT INTO comm_email_attachment_chunks(campaign_key,attachment_index,chunk_index,content) VALUES(?,?,?,?)").bind(campaignKey,index,count++,content.slice(offset,offset+240000)));
   }
   const {content:discard,...metadata}=file;
   return {...metadata,chunkCount:count,contentDigest:digest};
  }));
 }
 const serialized=JSON.stringify(payload);
 if(enc.encode(serialized).length>1800000)return respond({error:'Campaign exceeds current durable storage limit'},400);
 const claims=[db.prepare("INSERT INTO comm_email_campaigns(campaign_key,category,subject,review_fingerprint,payload_json,recipient_count) VALUES(?,?,?,?,?,?)").bind(campaignKey,category,b.subject,reviewFingerprint,serialized,recipients.length),...attachmentClaims,...recipients.map(email=>db.prepare("INSERT INTO comm_delivery_history(delivery_id,category,recipient,occurrence_key,status) VALUES(?,?,?,?, 'pending')").bind(crypto.randomUUID(),category,email,campaignKey))];
 try{await db.batch(claims)}catch(e){return respond({error:'Unable to reserve campaign. Check delivery history before retrying.'},409)}
 return respond({ok:true,status:'queued',campaignKey,eligible:recipients.length,submitted:0},202);
}
if(url.pathname==='/newsletter/email'&&request.method==='POST'){
 if(!permitted(role,routeArea(url.pathname)||'history'))return respond({error:'Access not permitted for this role'},403);
 if(env.EMAIL_ENABLED!=='true')return respond({error:'Email delivery disabled'},503);
 const b=await request.json();
 if(typeof b.issueUrl!=='string'||b.confirm!==true)return respond({error:'Confirm the selected newsletter before emailing the congregation'},400);
 if(!env.RESEND_API_KEY||!env.CTI_MAILING_LISTS||!env.CTI_ANNOUNCE_EMAIL_FROM)return respond({error:'Congregational email service is not configured'},503);
 const file=await gh(env,'content/newsletters.json');
 const archive=JSON.parse(new TextDecoder().decode(un64(file.content.replace(/\s/g,''))));
 const issue=archive.issues.find(i=>i.url===b.issueUrl);
 if(!issue)return respond({error:'Newsletter is not in the published archive'},404);
 if(!/^assets\/newsletters\/[0-9]{4}\/[a-zA-Z0-9._-]+\.pdf$/.test(issue.url))return respond({error:'Invalid archived newsletter path'},400);
 const db=env.CTI_V2_DB;if(!db)return respond({error:'Database unavailable'},503);
 const group=await db.prepare('SELECT group_id FROM person_groups WHERE name=?').bind('Newsletter').first();
 if(!group)return respond({error:'Group unavailable'},503);
 const recipients=(await v2GroupRecipients(db,env,group.group_id)).result.filter(r=>r.eligible).map(r=>r.email);
 if(!recipients.length)return respond({error:'Congregational newsletter mailing list is empty'},503);
 const key='newsletter-sent:'+issue.url;
 const prior=await env.CTI_MAILING_LISTS.get(key);
 if(prior)return respond({error:'This newsletter has already been emailed to the congregation. Sent record: '+prior},409);
 const sender=env.CTI_ANNOUNCE_EMAIL_FROM;
 const base=siteOrigin(env)+'/';
 const link=base+issue.url;
 const escape=s=>String(s).replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
 const title=escape(issue.title);
 const html='<div style="background:#f6f4ef;padding:30px 12px"><div style="max-width:620px;margin:auto;background:white;padding:32px;text-align:center;font-family:Georgia,serif;color:#193444"><img alt="Congregation Tifereth Israel" src="'+base+'assets/site/branding/CTI-WEB-001-logo-primary.png" style="max-width:155px;width:100%"><h1 style="font-size:27px">Buen Shabbat!</h1><p style="font-size:18px">The latest news from Congregation Tifereth Israel</p><div style="border-top:2px solid #b28b4e;margin:24px 0"></div><h2>'+title+'</h2><p>We are pleased to share our congregational newsletter with you.</p><p style="margin:28px"><a href="'+link+'" style="background:#174a66;color:white;padding:13px 24px;text-decoration:none;border-radius:4px">Read the Newsletter</a></p><p style="font-size:13px">If the button does not work, visit <a href="'+link+'">the newsletter PDF</a>.</p><p style="border-top:1px solid #d8c8a8;padding-top:20px">Congregation Tifereth Israel · Peabody, Massachusetts</p></div></div>';
 const textBody='Buen Shabbat!\n\n'+issue.title+'\n\nRead the Congregation Tifereth Israel newsletter:\n'+link+'\n\nWe know everyone receives more than enough email these days, and we do our best to keep our messages to a minimum. If you feel you are hearing from us too often, unsubscribe at '+base+'unsubscribe.html. We promise we will not take it personally!';
 const result=await sendResend(env,{method:'POST',headers:{authorization:'Bearer '+env.RESEND_API_KEY,'content-type':'application/json'},body:JSON.stringify({from:sender,to:[sender],bcc:recipients,subject:'CTI — '+issue.title,html,text:textBody})});
 const response=await result.json();
 if(!result.ok)return respond({error:'Newsletter email failed: '+(response.message||result.status)},502);
 await env.CTI_MAILING_LISTS.put(key,JSON.stringify({sentAt:new Date().toISOString(),recipientCount:recipients.length,resendId:response.id}));
 return respond({ok:true,title:issue.title,recipientCount:recipients.length,sentAt:new Date().toISOString()});
}
if(url.pathname==='/newsletter/upload'&&request.method==='POST'){
 if(!permitted(role,'history'))return respond({error:'Access not permitted'},403);
 const b=await request.json();
 if(typeof b.pdf!=='string'||b.pdf.length>10500000||!/^JVBERi0[A-Za-z0-9+/]*={0,2}$/.test(b.pdf))return respond({error:'Select a PDF smaller than 7 MB'},400);
 if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(b.month||''))return respond({error:'Enter a valid publication month and year'},400);
 const year=Number(b.month.slice(0,4)),volume=Number(b.volume),number=Number(b.issueNumber??b.number);
 if(year<1900||year>2100||!Number.isInteger(volume)||volume<1||volume>9999||!Number.isInteger(number)||number<1||number>99)return respond({error:'Year, volume, and issue number are required'},400);
 const bytes=un64(b.pdf);
 if(bytes.length>7*1024*1024||bytes.length<5||new TextDecoder().decode(bytes.slice(0,5))!=='%PDF-')return respond({error:'Invalid PDF file'},400);
 const date=b.month+'-01',path='assets/newsletters/'+year+'/'+year+'-vol'+volume+'-issue'+number+'.pdf';
 const title=new Date(date+'T12:00:00Z').toLocaleString('en-US',{month:'long',year:'numeric',timeZone:'UTC'})+' Newsletter';
 const index=await gh(env,'content/newsletters.json');
 const data=JSON.parse(new TextDecoder().decode(un64(index.content.replace(/\s/g,''))));
 if(!Array.isArray(data.issues))return respond({error:'Newsletter index is invalid'},503);
 if(data.issues.some(x=>x.url===path||x.year===year&&x.issue===number&&Number(String(x.volume||'').match(/Volume\s+(\d+)/i)?.[1])===volume))return respond({error:'This volume and issue already exists. Existing newsletters cannot be overwritten.'},409);
 let existing;
 try{existing=await gh(env,path)}catch(e){if(e.status!==404)throw e}
 if(existing)return respond({error:'The PDF already exists at this location. No files were changed.'},409);
 await gh(env,path,'PUT',{message:'Archive newsletter '+year+' volume '+volume+' issue '+number,content:b.pdf,branch:'main'});
 const issue={title,date,volume:'Volume '+volume+', No. '+number,year,issue:number,description:'CTI congregational newsletter.',url:path};
 data.issues.push(issue);
 data.issues.sort((a,b)=>String(b.date).localeCompare(String(a.date))||Number(b.issue||0)-Number(a.issue||0));
 try{await save(env,'content/newsletters.json',JSON.stringify(data,null,2)+'\n',index.sha,'Index newsletter '+year+' volume '+volume+' issue '+number)}
 catch(e){return respond({error:'PDF was saved, but the archive index could not be updated. Ask an administrator to reconcile '+path+'. '+e.message,path,indexPending:true},409)}
 return respond({ok:true,title,path,issue});
}

const decodeCollection=f=>JSON.parse(new TextDecoder().decode(un64(f.content.replace(/\s/g,''))));
const masterPath='content/collection-records.json';
const canApproveArchive=role=>role==='rabbi'||role==='secretary';
const masterFields={collection:12,status:20,title:180,date:100,caption:1500,description:10000,source:500,citation:3000,attribution:500,providedBy:500,archiveAcknowledgment:10000,transcript:150000,indexImage:500,archiveImage:500,restoredImage:500,thumbnailImage:500,pdf:500};
if(url.pathname==='/master/list'&&request.method==='GET'){
 if(!permitted(role,routeArea(url.pathname)||'history'))return respond({error:'Access not permitted for this role'},403);
 const f=await gh(env,masterPath);return respond(decodeCollection(f));
}
if(url.pathname==='/master/save'&&request.method==='POST'){
 if(!permitted(role,routeArea(url.pathname)||'history'))return respond({error:'Access not permitted for this role'},403);
 const b=await request.json(),f=await gh(env,masterPath),d=decodeCollection(f);
 const record=(d.items||[]).find(x=>x.id===b.id);
 if(!record)return respond({error:'Unknown record number'},404);
 if(typeof b.changes!=='object'||!b.changes||Array.isArray(b.changes))return respond({error:'Missing changes'},400);
 if(!canApproveArchive(role)&&Object.prototype.hasOwnProperty.call(b.changes,'status'))return respond({error:'Only Rabbi or Secretary can change archive publication status'},403);
 for(const [key,value] of Object.entries(b.changes)){
  if(!(key in masterFields)||typeof value!=='string'||value.length>masterFields[key])return respond({error:'Invalid '+key},400);
  if(key==='collection'&&!['gallery','archive'].includes(value))return respond({error:'Invalid collection'},400);
  if(key==='status'&&!['active','inactive','unapproved'].includes(value))return respond({error:'Invalid status'},400);
  if(['indexImage','archiveImage','restoredImage','thumbnailImage','pdf'].includes(key)&&value&&(!/^(assets\/|https:\/\/)/.test(value)||value.includes('..')))return respond({error:'Invalid file reference'},400);
  record[key]=value;
 }
 await save(env,masterPath,JSON.stringify(d,null,2)+'\n',f.sha,'Update CTI master record '+b.id);
 return respond({ok:true,id:b.id});
}
if(url.pathname==='/master/timeline'&&request.method==='POST'){
 if(!permitted(role,'history'))return respond({error:'Access not permitted for this role'},403);
 if(!canApproveArchive(role))return respond({error:'Timeline changes require Rabbi or Secretary access'},403);
 const b=await request.json();
 if(!Array.isArray(b.ids)||b.ids.length>2000||b.ids.some(id=>typeof id!=='string'||!/^CTI-\\d{3,}$/.test(id)))return respond({error:'Invalid timeline selection'},400);
 const f=await gh(env,masterPath),d=decodeCollection(f),known=new Set((d.items||[]).map(x=>x.id));
 if(b.ids.some(id=>!known.has(id)))return respond({error:'Unknown record in timeline selection'},400);
 const selected=new Set(b.ids);
 for(const record of d.items||[])record.showOnTimeline=selected.has(record.id);
 await save(env,masterPath,JSON.stringify(d,null,2)+'\n',f.sha,'Update CTI historical timeline selections');
 return respond({ok:true,count:selected.size});
}
if(url.pathname==='/master/upload'&&request.method==='POST'){
 if(!permitted(role,routeArea(url.pathname)||'history'))return respond({error:'Access not permitted for this role'},403);
 const b=await request.json(),f=await gh(env,masterPath),d=decodeCollection(f),record=(d.items||[]).find(x=>x.id===b.id);
 
 if(!record||!['originalImage','restoredImage','thumbnailImage','indexImage','archiveImage','pdf'].includes(b.slot))return respond({error:'Invalid record or file slot'},400);
 if(typeof b.name!=='string'||typeof b.data!=='string'||b.data.length>10000000)return respond({error:'File too large or invalid'},400);
 const ext=b.name.split('.').pop().toLowerCase();
 if(!['jpg','jpeg','png','webp','pdf'].includes(ext)||(b.slot==='pdf'&&ext!=='pdf')||(b.slot!=='pdf'&&ext==='pdf')||!/^[A-Za-z0-9+/]+={0,2}$/.test(b.data))return respond({error:'Invalid file type'},400);
 const type=b.slot==='pdf'?'PDF':b.slot==='originalImage'?'ORG':b.slot==='thumbnailImage'||b.slot==='indexImage'?'THM':'IMG';
 record.files=record.files||[];
 const slotFiles=record.files.filter(x=>x.slot===b.slot);
 const next=slotFiles.length+1;
 if(b.slot==='originalImage'&&slotFiles.length)return respond({error:'Archival original is immutable; additional originals require a separate source accession'},409);
 if(b.slot==='originalImage'&&typeof b.originalCaption!=='string')return respond({error:'Original caption transcription required; use an empty string if none'},400);
 if(b.slot==='originalImage'&&b.originalCaption.length>5000)return respond({error:'Original caption too long'},400);
 const path='assets/collections/'+record.id+'-'+type+'-'+'1'+(next>1?'-v'+next:'')+'.'+ext;
 await gh(env,path,'PUT',{message:'Preserve CTI original '+record.id,content:b.data,branch:'main'});
 const previous=record.files.findLast(x=>x.slot===b.slot&&x.active);
 if(previous){previous.active=false;previous.superseded=true;}
 record.files.push({slot:b.slot,path,originalName:b.name,active:true,version:next});
 record[b.slot]=path;
 if(b.slot==='originalImage'){record.originalImageCaption=b.originalCaption;record.preservationStatus='original-preserved';}
 if(b.slot==='thumbnailImage')record.indexImage=path;
 if(b.slot==='restoredImage')record.archiveImage=path;
 await save(env,masterPath,JSON.stringify(d,null,2)+'\n',f.sha,'Attach CTI numbered asset '+record.id);
 return respond({ok:true,path,id:record.id});
}
if(url.pathname==='/master/create'&&request.method==='POST'){
 if(!permitted(role,routeArea(url.pathname)||'history'))return respond({error:'Access not permitted for this role'},403);
 const b=await request.json();
 if(!['gallery','archive'].includes(b.collection))return respond({error:'Invalid collection'},400);
 const f=await gh(env,masterPath),d=decodeCollection(f),number=d.nextRecordNumber||1;
 const id='CTI-'+String(number).padStart(3,'0');
 d.nextRecordNumber=number+1;d.items=d.items||[];
 d.items.push({id,collection:b.collection,status:'unapproved',title:'New record',date:'',caption:'',description:'',source:'',citation:'',attribution:'',transcript:'',indexImage:'',archiveImage:'',originalImage:null,originalImageCaption:null,originalCaptionCorrections:[],restoredImage:null,thumbnailImage:null,preservationStatus:'awaiting-original-verification',imageVersions:[],thumbnailSpecification:{width:800,height:600,aspectRatio:'4:3',noAddedText:true,background:'appropriate neutral or complementary',retouched:true},pdf:null,sourcePage:null,originalFilenames:[],files:[]});
 await save(env,masterPath,JSON.stringify(d,null,2)+'\n',f.sha,'Create CTI master record '+id);
 return respond({ok:true,id});
}
if(['/collections/list','/collections/edit','/collections/status','/collections/submit'].includes(url.pathname)){
 return respond({error:'Legacy collection API retired; use the consolidated master collection administration.'},410);
}
const collectionPath='content/collection-submissions.json';

if(url.pathname==='/collections/list'&&request.method==='GET'){
 if(!permitted(role,routeArea(url.pathname)||'history'))return respond({error:'Access not permitted for this role'},403);
 const [index,gallery,archives]=await Promise.all([gh(env,collectionPath),gh(env,'content/gallery.json'),gh(env,'content/archive-additions.json')]);
 const state=decodeCollection(index),g=decodeCollection(gallery),a=decodeCollection(archives);
 return respond({items:state.items||[],visibility:state.visibility||{},gallery:g.items||[],archives:a.items||[]});
}
if(url.pathname==='/collections/edit'&&request.method==='POST'){
 if(!permitted(role,routeArea(url.pathname)||'history'))return respond({error:'Access not permitted for this role'},403);
 const b=await request.json();
 if(!['gallery','archive'].includes(b.collection)||typeof b.id!=='string'||b.id.length>500)return respond({error:'Invalid record'},400);
 const fields={title:180,date:60,description:3000,caption:1500,attribution:500,source:400,citation:2000,transcript:100000};
 const updates={};
 for(const [key,value] of Object.entries(b.changes||{})){
  if(!(key in fields)||typeof value!=='string'||value.length>fields[key])return respond({error:'Invalid field: '+key},400);
  updates[key]=value;
 }
 if(!Object.keys(updates).length)return respond({error:'No changes'},400);
 const f=await gh(env,collectionPath),d=decodeCollection(f);
 const record=(d.items||[]).find(x=>x.id===b.id&&x.collection===b.collection);
 if(record){Object.assign(record,updates);}
 else {
  const path=b.collection==='gallery'?'content/gallery.json':'content/archive-additions.json';
  const legacy=await gh(env,path),entries=decodeCollection(legacy);
  const item=(entries.items||[]).find(x=>(b.collection==='gallery'?x.image:x.id)===b.id);
  if(!item)return respond({error:'This special or static archive page cannot be edited here'},404);
  
   Object.assign(item,updates);
  await save(env,path,JSON.stringify(entries,null,2)+'\n',legacy.sha,'Update CTI collection record metadata');
  return respond({ok:true});
 }
 await save(env,collectionPath,JSON.stringify(d,null,2)+'\n',f.sha,'Update CTI collection record metadata');
 return respond({ok:true});
}
if(url.pathname==='/collections/status'&&request.method==='POST'){
 if(!permitted(role,routeArea(url.pathname)||'history'))return respond({error:'Access not permitted for this role'},403);
 const b=await request.json();
 if(!canApproveArchive(role))return respond({error:'Archive approval and deactivation require Rabbi or Secretary access'},403);
 if(!['gallery','archive'].includes(b.collection)||typeof b.id!=='string'||!['active','inactive'].includes(b.status))return respond({error:'Invalid status request'},400);
 const f=await gh(env,collectionPath),d=decodeCollection(f);d.visibility=d.visibility||{gallery:{},archive:{}};d.visibility.gallery=d.visibility.gallery||{};d.visibility.archive=d.visibility.archive||{};
 const record=(d.items||[]).find(x=>x.id===b.id&&x.collection===b.collection);
 let previous;
 if(record){previous=record.status||'unapproved';}
 else{
  const path=b.collection==='gallery'?'content/gallery.json':'content/archive-additions.json';
  const existing=decodeCollection(await gh(env,path));
  const legacyArchive=new Set(['press-1972-golden-anniversary.html','archives/archive-1976-sephardic-jews.html','archives/archive-1979-joseph-gibely-address.html','press-1981-still-growing.html','press-1992-origins.html','archives/archive-1995-ashkenazi-sephardic-traditions.html','archives/archive-1997-75th-anniversary.html','archives/archive-2001-constantinople-to-peabody.html','press-2012-milestones.html','archives/archive-2018-hershoff-letter.html','archives/archive-2019-sephardic-traditions.html','press/press-2022-centennial.html']);
  const found=(existing.items||[]).some(x=>(b.collection==='gallery'?x.image:x.id)===b.id)||(b.collection==='archive'&&legacyArchive.has(b.id));
  if(!found)return respond({error:'Item not found'},404);
  previous=d.visibility[b.collection][b.id]||'active';
 }
 if(!((previous==='unapproved'||previous==='inactive')&&b.status==='active'||previous==='active'&&b.status==='inactive'))return respond({error:'This status change is not allowed'},409);
 if(record)record.status=b.status;else d.visibility[b.collection][b.id]=b.status;
 await save(env,collectionPath,JSON.stringify(d,null,2)+'\n',f.sha,'Update CTI collection visibility');
 return respond({ok:true});
}
if(url.pathname==='/collections/submit'&&request.method==='POST'){
 if(!permitted(role,routeArea(url.pathname)||'history'))return respond({error:'Access not permitted for this role'},403);
 const b=await request.json();
 if(!['gallery','archive'].includes(b.collection))return respond({error:'Select Gallery or Archive'},400);
 for(const [key,max] of Object.entries({title:180,date:60,description:3000,source:400,citation:2000,attribution:500,caption:1500,transcript:100000}))
  if(typeof b[key]!=='string'||b[key].length>max)return respond({error:'Invalid '+key},400);
 if(!b.title.trim()||!b.caption.trim())return respond({error:'Title and caption are required'},400);
 if(!Array.isArray(b.files)||b.files.length<1||b.files.length>6)return respond({error:'Select one to six files'},400);
 if(b.collection==='archive'){
  if(!b.fileRoles||b.fileRoles.index!==0||b.fileRoles.original!==1||!Number.isInteger(b.fileRoles.index)||!Number.isInteger(b.fileRoles.original)||b.files.length<2||b.files.length>3||!(b.fileRoles.pdf===null||(b.fileRoles.pdf===2&&b.files.length===3)))return respond({error:'Archive requires index and original pictures, with optional PDF'},400);
  const image=/\\.(jpg|jpeg|png|webp)$/i;
  if(!image.test(b.files[0].name)||!image.test(b.files[1].name)||(b.files.length===3&&!/\\.pdf$/i.test(b.files[2].name)))return respond({error:'Choose two images and an optional PDF'},400);
 }

 let total=0;
 for(const file of b.files){
  if(typeof file.name!=='string'||typeof file.data!=='string'||!/^[-a-zA-Z0-9_. ]{1,120}\.(jpg|jpeg|png|webp|pdf)$/i.test(file.name)||!(/^[A-Za-z0-9+/]+={0,2}$/.test(file.data)))return respond({error:'Invalid file'},400);
  if(b.collection==='gallery'&&/\.pdf$/i.test(file.name))return respond({error:'Gallery accepts photographs only'},400);
  total+=file.data.length;
 }
 if(total>10000000)return respond({error:'Total file size exceeds approximately 7 MB'},400);
 const f=await gh(env,collectionPath),d=decodeCollection(f),id='cti-'+crypto.randomUUID(),paths=[];
 for(let i=0;i<b.files.length;i++){
  const ext=b.files[i].name.split('.').pop().toLowerCase(),path='assets/collections/'+id+'-'+(i+1)+'.'+ext;
  await gh(env,path,'PUT',{message:'Preserve CTI collection original '+id,content:b.files[i].data,branch:'main'});
  paths.push(path);
 }
 d.items=d.items||[];
 d.items.push({id,collection:b.collection,status:'unapproved',title:b.title.trim(),date:b.date.trim(),description:b.description.trim(),source:b.source.trim(),citation:b.citation.trim(),attribution:b.attribution.trim(),caption:b.caption.trim(),transcript:b.transcript.trim(),image:b.collection==='archive'?paths[1]:paths[0],indexImage:b.collection==='archive'?paths[0]:null,archiveImage:b.collection==='archive'?paths[1]:null,pdf:b.collection==='archive'&&paths[2]?paths[2]:null,files:paths,submittedAt:new Date().toISOString()});
 await save(env,collectionPath,JSON.stringify(d,null,2)+'\n',f.sha,'Queue CTI collection submission '+id);
 return respond({ok:true,id,status:'unapproved'});
}

if(url.pathname==='/publish'&&request.method==='POST'){if(!permitted(role,routeArea(url.pathname)||'history'))return respond({error:'Access not permitted for this role'},403);const b=await request.json();if(!adminFiles.has(b.path)||typeof b.content!=='string'||b.content.length>2000000||typeof b.expectedSha!=='string')return respond({error:'File or content not allowed'},400);if(!permitted(role,b.path==='content/services.json'?'schedule':'meldados'))return respond({error:'Access not permitted for this file'},403);JSON.parse(b.content);const file=await gh(env,b.path);if(file.sha!==b.expectedSha)return respond({error:'File changed since it was opened'},409);await save(env,b.path,b.content,file.sha,'CTI administration: update '+b.path);return respond({ok:true})}
return respond({error:'Not found'},404)
}catch(e){return respond({error:e.message||'Unexpected error'},e.status===409?409:e.status===404?404:400)}}};

async function v2PersonRead(request,env,respond,action){
 const role=await verify(request,env);if(!role)return respond({error:'Unauthorized'},401);if(role!=='rabbi')return respond({error:'Forbidden'},403);
 const db=env.CTI_V2_DB;if(!db)return respond({error:'Database unavailable'},503);

  const q=new URL(request.url).searchParams;
  if(action==='people'){
   const term=(q.get('q')||'').trim();if(term.length>120)return respond({error:'Search too long'},400);
   const offset=Number(q.get('offset')||0);if(!Number.isSafeInteger(offset)||offset<0||offset>100000)return respond({error:'Invalid offset'},400);
   const membership=q.get('membership')||'members';if(!['members','former','associates','meldathos','all'].includes(membership))return respond({error:'Invalid membership filter'},400);
   const filter=q.get('life')||'living';if(!['living','deceased','all'].includes(filter))return respond({error:'Invalid life filter'},400);
   const category=q.get('category')==='1';
   const associations=membership==='associates'&&category&&await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='person_associates'").first();
   const membershipClause=membership==='members'?"p.membership_status='Current'":membership==='former'?"p.membership_status='Former'":membership==='meldathos'?"p.life_status='deceased' AND p.memorial_active=1":membership==='associates'?(category?(associations?"COALESCE(p.membership_status,'')<>'Current' AND EXISTS (SELECT 1 FROM person_associates a WHERE a.person_id=p.person_id AND a.active=1)":"0=1"):"COALESCE(p.membership_status,'')<>'Current'"):"1=1";
   const where=" FROM persons p WHERE ("+membershipClause+") AND (?='all' OR (?='living' AND p.life_status='living') OR (?='deceased' AND p.life_status='deceased')) AND (instr(lower(p.display_name),lower(?))>0 OR instr(lower(COALESCE(p.family_name,'')),lower(?))>0 OR instr(lower(p.person_id),lower(?))>0 OR EXISTS (SELECT 1 FROM contact_methods c WHERE c.person_id=p.person_id AND instr(lower(c.value),lower(?))>0))";
   const args=[filter,filter,filter,term,term,term,term];
   const result=await db.prepare("SELECT p.person_id,p.display_name,p.membership_status,p.identity_status,p.life_status"+where+" ORDER BY p.family_name COLLATE NOCASE,p.given_name COLLATE NOCASE,p.display_name COLLATE NOCASE,p.person_id LIMIT 51 OFFSET ?").bind(...args,offset).all();
   const total=await db.prepare("SELECT COUNT(*) AS n"+where).bind(...args).first();
   return respond({ok:true,people:result.results.slice(0,50),next:result.results.length>50?offset+50:null,total:total.n});
  }
  const id=q.get('id')||'';if(!/^P[0-9]+$/.test(id))return respond({error:'Invalid person ID'},400);
  const person=await db.prepare('SELECT * FROM persons WHERE person_id=?').bind(id).first();if(!person)return respond({error:'Person not found'},404);
  const results=await db.batch([db.prepare('SELECT contact_id,method_type,value,review_status FROM contact_methods WHERE person_id=? ORDER BY method_type,contact_id').bind(id),db.prepare('SELECT h.*,m.relationship_label FROM household_members m JOIN households h ON h.household_id=m.household_id WHERE m.person_id=?').bind(id)]);
  return respond({ok:true,person,contacts:results[0].results,households:results[1].results,memorials:[]});
 }


async function v2PersonWrite(request,env,respond,action){
 const role=await verify(request,env);if(!role)return respond({error:'Unauthorized'},401);if(role!=='rabbi')return respond({error:'Forbidden'},403);const db=env.CTI_V2_DB;if(!db)return respond({error:'Database unavailable'},503);
 if(action==='person-contact-methods'&&['GET','POST'].includes(request.method)){

  if(!await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='comm_audit'").first())return respond({error:'Install communications schema first'},409);
  const b=request.method==='POST'?await request.json():null,id=b?.personId||new URL(request.url).searchParams.get('id');
  if(typeof id!=='string'||!/^P[0-9]+$/.test(id)||!await db.prepare('SELECT person_id FROM persons WHERE person_id=?').bind(id).first())return respond({error:'Invalid person'},400);
  const read=async()=>(await db.prepare('SELECT * FROM contact_methods WHERE person_id=? ORDER BY contact_id').bind(id).all()).results;
  if(b){const rows=await read();if(b.expected!==JSON.stringify(rows))return respond({error:'Contacts changed; reload'},409);
   const old=rows.find(x=>x.contact_id===b.contactId)||null;let stmt,after=null;
   if(b.operation==='remove'){if(!old)return respond({error:'Contact not found'},404);stmt=db.prepare('DELETE FROM contact_methods WHERE contact_id=? AND person_id=?').bind(old.contact_id,id);}
   else if(['add','edit'].includes(b.operation)){
    if(b.operation==='edit'&&!old)return respond({error:'Contact not found'},404);
    const type=old?.method_type||b.type,value=typeof b.value==='string'?b.value.trim():'';
    if(!['email','phone','telephone'].includes(type)||!value||value.length>254||(type==='email'?!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value):!/^\+?[0-9().\s-]{7,40}$/.test(value)))return respond({error:'Invalid contact method'},400);
    const normalized=type==='email'?value.toLowerCase():value.replace(/[^0-9+]/g,'');
    if(rows.some(x=>x.contact_id!==old?.contact_id&&x.method_type===type&&(x.normalized_value===normalized||x.value===value)))return respond({error:'Duplicate contact method'},409);
    after={...old,contact_id:old?.contact_id||'C-'+crypto.randomUUID(),person_id:id,method_type:type,value,normalized_value:normalized,review_status:'confirmed_by_user'};
    stmt=old?db.prepare('UPDATE contact_methods SET value=?,normalized_value=?,review_status=? WHERE contact_id=? AND person_id=?').bind(value,normalized,after.review_status,old.contact_id,id):db.prepare('INSERT INTO contact_methods(contact_id,person_id,method_type,value,normalized_value,review_status) VALUES(?,?,?,?,?,?)').bind(after.contact_id,id,type,value,normalized,after.review_status);
   }else return respond({error:'Unsupported operation'},400);
   await db.batch([stmt,db.prepare('INSERT INTO comm_audit(person_id,action,before_json,after_json,actor) VALUES(?,?,?,?,?)').bind(id,'contact-'+b.operation,JSON.stringify(old),JSON.stringify(after),role)]);
  }const contacts=await read();return respond({ok:true,contacts,expected:JSON.stringify(contacts)});
 }
 if(action==='person-relationships'&&['GET','POST'].includes(request.method)){

  if(!await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='comm_audit'").first())return respond({error:'Install communications schema first'},409);
  const b=request.method==='POST'?await request.json():null,id=b?.personId||new URL(request.url).searchParams.get('id');
  if(typeof id!=='string'||!/^P[0-9]+$/.test(id))return respond({error:'Invalid person ID'},400);
  if(!await db.prepare('SELECT person_id FROM persons WHERE person_id=?').bind(id).first())return respond({error:'Person not found'},404);
  const read=async()=>(await db.prepare('SELECT r.*,p.display_name AS other_name FROM relationships r JOIN persons p ON p.person_id=CASE WHEN r.person_id_1=? THEN r.person_id_2 ELSE r.person_id_1 END WHERE r.person_id_1=? OR r.person_id_2=? ORDER BY r.relationship_id').bind(id,id,id).all()).results;
  if(b){const before=await read();if(b.expected!==JSON.stringify(before))return respond({error:'Relationships changed; reload'},409);
   let stmt,old=null,after;const extra=[];let anniversaryAudit=null;
   if(b.operation==='add'){
    const other=b.otherId,type=b.type;if(typeof other!=='string'||!/^P[0-9]+$/.test(other)||other===id||!['parent','child','spouse','former_spouse','sibling','guardian','dependent','grandparent','grandchild','other'].includes(type))return respond({error:'Invalid relationship'},400);
    if(!await db.prepare('SELECT person_id FROM persons WHERE person_id=?').bind(other).first())return respond({error:'Related person not found'},404);
    const inverse={child:'parent',dependent:'guardian',grandchild:'grandparent'},canonical=inverse[type]||type;let a=inverse[type]?other:id,c=inverse[type]?id:other;
    const symmetric=['spouse','former_spouse','sibling','other'].includes(canonical);if(symmetric&&a>c)[a,c]=[c,a];
    if(before.some(r=>r.relationship_type===canonical&&((r.person_id_1===a&&r.person_id_2===c)||(symmetric&&r.person_id_1===c&&r.person_id_2===a))))return respond({error:'Relationship already exists; review existing record'},409);
    after={relationship_id:'R-'+crypto.randomUUID(),person_id_1:a,person_id_2:c,relationship_type:canonical,status:'confirmed_by_user'};
    stmt=db.prepare('INSERT INTO relationships(relationship_id,person_id_1,person_id_2,relationship_type,status) VALUES(?,?,?,?,?)').bind(after.relationship_id,a,c,canonical,after.status);
   }else if(b.operation==='anniversary'){
    old=before.find(r=>r.relationship_id===b.relationshipId&&r.relationship_type==='spouse');if(!old)return respond({error:'Spouse relationship not found'},404);after=old;stmt=db.prepare('SELECT relationship_id FROM relationships WHERE relationship_id=?').bind(old.relationship_id);
   }else if(b.operation==='remove'){
    old=before.find(r=>r.relationship_id===b.relationshipId);if(!old)return respond({error:'Relationship not found'},404);after=null;stmt=db.prepare('DELETE FROM relationships WHERE relationship_id=?').bind(old.relationship_id);
   }else if(b.operation==='review'){
    old=before.find(r=>r.relationship_id===b.relationshipId);if(!old||!['confirmed_by_user','proposed','rejected'].includes(b.status))return respond({error:'Invalid relationship review'},400);
    after={...old,status:b.status};stmt=db.prepare('UPDATE relationships SET status=? WHERE relationship_id=? AND status=?').bind(b.status,old.relationship_id,old.status);
   }else return respond({error:'Unsupported relationship operation'},400);
   if(after?.status==='confirmed_by_user'&&['parent','grandparent'].includes(after.relationship_type)){
    const edges=(await db.prepare("SELECT person_id_1,person_id_2,relationship_type FROM relationships WHERE relationship_type IN ('parent','grandparent','child','grandchild') AND status IN ('confirmed','confirmed_by_user') AND relationship_id<>?").bind(after.relationship_id).all()).results;
    const graph=new Map();for(const edge of edges){const reverse=['child','grandchild'].includes(edge.relationship_type),a=reverse?edge.person_id_2:edge.person_id_1,c=reverse?edge.person_id_1:edge.person_id_2;if(!graph.has(a))graph.set(a,[]);graph.get(a).push(c)}
    const pending=[after.person_id_2],seen=new Set();while(pending.length){const p=pending.pop();if(p===after.person_id_1)return respond({error:'Relationship would create circular ancestry'},409);if(seen.has(p))continue;seen.add(p);pending.push(...(graph.get(p)||[]))}
   }
   if(b.anniversary!=null){
    if(after?.relationship_type!=='spouse'||!['add','anniversary'].includes(b.operation))return respond({error:'Anniversary requires spouse relationship'},400);
    const {month:m,day:d,year:y}=b.anniversary;if(!Number.isInteger(m)||m<1||m>12||!Number.isInteger(d)||d<1||d>new Date(Date.UTC(y||2000,m,0)).getUTCDate()||!(y===null||Number.isInteger(y)&&y>=1800&&y<=new Date().getFullYear()))return respond({error:'Invalid anniversary date'},400);
    const a=after.person_id_1,c=after.person_id_2;const matches=(await db.prepare('SELECT * FROM anniversaries WHERE (person_id_1=? AND person_id_2=?) OR (person_id_1=? AND person_id_2=?)').bind(a,c,c,a).all()).results;if(matches.length>1)return respond({error:'Multiple existing anniversaries require reconciliation'},409);const prev=matches[0]||null;if(prev&&b.operation==='add'&&(prev.month!==m||prev.day!==d||(y!==null&&prev.year!==y)))return respond({error:'Existing anniversary differs; create relationship without date and edit existing anniversary'},409);if(b.operation==='anniversary'&&JSON.stringify(prev)!==b.anniversaryExpected)return respond({error:'Anniversary changed; reload'},409);
    const next={anniversary_id:prev?.anniversary_id||'A-'+crypto.randomUUID(),person_id_1:prev?.person_id_1||a,person_id_2:prev?.person_id_2||c,month:m,day:d,year:y??(b.operation==='add'?prev?.year??null:null),review_status:'confirmed_by_user'};
    extra.push(prev?db.prepare('UPDATE anniversaries SET month=?,day=?,year=?,review_status=? WHERE anniversary_id=?').bind(m,d,next.year,next.review_status,next.anniversary_id):db.prepare('INSERT INTO anniversaries(anniversary_id,person_id_1,person_id_2,month,day,year,review_status) VALUES(?,?,?,?,?,?,?)').bind(next.anniversary_id,a,c,m,d,next.year,next.review_status));anniversaryAudit=db.prepare('INSERT INTO comm_audit(person_id,action,before_json,after_json,actor) VALUES(?,?,?,?,?)').bind(id,'anniversary-save',JSON.stringify(prev),JSON.stringify(next),role);
   }else if(b.operation==='anniversary')return respond({error:'Anniversary date required'},400);
   await db.batch([stmt,...extra,...(anniversaryAudit?[anniversaryAudit]:[]),db.prepare('INSERT INTO comm_audit(person_id,action,before_json,after_json,actor) VALUES(?,?,?,?,?)').bind(id,'relationship-'+b.operation,JSON.stringify(old),JSON.stringify(after),role)]);
  }
  const relationships=await read();const anniversaries=(await db.prepare('SELECT * FROM anniversaries WHERE person_id_1=? OR person_id_2=? ORDER BY anniversary_id').bind(id,id).all()).results;return respond({ok:true,relationships,anniversaries,expected:JSON.stringify(relationships)});
 }
 if(action==='person-membership'&&request.method==='POST'){

  const b=await request.json(),id=b.personId;if(typeof id!=='string'||!/^P[0-9]+$/.test(id)||!['Current','Former','Future',null].includes(b.membership))return respond({error:'Invalid membership'},400);
  const old=await db.prepare('SELECT membership_status,life_status FROM persons WHERE person_id=?').bind(id).first();if(!old)return respond({error:'Person not found'},404);
  if(b.membership==='Current'&&old.life_status!=='living')return respond({error:'Current membership requires living status'},409);
  if(old.membership_status!==b.expected)return respond({error:'Record changed; reload'},409);
  await db.batch([db.prepare('UPDATE persons SET membership_status=? WHERE person_id=?').bind(b.membership,id),db.prepare('INSERT INTO comm_audit(person_id,action,before_json,after_json,actor) VALUES(?,?,?,?,?)').bind(id,'membership-edit',JSON.stringify(old),JSON.stringify({membership_status:b.membership}),role)]);
  return respond({ok:true});
 }
 if(action==='person-death'&&request.method==='POST'){

  const b=await request.json(),id=b.personId;if(typeof id!=='string'||!/^P[0-9]+$/.test(id)||!['mark','correct','date','living','unknown'].includes(b.operation)||b.confirm!==true)return respond({error:'Explicit confirmation required'},400);
  const old=await db.prepare('SELECT life_status,death_date FROM persons WHERE person_id=?').bind(id).first();if(!old)return respond({error:'Person not found'},404);
  if(JSON.stringify(old)!==b.expected)return respond({error:'Record changed; reload'},409);
  if(!['living','unknown'].includes(b.operation)&&(b.operation==='mark')===(old.life_status==='deceased'))return respond({error:'Invalid status transition'},409);
  const life=['living','unknown'].includes(b.operation)?b.operation:b.operation==='correct'?(b.lifeStatus==='living'?'living':'unknown'):'deceased',death=life!=='deceased'?null:b.deathDate||null;
  if(death!==null&&(typeof death!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(death)||!Number.isFinite(Date.parse(death))||new Date(death).toISOString().slice(0,10)!==death||death>new Date().toISOString().slice(0,10)))return respond({error:'Invalid death date'},400);
  const after={life_status:life,death_date:death};const statements=[db.prepare(`UPDATE persons SET life_status=?,death_date=?,membership_status=CASE WHEN ?<>'living' AND membership_status='Current' THEN 'Former' ELSE membership_status END,memorial_active=CASE WHEN ?='deceased' THEN memorial_active ELSE 0 END WHERE person_id=?`).bind(life,death,life,life,id),db.prepare('INSERT INTO comm_audit(person_id,action,before_json,after_json,actor) VALUES(?,?,?,?,?)').bind(id,'death-'+b.operation,JSON.stringify(old),JSON.stringify(after),role)];
  if(life==='deceased'&&await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='person_directory_preferences'").first())statements.push(db.prepare('UPDATE person_directory_preferences SET opted_in=0,consent_at=NULL WHERE person_id=?').bind(id));
  if(life!=='living')statements.push(db.prepare('UPDATE person_associates SET active=0 WHERE person_id=?').bind(id));
  await db.batch(statements);return respond({ok:true,...after});
 }
 if(action==='person-edit'&&['GET','POST'].includes(request.method)){

  if(!await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='comm_audit'").first())return respond({error:'Install communications schema first'},409);
  const b=request.method==='POST'?await request.json():null,id=b?.personId||new URL(request.url).searchParams.get('id');
  if(typeof id!=='string'||!/^P[0-9]+$/.test(id))return respond({error:'Invalid person ID'},400);
  const cols=(await db.prepare('PRAGMA table_info(persons)').all()).results.map(c=>c.name);
  const fields=['display_name','birth_month','birth_day','birth_year','life_status','death_date'];if(!fields.every(k=>cols.includes(k)))return respond({error:'Person schema requires review'},409);
  const read=async()=>{const person=await db.prepare('SELECT person_id,given_name,family_name,display_name,birth_month,birth_day,birth_year,life_status,death_date'+(cols.includes('title')?',title':'')+' FROM persons WHERE person_id=?').bind(id).first();if(!person)return null;const emails=(await db.prepare("SELECT contact_id,value,review_status FROM contact_methods WHERE person_id=? AND lower(method_type)='email' ORDER BY contact_id").bind(id).all()).results;return {person,emails}};
  const before=await read();if(!before)return respond({error:'Person not found'},404);
  if(b){if(b.expected!==JSON.stringify(before))return respond({error:'Record changed; reload before saving'},409);
   const name=typeof b.name==='string'?b.name.trim():'',m=b.month,d=b.day,y=b.year;
   if(!name||name.length>200||!(m===null||Number.isInteger(m)&&m>=1&&m<=12)||!(d===null||Number.isInteger(d)&&d>=1&&d<=31)||!(y===null||Number.isInteger(y)&&y>=1800&&y<=new Date().getFullYear())||(m!==null&&d!==null&&d>new Date(Date.UTC(y||2000,m,0)).getUTCDate()))return respond({error:'Invalid name or birthday'},400);
   if(!Array.isArray(b.emails)||b.emails.length!==before.emails.length)return respond({error:'Only existing email methods can be edited'},400);
   const life=before.person.life_status,death=before.person.death_date||null;if((b.lifeStatus!==undefined&&b.lifeStatus!==life)||(b.deathDate!==undefined&&(b.deathDate||null)!==death))return respond({error:'Use dedicated deceased action'},409);if(!['unknown','living','deceased'].includes(life)||(death!==null&&(life!=='deceased'||typeof death!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(death)||!Number.isFinite(Date.parse(death))||new Date(death).toISOString().slice(0,10)!==death||death>new Date().toISOString().slice(0,10))))return respond({error:'Invalid life status or death date'},400);const updates=[];for(const old of before.emails){const item=b.emails.find(e=>e.contact_id===old.contact_id);if(!item||typeof item.value!=='string'||item.value.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(item.value.trim()))return respond({error:'Invalid email correction'},400);if(item.value.trim()!==old.value)updates.push(db.prepare('UPDATE contact_methods SET value=?,normalized_value=? WHERE contact_id=? AND person_id=?').bind(item.value.trim(),item.value.trim().toLowerCase(),old.contact_id,id))}
   const nameParts=[];for(const key of ['given_name','family_name',...(cols.includes('title')?['title']:[])]){if(!Object.hasOwn(b,key))continue;const value=b[key];if(typeof value!=='string'||value.trim().length>100)return respond({error:'Invalid structured name'},400);nameParts.push(db.prepare('UPDATE persons SET '+key+'=? WHERE person_id=?').bind(value.trim()||null,id))}
   await db.batch([db.prepare('UPDATE persons SET display_name=?,birth_month=?,birth_day=?,birth_year=?,life_status=?,death_date=? WHERE person_id=?').bind(name,m,d,y,life,death,id),...updates,...nameParts,db.prepare('INSERT INTO comm_audit(person_id,action,before_json,after_json,actor) VALUES(?,?,?,?,?)').bind(id,'person-edit',JSON.stringify(before),JSON.stringify({name,title:cols.includes('title')?(b.title??before.person.title):undefined,given_name:b.given_name??before.person.given_name,family_name:b.family_name??before.person.family_name,month:m,day:d,year:y,lifeStatus:life,deathDate:death,emails:b.emails}),role)]);
  }
  const data=await read();return respond({ok:true,...data,expected:JSON.stringify(data)});
 }
 if(['person-create','person-email-add'].includes(action)&&request.method==='POST'){

  if(!await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='comm_audit'").first())return respond({error:'Install communications schema first'},409);
  const b=await request.json(),table=action==='person-create'?'persons':'contact_methods';
  const info=(await db.prepare('PRAGMA table_info('+table+')').all()).results;
  const values=action==='person-create'?{person_id:'P'+String(10000+crypto.getRandomValues(new Uint32Array(1))[0]%90000),display_name:typeof b.name==='string'?b.name.trim():'',identity_status:'confirmed_by_user',life_status:'unknown'}:{contact_id:'C-'+crypto.randomUUID(),person_id:b.personId,method_type:'email',value:typeof b.email==='string'?b.email.trim():'',normalized_value:typeof b.email==='string'?b.email.trim().toLowerCase():'',review_status:'confirmed_by_user'};
  if(action==='person-create'){if(!values.display_name||values.display_name.length>200)return respond({error:'Invalid name'},400);const matches=(await db.prepare('SELECT person_id,display_name FROM persons WHERE lower(trim(display_name))=lower(?)').bind(values.display_name).all()).results;if(matches.length&&b.confirmDuplicate!==true)return respond({error:'Matching name exists; review directory before creating'},409)}
  else{if(typeof b.personId!=='string'||!/^P[0-9]+$/.test(b.personId)||!await db.prepare('SELECT person_id FROM persons WHERE person_id=?').bind(b.personId).first())return respond({error:'Invalid person'},400);if(values.value.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.value))return respond({error:'Invalid email'},400);if(await db.prepare("SELECT contact_id FROM contact_methods WHERE person_id=? AND lower(method_type)='email' AND lower(trim(value))=lower(?)").bind(b.personId,values.value).first())return respond({error:'Email already exists for this person'},409)}
  if(action==='person-create'){for(let attempt=0;attempt<20;attempt++){if(!await db.prepare('SELECT person_id FROM persons WHERE person_id=?').bind(values.person_id).first())break;if(attempt===19)return respond({error:'Unable to allocate unique Person ID; retry'},409);values.person_id='P'+String(10000+crypto.getRandomValues(new Uint32Array(1))[0]%90000)}}
  const keys=Object.keys(values);if(!keys.every(k=>info.some(c=>c.name===k))||info.some(c=>c.notnull&&c.dflt_value===null&&!keys.includes(c.name)))return respond({error:'Existing schema requires explicit field mapping before creation'},409);
  const insert=db.prepare('INSERT INTO '+table+' ('+keys.join(',')+') VALUES ('+keys.map(()=>'?').join(',')+')').bind(...keys.map(k=>values[k]));
  await db.batch([insert,db.prepare('INSERT INTO comm_audit(person_id,action,before_json,after_json,actor) VALUES(?,?,?,?,?)').bind(values.person_id,action,null,JSON.stringify(values),role)]);
  return respond({ok:true,personId:values.person_id});
 }
 if(action==='person-directory-schema'&&['GET','POST'].includes(request.method)){

  if(request.method==='POST'){const b=await request.json();if(b.confirm!==true)return respond({error:'Explicit migration confirmation required'},400);
   if(!await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='comm_audit'").first())return respond({error:'Install communications schema first'},409);
   await db.prepare('CREATE TABLE IF NOT EXISTS person_directory_preferences (person_id TEXT PRIMARY KEY REFERENCES persons(person_id), opted_in INTEGER NOT NULL DEFAULT 0 CHECK(opted_in IN (0,1)), consent_at TEXT)').run();
  }
  return respond({ok:true,installed:!!await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='person_directory_preferences'").first(),deliveryEnabled:false});
 }
 if(action==='person-directory'&&['GET','POST'].includes(request.method)){

  const installed=await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='person_directory_preferences'").first();
  if(!installed)return respond({ok:true,installed:false});
  const b=request.method==='POST'?await request.json():null,id=b?.personId||new URL(request.url).searchParams.get('id');
  if(typeof id!=='string'||!/^P[0-9]+$/.test(id))return respond({error:'Invalid person ID'},400);
  if(!await db.prepare('SELECT person_id FROM persons WHERE person_id=?').bind(id).first())return respond({error:'Person not found'},404);
  const read=async()=>await db.prepare('SELECT opted_in,consent_at FROM person_directory_preferences WHERE person_id=?').bind(id).first()||{opted_in:0,consent_at:null};
  const before=await read();
  if(b){
   if(b.optedIn===true)return respond({error:'Directory enrollment is disabled until directory activation is approved'},409);
   if(typeof b.optedIn!=='boolean'||b.expected!==JSON.stringify(before))return respond({error:'Invalid or stale consent record'},409);
   const after={opted_in:b.optedIn?1:0,consent_at:b.optedIn?new Date().toISOString():null};
   if(before.opted_in!==after.opted_in)await db.batch([db.prepare('INSERT INTO person_directory_preferences(person_id,opted_in,consent_at) VALUES(?,?,?) ON CONFLICT(person_id) DO UPDATE SET opted_in=excluded.opted_in,consent_at=excluded.consent_at').bind(id,after.opted_in,after.consent_at),db.prepare('INSERT INTO comm_audit(person_id,action,before_json,after_json,actor) VALUES(?,?,?,?,?)').bind(id,'directory-consent',JSON.stringify(before),JSON.stringify(after),role)]);
  }
  const data=await read();const person=await db.prepare('SELECT life_status FROM persons WHERE person_id=?').bind(id).first();return respond({ok:true,installed:true,...data,directoryEligible:person.life_status==='living',expected:JSON.stringify(data)});
 }
 return respond({error:'Unsupported Persons operation'},405);
}

async function v2GroupRecipients(db,env,category){
  const group=await db.prepare('SELECT group_id,name FROM person_groups WHERE group_id=?').bind(category).first();
if(!group)throw Error('Unknown recipient group');
const preferenceKeys={Newsletter:'newsletter','Dvar Torah':'torah','Service Notifications':'service',Events:'event',Membership:'membership','Torah Study':'study',Board:'board','Ladies’ Auxiliary':'auxiliary','Rabbinical Colleagues':'rabbinical'};
const preferenceKey=preferenceKeys[group.name]||group.group_id;
const rows=(await db.prepare("SELECT p.person_id,p.display_name,p.membership_status,p.life_status,f.preference,c.value AS email,EXISTS(SELECT 1 FROM person_group_memberships m JOIN person_groups g ON g.group_id=m.group_id WHERE m.person_id=p.person_id AND g.group_id=? AND (m.start_date IS NULL OR m.start_date<=date('now')) AND (m.end_date IS NULL OR m.end_date>=date('now'))) AS in_group,EXISTS(SELECT 1 FROM person_associates a WHERE a.person_id=p.person_id AND a.active=1) AS associate FROM persons p LEFT JOIN comm_preferences f ON f.person_id=p.person_id AND f.category=? LEFT JOIN contact_methods c ON c.person_id=p.person_id AND lower(c.method_type)='email' ORDER BY p.person_id").bind(group.group_id,preferenceKey).all()).results;
const valid=e=>/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e),norm=e=>String(e||'').trim().toLowerCase();
const legacy=new Set(),addresses=new Map(),missing=new Map();
  for(const r of rows){const email=norm(r.email);let reason,eligible=false;
   if(r.life_status==='deceased')reason='Deceased';
   else if(r.preference==='unsubscribed')reason='Unsubscribed';
   else if(r.life_status!=='living')reason='Life status requires review';
   else if(group.name==='Membership'&&r.membership_status==='Current'){reason='Current member';eligible=true}
   else if(group.name==='Dvar Torah'&&(r.membership_status==='Current'||r.associate)){reason='Dvar Torah eligibility';eligible=true}
   else if(group.name!=='Membership'&&r.in_group){reason='Group member';eligible=true}
   else reason='No confirmed eligibility';
   const person={personId:r.person_id,name:r.display_name,reason,eligible};
   if(!valid(email)){missing.set(r.person_id,person);continue}
   if(!addresses.has(email))addresses.set(email,[]);addresses.get(email).push(person);
  }
  for(const email of legacy)if(!addresses.has(email))addresses.set(email,[]);
  const verification=await db.prepare("SELECT name FROM sqlite_master WHERE name='email_verification' AND type='table'").first()?new Map((await db.prepare('SELECT email,status FROM email_verification').all()).results.map(x=>[norm(x.email),x.status])):new Map();
  const all=[...addresses.keys()].sort(),result=[];
  for(let i=0;i<all.length;i+=20){result.push(...await Promise.all(all.slice(i,i+20).map(async email=>{const people=addresses.get(email),suppressed=!!await env.CTI_MAILING_LISTS.get('unsubscribed:'+email),conflict=people.some(p=>['Unsubscribed','Deceased'].includes(p.reason)),invalid=verification.get(email)==='invalid',eligible=!invalid&&!suppressed&&!conflict&&people.some(p=>p.eligible);return {email,people,legacy:legacy.has(email),eligible,reason:invalid?'Invalid email':suppressed?'Address suppressed':conflict?'Shared address or person requires review':eligible?'Database eligible':people.length?'Eligibility not confirmed':'Legacy address not matched'}})))}
  const outcomeTable=await db.prepare("SELECT name FROM sqlite_master WHERE name='comm_provider_outcomes' AND type='table'").first();
  if(outcomeTable){
   const flagged=new Set((await db.prepare("SELECT DISTINCT h.recipient FROM comm_delivery_history h JOIN comm_provider_outcomes o ON o.delivery_id=h.delivery_id WHERE o.last_event IN ('bounced','complained')").all()).results.map(x=>norm(x.recipient)));
   for(const entry of result)if(flagged.has(entry.email)){entry.eligible=false;entry.reason='Provider bounce or complaint requires review';}
  }
  const linked=new Set(rows.filter(r=>valid(norm(r.email))).map(r=>r.person_id));
 return {result,missing,linked,legacy};
}
