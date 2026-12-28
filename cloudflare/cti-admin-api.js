import {recoveryList,resumeUpload,detachRecoveryArchive} from './history-upload-recovery.js';
import {proposalRecord,submitProposal,listProposals,reviewProposal} from './history-proposals.js';
import {searchPublicIdentificationPersons} from './history-identification-editor.js';
import {undoHistoryMetadata} from './history-undo.js';
import {beginEnhancement,finishEnhancement,enhancementStatus} from './history-enhancement.js';
import {historyPrivateStorage,publishedPrivateAsset,replicatePublishedAssets,editorHistoryAsset} from './history-private-storage.js';
import {readIdentifications,saveIdentifications,searchIdentificationPersons} from './history-identification-editor.js';
import {beginHistoryIntake,finishHistoryIntake} from './history-staged-intake.js';
import {historyGithubStorage} from './history-github-storage.js';
import { contributionWorkspace, selectableItems } from './history-contribution.js';
import { archiveDetail, saveArchive, searchCoCreators, addCoCreator } from './history-archive-editor.js';
import { readEditableItem, saveItemMetadata } from './history-item-editor.js';
import { cachedHistory } from './history-public.js';
// CTI administration API — Cloudflare Worker (module syntax).
// Secrets: ADMIN_PASSWORD, MELDADOS_PASSWORD, SESSION_SECRET, GITHUB_TOKEN.
// Passwords and GitHub token are NEVER exposed to the browser.
// SITE_ORIGIN must explicitly identify the approved website.
// Configure GITHUB_REPOSITORY as a Worker environment variable.
// Allowlisted, transactional change recording for Person memorial fields.
const memorialChangeFields=['hebrew_given_name','hebrew_death_day','hebrew_death_month','hebrew_death_year','death_date','public_biography'];
async function recordMemorialChange(db,{personId,actorId,role,before,after,source,undoOf=null}){
 if(!actorId)throw Error('An identified actor is required');
 const keys=Object.keys(after);
 if(!keys.length||keys.some(k=>!memorialChangeFields.includes(k))||keys.some(k=>!Object.hasOwn(before,k)))throw Error('Invalid change fields');
 const id=crypto.randomUUID(),old=JSON.stringify(before),next=JSON.stringify(after);
 const guard=keys.map(k=>k+' IS ?').join(' AND ');
 const audit=db.prepare("INSERT INTO change_history(change_id,entity_type,entity_id,operation,changed_by_person_id,changed_by_role,source,before_json,after_json,undo_of_change_id,summary) SELECT ?,'Person',person_id,?,?,?,?,?,?,?,? FROM persons WHERE person_id=? AND membership_status='Meldatho' AND "+guard).bind(id,undoOf?'undo':'update',actorId,role,source,old,next,undoOf,undoOf?'Memorial changes restored':'Memorial information updated',personId,...keys.map(k=>before[k]));
 const update=db.prepare("UPDATE persons SET "+keys.map(k=>k+'=?').join(',')+" WHERE person_id=? AND EXISTS (SELECT 1 FROM change_history WHERE change_id=?)").bind(...keys.map(k=>after[k]),personId,id);
 const result=await db.batch([audit,update]);
 if(result.some(r=>r.meta.changes!==1))throw Error('Record changed since it was loaded; reload before retrying');
 const saved=await db.prepare("SELECT "+keys.join(',')+" FROM persons WHERE person_id=?").bind(personId).first();
 const history=await db.prepare("SELECT before_json,after_json,changed_by_person_id FROM change_history WHERE change_id=?").bind(id).first();
 if(!saved||keys.some(k=>saved[k]!==after[k])||history?.before_json!==old||history?.after_json!==next||history?.changed_by_person_id!==actorId)throw Error('Change committed but readback could not be verified; inspect history before retrying');
 return {changeId:id,verified:true};
}
async function archivePortrait(env,personId,actorId,bytes){
 const db=env.CTI_V2_DB;
 const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');
 const row=await db.prepare('SELECT coalesce(max(version_number),0)+1 AS n FROM portrait_versions WHERE person_id=?').bind(personId).first();
 const filename=personId+'-v'+String(row.n).padStart(3,'0')+'.jpg';
 await db.prepare('INSERT INTO portrait_versions(person_id,version_number,filename,jpeg_bytes,sha256,archived_by_person_id) VALUES(?,?,?,?,?,?)').bind(personId,row.n,filename,Array.from(bytes),hash,actorId).run();
 const saved=await db.prepare('SELECT jpeg_bytes,sha256 FROM portrait_versions WHERE filename=?').bind(filename).first();
 const actual=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new Uint8Array(saved.jpeg_bytes))),x=>x.toString(16).padStart(2,'0')).join('');
 if(actual!==hash||saved.sha256!==hash)throw Error('Portrait archive verification failed');
 return {filename,hash};
}
async function replaceMemorialPortrait(env,personId,actorId,role,bytes,undoOf=null,living=false){
 if(!/^P[0-9]+$/.test(personId))throw Error('Invalid Person ID');
 const db=env.CTI_V2_DB,path='assets/portraits/'+personId+'.jpg';
 const person=await db.prepare("SELECT public_portrait FROM persons WHERE person_id=? AND membership_status=?").bind(personId,living?'Current':'Meldatho').first();
 if(!person)throw Error('Person not found');
 let current=null;try{current=await gh(env,path)}catch(e){if(e.status!==404)throw e}
 const prior=current?await archivePortrait(env,personId,actorId,un64(current.content.replace(/\s/g,''))):null;
 const replacement=bytes?await archivePortrait(env,personId,actorId,bytes):null;
 if(bytes){await gh(env,path,'PUT',{message:'Update canonical portrait',content:githubBase64(bytes),...(current?{sha:current.sha}:{}),branch:'main'});const saved=await gh(env,path);if(saved.content.replace(/\s/g,'')!==githubBase64(bytes))throw Error('Published portrait verification failed')}
 else if(current){await gh(env,path,'DELETE',{message:'Restore absent portrait',sha:current.sha,branch:'main'});}
 const id=crypto.randomUUID(),after=bytes?path:null;
 await db.batch([
 db.prepare("INSERT INTO change_history(change_id,entity_type,entity_id,operation,changed_by_person_id,changed_by_role,source,before_json,after_json,undo_of_change_id,summary) VALUES(?,'Person',?,?,?,?,?,?,?,?,?)").bind(id,personId,undoOf?'undo':'update',actorId,role,'Portrait',JSON.stringify({public_portrait:person.public_portrait}),JSON.stringify({public_portrait:after}),undoOf,'Portrait '+(undoOf?'restored':'updated')),
 db.prepare('INSERT INTO change_asset_history(asset_change_id,change_id,asset_slot,canonical_path,previous_version_path,replacement_version_path,previous_sha256,replacement_sha256) VALUES(?,?,?,?,?,?,?,?)').bind(crypto.randomUUID(),id,'portrait',path,prior?.filename||null,replacement?.filename||null,prior?.hash||null,replacement?.hash||null),
 db.prepare('UPDATE persons SET public_portrait=? WHERE person_id=?').bind(after,personId)]);
 const saved=await db.prepare('SELECT public_portrait FROM persons WHERE person_id=?').bind(personId).first();
 if(saved?.public_portrait!==after)throw Error('Portrait reference verification failed');
 return {changeId:id,verified:true};
}

async function personDeletionSnapshot(db,id){
 const person=await db.prepare('SELECT * FROM persons WHERE person_id=?').bind(id).first();
 if(!person)throw Error('Person not found');
 const dependencies=[],rows=[];
 const ident=s=>'"'+String(s).replace(/"/g,'""')+'"';
 const tables=(await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all()).results;
 for(const {name} of tables){
  const fks=(await db.prepare('PRAGMA foreign_key_list('+ident(name)+')').all()).results.filter(f=>f.table==='persons');
  if(!fks.length)continue;
  const where=fks.map(f=>ident(f.from)+'=?').join(' OR '),args=fks.map(()=>id);
  const count=await db.prepare('SELECT count(*) AS n FROM '+ident(name)+' WHERE '+where).bind(...args).first();
  if(!count.n)continue;
  dependencies.push({table:name,count:count.n});
  if(['contact_methods','person_group_memberships'].includes(name)){
   const children=[];for(const t of tables){const refs=(await db.prepare('PRAGMA foreign_key_list('+ident(t.name)+')').all()).results.filter(f=>f.table===name);if(refs.length)children.push(t.name)}
   if(!children.length)rows.push({table:name,where,args,records:(await db.prepare('SELECT * FROM '+ident(name)+' WHERE '+where).bind(...args).all()).results});
  }
 }
 return {person,dependencies,rows,blocked:dependencies.filter(d=>!rows.some(r=>r.table===d.table))};
}
async function restoreDeletedPerson(db,original,actor,role){
 const snapshot=JSON.parse(original.before_json),id=original.entity_id;
 if(await db.prepare('SELECT person_id FROM persons WHERE person_id=?').bind(id).first())throw Error('Person ID already exists');
 const ident=s=>'"'+String(s).replace(/"/g,'""')+'"';
 const insert=(table,row)=>{const keys=Object.keys(row);return db.prepare('INSERT INTO '+ident(table)+' ('+keys.map(ident).join(',')+') VALUES ('+keys.map(()=>'?').join(',')+')').bind(...keys.map(k=>row[k]))};
 const changeId=crypto.randomUUID();
 await db.batch([insert('persons',snapshot.person),...snapshot.rows.flatMap(r=>r.records.map(row=>insert(r.table,row))),db.prepare("INSERT INTO change_history(change_id,entity_type,entity_id,operation,changed_by_person_id,changed_by_role,source,before_json,after_json,undo_of_change_id,summary) VALUES(?,'Person',?,'undo',?,?,'Changes','null',?,?,'Person restored')").bind(changeId,id,actor,role,original.before_json,original.change_id)]);
 const saved=await personDeletionSnapshot(db,id);if(JSON.stringify(saved.person)!==JSON.stringify(snapshot.person))throw Error('Restoration verification failed');
 return {ok:true,verified:true,changeId};
}

async function circularAncestry(db,after){
 if(!['parent','grandparent'].includes(after.relationship_type))return false;
 const edges=(await db.prepare("SELECT person_id_1,person_id_2,relationship_type FROM relationships WHERE relationship_type IN ('parent','grandparent','child','grandchild') AND status IN ('confirmed','confirmed_by_user') AND relationship_id<>?").bind(after.relationship_id||'').all()).results;
 const graph=new Map();for(const edge of edges){const reverse=['child','grandchild'].includes(edge.relationship_type),a=reverse?edge.person_id_2:edge.person_id_1,b=reverse?edge.person_id_1:edge.person_id_2;if(!graph.has(a))graph.set(a,[]);graph.get(a).push(b)}
 const pending=[after.person_id_2],seen=new Set();while(pending.length){const p=pending.pop();if(p===after.person_id_1)return true;if(seen.has(p))continue;seen.add(p);pending.push(...(graph.get(p)||[]))}return false;
}
function relationshipInsert(db,r){return db.prepare('INSERT INTO relationships(relationship_id,person_id_1,person_id_2,relationship_type,status,relationship_label,reciprocal_label) VALUES(?,?,?,?,?,?,?)').bind(r.relationship_id,r.person_id_1,r.person_id_2,r.relationship_type,r.status,r.relationship_label,r.reciprocal_label)}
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
const adminFiles=new Set(['content/services.json']);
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
  if(!(data.exp>Date.now()&&['rabbi','president','secretary','board','congregant'].includes(data.role)))return null;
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
async function relationalMeldathoSubscribers(env){
 const db=env.CTI_V2_DB;
 const rows=(await db.prepare("SELECT p.person_id AS id,p.display_name AS name,(SELECT min(lower(c.normalized_value)) FROM contact_methods c WHERE c.person_id=p.person_id AND c.method_type='email') AS email,s.verified_at AS confirmedAt FROM meldatho_preference_state s JOIN persons p ON p.person_id=s.person_id WHERE p.membership_status<>'Meldatho'").all()).results;
 const links=(await db.prepare("SELECT subscriber_person_id AS id,memorial_person_id AS memorial FROM meldatho_subscriptions").all()).results;
 const groups=(await db.prepare("SELECT person_id AS id,group_id FROM person_group_memberships WHERE group_id LIKE 'meldatho-%' AND (start_date IS NULL OR start_date<=date('now')) AND (end_date IS NULL OR end_date>=date('now'))").all()).results;
 const months=['Tishrei','Cheshvan','Kislev','Tevet','Shevat','Adar','Nisan','Iyar','Sivan','Tammuz','Av','Elul'];
 return rows.map(r=>({...r,memorialIds:links.filter(l=>l.id===r.id).map(l=>l.memorial),serviceMonths:months.filter(m=>groups.some(g=>g.id===r.id&&g.group_id==='meldatho-'+m.toLowerCase()))})).filter(r=>r.memorialIds.length||r.serviceMonths.length);
}
async function relationalMemorials(env){
 return (await env.CTI_V2_DB.prepare("SELECT person_id AS id,display_name AS englishName,hebrew_death_day AS hebrewDay,hebrew_death_month AS hebrewMonth FROM persons WHERE membership_status='Meldatho' AND memorial_active=1").all()).results.map(r=>({...r,hebrewDay:Number(r.hebrewDay)}));
}
async function sendMeldathoReminders(env,now=new Date()){
 if(env.EMAIL_ENABLED!=='true')return {sent:0,disabled:true};
 const kv=env.CTI_MELDATHO_SUBSCRIPTIONS;
 const target=new Date(now.getTime()+8*86400000),hebrew=hebrewDateFor(target);
 const dateKey=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).format(target);
 const matches=new Map((await relationalMemorials(env)).filter(p=>reminderMatch(p,hebrew)).map(p=>[p.id,p]));
 let sent=0;
 for(const subscriber of await relationalMeldathoSubscribers(env)){
 const selected=subscriber.memorialIds.filter(id=>matches.has(id));
 if(!selected.length||!subscriber.email)continue;
 const receipt='reminder-sent:'+dateKey+':'+subscriber.id;
 if(await kv.get(receipt))continue;
 const names=selected.map(id=>matches.get(id).englishName);
 const message='Shalom '+subscriber.name+',\n\nThis is your candle-lighting reminder for '+hebrew.day+' '+hebrew.month+' '+hebrew.year+':\n\n'+names.join('\n')+'\n\nManage your preferences: '+siteOrigin(env)+'/subscribe-meldados.html';
 const result=await sendResend(env,{method:'POST',headers:{authorization:'Bearer '+env.RESEND_API_KEY,'content-type':'application/json','Idempotency-Key':'meldatho-'+dateKey+'-'+subscriber.id},body:JSON.stringify({from:env.CTI_MELDATHO_EMAIL_FROM,to:[subscriber.email],subject:'CTI Meldatho reminder',text:message})});
 if(!result.ok)continue;
 await kv.put(receipt,JSON.stringify({sentAt:new Date().toISOString(),memorialIds:selected}),{expirationTtl:400*86400});sent++;
 }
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
  const rows=(await db.prepare("SELECT p.person_id,p.display_name,p.membership_status,f.preference,c.value AS email FROM persons p LEFT JOIN comm_preferences f ON f.person_id=p.person_id AND f.category=? LEFT JOIN contact_methods c ON c.person_id=p.person_id AND lower(c.method_type)='email' ORDER BY p.person_id").bind(category).all()).results;
  const raw=JSON.parse(await env.CTI_MAILING_LISTS.get(category==='torah'?'torah':'congregation')||'[]');if(!Array.isArray(raw))throw Error('Invalid legacy list');
  const valid=e=>/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e),norm=e=>String(e||'').trim().toLowerCase();
  const legacy=new Set(raw.filter(e=>typeof e==='string').map(norm).filter(valid)),addresses=new Map(),missing=new Map();
  for(const r of rows){const email=norm(r.email);let reason,eligible=false;
   if(r.membership_status==='Meldatho')reason='Deceased';
   else if(r.preference==='unsubscribed')reason='Unsubscribed';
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
const dbDigest=async value=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(JSON.stringify(value)))),x=>x.toString(16).padStart(2,'0')).join('');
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
export default {async scheduled(event,env,ctx){if(env.CTI_V2_DB&&env.CTI_PRIVATE_SETTINGS)ctx.waitUntil(cachedHistory(env).catch(e=>console.error('History cache refresh failed',e.message)));if(env.CTI_CAMPAIGN_QUEUE_ENABLED==='true')ctx.waitUntil(processEmailCampaigns(env).catch(e=>console.error('Campaign processor failed',e.message)));if(env.TORAH_SCHEDULED_ENABLED==='true')ctx.waitUntil(torahRunQueue(env).catch(e=>console.error('Reader scheduler',e.message)));if(env.SCHEDULED_ENABLED==='true'&&env.EMAIL_ENABLED==='true')ctx.waitUntil(sendMeldathoReminders(env).then(result=>console.log('Meldatho reminders',JSON.stringify(result))).catch(error=>console.error('Meldatho reminder run failed',error.message)))},async fetch(request,env){const ORIGIN=siteOrigin(env);if(!ORIGIN)return json({error:'Site origin not configured'},503);const ALLOWED_ORIGIN=new URL(ORIGIN).origin;const origin=request.headers.get('origin');const headers={'access-control-allow-origin':ALLOWED_ORIGIN,'access-control-allow-methods':'GET, POST, OPTIONS','access-control-allow-headers':'Authorization, Content-Type, X-CTI-Staff-Session','vary':'Origin'};if(request.method==='OPTIONS')return new Response(null,{status:204,headers});if(origin&&origin!==ALLOWED_ORIGIN)return json({error:'Origin not allowed'},403,headers);const url=new URL(request.url);const respond=(o,s=200)=>json(o,s,headers);try{
if(url.pathname.startsWith('/v2/persons/')){const action=url.pathname.split('/')[3];if(['people','person'].includes(action)&&request.method==='GET')return await v2PersonRead(request,env,respond,action);return await v2PersonWrite(request,env,respond,action);}

if(url.pathname==='/v2/person-memorial'){
const role=await verify(request,env);
if(!role)return respond({error:'Unauthorized'},401);
if(!['rabbi','secretary'].includes(role))return respond({error:'Forbidden'},403);
const db=env.CTI_V2_DB;
const id=url.searchParams.get('id');
const fields=['hebrew_given_name','hebrew_death_day','hebrew_death_month','hebrew_death_year','biography','memorial_active','public_biography','public_link_url','public_link_label'];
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
if(typeof v.public_biography!=='string'||v.public_biography.length>50000)return respond({error:'Invalid public biography'},400);
if(typeof v.public_link_url!=='string'||typeof v.public_link_label!=='string'||v.public_link_url.length>2048||v.public_link_label.length>120||Boolean(v.public_link_url)!==Boolean(v.public_link_label)||v.public_link_url&&!/^(https?:\/\/[^\s]+|[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_.-]+)*\.html?)$/.test(v.public_link_url))return respond({error:'Invalid public biography link'},400);
const result=await db.prepare('UPDATE persons SET '+fields.map(k=>k+'=?').join(',')+' WHERE person_id=? AND '+fields.map(k=>k+' IS ?').join(' AND ')+' AND life_status IS ?').bind(...fields.map(k=>v[k]),id,...fields.map(k=>before[k]),before.life_status).run();
if(result.meta.changes!==1)return respond({error:'Person changed; reload before saving'},409);
return respond({person:await read()});
}
if(url.pathname==='/public/error-report-contact'&&request.method==='GET'){
 const email=await env.CTI_MAILING_LISTS?.get('email-config:error-report-recipient')||'rabbi@ctipeabody.org';
 return respond({email});
}
if(url.pathname==='/public/history-person'&&request.method==='GET'){
 const id=url.searchParams.get('id');
 const person=await env.CTI_V2_DB.prepare("SELECT p.person_id AS id,p.display_name AS name,CASE WHEN p.membership_status='Meldatho' AND p.memorial_active=1 THEN 'deceased' ELSE 'living' END AS lifeStatus,p.public_biography AS biography,p.public_portrait AS photo,p.public_link_url AS linkUrl,p.public_link_label AS linkLabel FROM persons p WHERE p.person_id=? AND ((p.public_biography IS NOT NULL AND trim(p.public_biography)<>'') OR (p.membership_status='Meldatho' AND p.memorial_active=1))").bind(id).first();
 if(!person)return respond({error:'Biography unavailable'},404);
 const history=await cachedHistory(env);
 const items=history.items.filter(i=>i.identifications.some(p=>p.person_id===id));
 const ids=new Set(items.map(i=>i.item_id));
 const obituaries=history.archives.filter(a=>a.obituary_person_id===id);
 const archives=history.archives.filter(a=>!a.obituary_person_id&&history.memberships.some(m=>m.archive_id===a.archive_id&&ids.has(m.item_id)));
 const obituaryItems=new Set(history.memberships.filter(m=>obituaries.some(a=>a.archive_id===m.archive_id)).map(m=>m.item_id));
 return respond({person,items:items.filter(i=>!obituaryItems.has(i.item_id)),archives,obituaries});
}
if(url.pathname.startsWith('/public/history-asset/')&&request.method==='GET'){
 const path=url.pathname.slice('/public/history-asset/'.length);
 const file=await publishedPrivateAsset(env.CTI_V2_DB,path);
 if(!file)return respond({error:'Asset unavailable'},404);
 if(file.redirectPath)return new Response(null,{status:302,headers:{...headers,Location:'https://raw.githubusercontent.com/ctipeabody-org/CTI-Website/operational-v2-assets/'+file.redirectPath,'Cache-Control':'no-store'}});
 return new Response(file.bytes,{headers:{...headers,'Content-Type':file.mime,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
}
if(url.pathname==='/public/history'&&request.method==='GET'&&url.searchParams.get('revision')==='1'){
 const row=await env.CTI_V2_DB.prepare('SELECT revision FROM history_cache_revision WHERE id=1').first();
 return respond({revision:String(row.revision)});
}
if(url.pathname==='/public/history'&&request.method==='GET'){
 return respond(await cachedHistory(env));
}
if(url.pathname==='/public/leadership'&&request.method==='GET'){
const {results}=await env.CTI_V2_DB.prepare("SELECT p.person_id AS id,p.display_name AS name,CASE WHEN p.membership_status='Meldatho' THEN 'deceased' ELSE 'living' END AS lifeStatus,CASE WHEN p.membership_status<>'Meldatho' THEN p.public_biography ELSE NULL END AS biography,p.public_portrait AS photo,p.public_link_url AS linkUrl,p.public_link_label AS linkLabel,g.name AS category,m.position AS role,m.start_date AS startDate,m.end_date AS endDate,m.display_order AS displayOrder FROM persons p JOIN person_group_memberships m ON p.person_id=m.person_id JOIN person_groups g ON g.group_id=m.group_id WHERE g.name IN ('Board','Founders','Presidents','Historical Leadership','Rabbinic Leadership') AND (g.name!='Board' OR (p.membership_status<>'Meldatho' AND (m.end_date IS NULL OR m.end_date>=date('now')))) ORDER BY m.display_order,p.person_id").all();
return respond({leaders:results});}
if(url.pathname==='/public/meldathos'&&request.method==='GET'){
const {results}=await env.CTI_V2_DB.prepare("SELECT person_id AS id,display_name AS englishName,hebrew_given_name AS hebrewName,hebrew_death_day AS hebrewDay,hebrew_death_month AS hebrewMonth,hebrew_death_year AS hebrewYearOfDeath,death_date AS dateOfDeath,public_portrait AS portrait,public_biography AS biography,public_link_url AS linkUrl,public_link_label AS linkLabel FROM persons WHERE membership_status='Meldatho' AND memorial_active=1 ORDER BY display_name").all();
const db=env.CTI_V2_DB, remembered=new Map();
const rows=(await db.prepare("SELECT m.person_id AS memorialId,p.display_name AS name,CASE WHEN r.person_id_1=m.person_id THEN r.reciprocal_label ELSE r.relationship_label END AS relationshipLabel FROM persons m JOIN relationships r ON m.person_id IN (r.person_id_1,r.person_id_2) JOIN persons p ON p.person_id=CASE WHEN r.person_id_1=m.person_id THEN r.person_id_2 ELSE r.person_id_1 END WHERE m.membership_status='Meldatho' AND m.memorial_active=1 AND p.membership_status<>'Meldatho' AND r.status IN ('confirmed','confirmed_by_user','confirmed_source') AND r.relationship_type!='remembered_by' ORDER BY p.display_name").all()).results;
for(const row of rows){if(!remembered.has(row.memorialId))remembered.set(row.memorialId,[]);remembered.get(row.memorialId).push({name:row.name,relationshipLabel:row.relationshipLabel})}
return respond({people:results.map(({portrait,...p})=>({...p,publicRememberedBy:remembered.get(p.id)||[],approved:true,photo:typeof portrait==='string'&&portrait==='assets/portraits/'+p.id+'.jpg'?portrait:null}))});}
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

if(url.pathname==='/changes'&&request.method==='GET'){
 const role=await verify(request,env);if(!role)return respond({error:'Unauthorized'},401);if(!['rabbi','secretary'].includes(role))return respond({error:'Forbidden'},403);
 const db=env.CTI_V2_DB,where=[],args=[];
 for(const [param,col] of [['type','h.entity_type'],['id','h.entity_id'],['actor','h.changed_by_person_id']]){const value=url.searchParams.get(param);if(value){if(value.length>150)return respond({error:'Invalid filter'},400);where.push(col+'=?');args.push(value)}}
 const offset=Number(url.searchParams.get('offset')||0);if(!Number.isSafeInteger(offset)||offset<0)return respond({error:'Invalid offset'},400);
 const rows=(await db.prepare("SELECT h.*,p.display_name AS actor_name, EXISTS(SELECT 1 FROM change_history u WHERE u.undo_of_change_id=h.change_id) AS undone FROM change_history h LEFT JOIN persons p ON p.person_id=h.changed_by_person_id"+(where.length?' WHERE '+where.join(' AND '):'')+" ORDER BY h.changed_at DESC,h.change_id DESC LIMIT 51 OFFSET ?").bind(...args,offset).all()).results;
 return respond({entries:rows.slice(0,50),next:rows.length>50?offset+50:null});
}
if(url.pathname==='/relationships/review'){
 const role=await verify(request,env);if(!role)return respond({error:'Unauthorized'},401);if(!['rabbi','secretary'].includes(role))return respond({error:'Forbidden'},403);
 const db=env.CTI_V2_DB;
 if(request.method==='GET'){
 const rows=(await db.prepare("SELECT v.*,p.display_name AS name FROM meldatho_relationship_reviews v JOIN persons p ON p.person_id=v.subscriber_person_id WHERE v.status='pending' ORDER BY v.updated_at,v.subscriber_person_id,v.memorial_person_id").all()).results;
 return respond({entries:rows.map(v=>({key:v.subscriber_person_id+':'+v.memorial_person_id,name:v.name,original:v.submitted_label,reason:v.reason,memorialId:v.memorial_person_id})),cursor:null});
 }
 if(request.method==='POST'){
 const b=await request.json();if(typeof b.key!=='string'||!/^P[0-9]+:P[0-9]+$/.test(b.key)||!['resolved','dismissed'].includes(b.decision)||typeof b.note!=='string'||!b.note.trim()||b.note.length>1000)return respond({error:'A decision and review note are required'},400);
 const [a,m]=b.key.split(':');const read=()=>db.prepare('SELECT * FROM meldatho_relationship_reviews WHERE subscriber_person_id=? AND memorial_person_id=?').bind(a,m).first();
 const before=await read();if(!before||before.status!=='pending')return respond({error:'Pending review not found'},404);
 await db.batch([db.prepare("UPDATE meldatho_relationship_reviews SET status=?,updated_at=CURRENT_TIMESTAMP WHERE subscriber_person_id=? AND memorial_person_id=? AND status='pending'").bind(b.decision,a,m),db.prepare('INSERT INTO comm_audit(person_id,action,before_json,after_json,actor) VALUES(?,?,?,?,?)').bind(a,'meldatho-relationship-review',JSON.stringify(before),JSON.stringify({status:b.decision,note:b.note.trim(),memorial_person_id:m}),role)]);
 const after=await read();if(after?.status!==b.decision)return respond({error:'Review decision could not be verified'},409);
 return respond({ok:true,verified:true});
 }
 return respond({error:'Method not allowed'},405);
}
if(url.pathname==='/login'&&request.method==='POST'){const body=await request.json();if(typeof body.password!=='string'||body.password.length>256)return respond({error:'Invalid password'},400);let role=null;if(await passwordCheck(body.password,env.ADMIN_PASSWORD))role='rabbi';else if(await passwordCheck(body.password,env.SECRETARY_PASSWORD))role='secretary';else if(env.PRESIDENT_PASSWORD&&await passwordCheck(body.password,env.PRESIDENT_PASSWORD))role='president';else if(await passwordCheck(body.password,env.BOARD_PASSWORD))role='board';else if(await passwordCheck(body.password,env.MELDADOS_PASSWORD))role='congregant';if(!role)return respond({error:'Incorrect password'},401);if(!env.SESSION_SECRET)return respond({error:'Server session secret is not configured'},503);const session=await issue(role,env.SESSION_SECRET);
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
// Person-bound congregant sessions, separate from staff authorization.
if(url.pathname==='/person-session'&&request.method==='POST'){
 if(!subs||!env.MELDADOS_PASSWORD)return respond({error:'Authentication is temporarily unavailable. Please try again.'},503);
 const ip=request.headers.get('CF-Connecting-IP')||'unknown';
 const bucket=Math.floor(Date.now()/900000);
 const attemptKey='person-auth-attempt:'+await subKey(ip)+':'+bucket;
 const attempts=Number(await subs.get(attemptKey)||0);
 if(attempts>=10)return respond({error:'Too many identification attempts. Please try again in 15 minutes.'},429);
 await subs.put(attemptKey,String(attempts+1),{expirationTtl:1800});

 const b=await request.json(),email=String(b.email||'').trim().toLowerCase();
 if(email.length>254||!/^\S+@[^\s@]+\.[^\s@]+$/.test(email))return respond({error:'Please enter a valid email address.'},400);
 if(typeof b.passcode!=='string'||!b.passcode.trim()||b.passcode.length>256)return respond({error:'Please enter the CTI passcode.'},400);
 if(!await passwordCheck(b.passcode,env.MELDADOS_PASSWORD))return respond({error:'The CTI passcode is incorrect.'},401);
 const matches=(await env.CTI_V2_DB.prepare("SELECT DISTINCT p.person_id,p.display_name FROM persons p JOIN contact_methods c ON c.person_id=p.person_id WHERE c.method_type='email' AND lower(c.normalized_value)=? AND p.membership_status<>'Meldatho' AND p.membership_status='Current'").bind(email).all()).results;
 if(matches.length!==1)return respond({error:'Your email address could not be uniquely matched to an eligible Person record. Please contact the synagogue office.'},409);
 const session=token();await subs.put('person-session:'+session,JSON.stringify({personId:matches[0].person_id,email,name:matches[0].display_name}),{expirationTtl:3600});return respond({ok:true,token:session,name:matches[0].display_name,expiresIn:3600});
}
const personSession=async(value)=>{if(typeof value!=='string'||! /^[a-f0-9-]{72}$/.test(value)||!subs)return null;const s=await subs.get('person-session:'+value,'json');if(!s)return null;const eligible=await env.CTI_V2_DB.prepare("SELECT p.person_id FROM persons p JOIN contact_methods c ON c.person_id=p.person_id WHERE p.person_id=? AND p.membership_status<>'Meldatho' AND p.membership_status='Current' AND c.method_type='email' AND lower(c.normalized_value)=?").bind(s.personId,s.email).first();return eligible?s:null;};

if(url.pathname.startsWith('/v2/history-editor/')){
 const session=await personSession(request.headers.get('Authorization')?.replace(/^Bearer /i,''));
 if(!session)return respond({error:'Authentication required'},401);
 const staffToken=request.headers.get('X-CTI-Staff-Session');
 const staffRole=staffToken?await verify(new Request(request.url,{headers:{Authorization:'Bearer '+staffToken}}),env):null;
 if(staffToken&&!['rabbi','secretary'].includes(staffRole))return respond({error:'Historical administration requires Rabbi or Secretary access'},403);
 const actor={personId:session.personId,role:staffRole||'congregant'},db=env.CTI_V2_DB;
 const action=url.pathname.split('/').pop(),id=url.searchParams.get('id');
 try{
  if(request.method==='GET'){
   if(action==='obituary-persons'){const q=String(url.searchParams.get('q')||'').trim();return respond({persons:q.length<2?[]:(await db.prepare("SELECT person_id,display_name,public_portrait FROM persons WHERE life_status='deceased' AND instr(lower(display_name),lower(?))>0 ORDER BY display_name LIMIT 30").bind(q).all()).results});}
   if(action==='proposals')return respond({proposals:await listProposals(db,actor)});
   if(action==='upload-recovery')return respond({uploads:await recoveryList(db,actor)});
   if(action==='resume-upload'){
    const r=await resumeUpload(db,actor,url.searchParams.get('type'),id,historyPrivateStorage(db,actor));
    return respond(r.completed?r:{...r,verified:githubBase64(r.verified)});
   }
   if(action==='proposal-record')return respond({record:await proposalRecord(db,actor,url.searchParams.get('kind'),id)});
   if(action==='proposal-persons')return respond({persons:await searchPublicIdentificationPersons(db,actor,url.searchParams.get('q'))});
   if(action==='identifications')return respond(await readIdentifications(db,actor,id));
   if(action==='enhancement')return respond(await enhancementStatus(db,actor,id));
   if(action==='asset'){
    const file=await editorHistoryAsset(db,actor,id,url.searchParams.get('path'));
    if(!file)return respond({error:'Asset unavailable'},404);
    if(file.redirectPath){
     const source='https://raw.githubusercontent.com/ctipeabody-org/CTI-Website/operational-v2-assets/'+file.redirectPath.split('/').map(encodeURIComponent).join('/');
     const remote=await fetch(source);
     if(!remote.ok)return respond({error:'Asset unavailable'},404);
     return new Response(remote.body,{headers:{...headers,'Content-Type':remote.headers.get('Content-Type')||'application/octet-stream','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
    }
    return new Response(file.bytes,{headers:{...headers,'Content-Type':file.mime,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
   }
   if(action==='identification-persons')return respond({persons:await searchIdentificationPersons(db,actor,id,url.searchParams.get('q'))});
   if(action==='co-creators')return respond({persons:await searchCoCreators(db,actor,id,url.searchParams.get('q'))});
   if(action==='workspace')return respond({name:session.name,role:actor.role,...await contributionWorkspace(db,actor)});
   if(action==='archive')return respond({archive:await archiveDetail(db,actor,id)});
   if(action==='item')return respond({item:await readEditableItem(db,actor,id)});
   if(action==='search')return respond({items:await selectableItems(db,actor,url.searchParams.get('q')||'')});
  }
  if(request.method==='POST'){
   if(['upload-original','upload-thumbnail','upload-enhanced','upload-enhanced-thumbnail'].includes(action)){
    if(Number(request.headers.get('Content-Length')||0)>23*1024*1024)return respond({error:'Upload too large'},413);
    const form=await request.formData(),file=form.get('file');
    if(!(file instanceof File)||file.size>(['upload-original','upload-enhanced'].includes(action)?20:2)*1024*1024)return respond({error:'Invalid upload'},400);
    const bytes=new Uint8Array(await file.arrayBuffer()),storage=historyPrivateStorage(db,actor);
    if(action==='upload-original'){
     const metadata=JSON.parse(form.get('metadata'));metadata.client_key||=crypto.randomUUID();
     const r=await beginHistoryIntake(db,subs,actor,metadata,bytes,storage);
     return respond(r.completed?r:{...r,verified:githubBase64(r.verified)});
    }
    if(action==='upload-enhanced'){
     const r=await beginEnhancement(db,subs,actor,id,bytes,storage,String(form.get('client_key')||crypto.randomUUID()));
     return respond(r.completed?r:{...r,verified:githubBase64(r.verified)});
    }
    if(action==='upload-enhanced-thumbnail'){
     const result=await finishEnhancement(db,subs,actor,String(form.get('ticket')),bytes,storage);
     let replication_pending=false;
     if(result.publication_status==='published'){
      try{await replicatePublishedAssets(db,actor,result.item_id,historyGithubStorage(env))}
      catch(e){replication_pending=true;console.error('Published enhancement replication pending',e.message)}
     }
     return respond({...result,replication_pending});
    }
    return respond(await finishHistoryIntake(db,subs,actor,String(form.get('ticket')),bytes,storage));
   }
   const b=await request.json();
   if(action==='detach-upload')return respond(await detachRecoveryArchive(db,actor,id));
   if(action==='proposals')return respond(await submitProposal(db,actor,b));
   if(action==='review-proposal')return respond(await reviewProposal(db,actor,id,b));
   if(action==='identifications')return respond(await saveIdentifications(db,actor,id,b));
   if(action==='archive')return respond({archive:await saveArchive(db,actor,b)});
   if(action==='co-creators')return respond({archive:await addCoCreator(db,actor,id,b.person_id)});
   if(action==='item'){
    const item=await saveItemMetadata(db,actor,id,b);
    let replication_pending=false;
    if(item.publication_status==='published'&&['rabbi','secretary'].includes(actor.role)){
     try{await replicatePublishedAssets(db,actor,id,historyGithubStorage(env))}
     catch(e){replication_pending=true;console.error('Published asset replication pending',e.message)}
    }
    return respond({item,replication_pending});
   }
  }
  return respond({error:'Unknown editor action'},404);
 }catch(e){console.error('History editor',e.message);return respond({error:'Unable to complete editor request. '+(e.message.includes('reload')?'Reload before retrying.':'Check your selections and permissions.')},400)}
}


if(url.pathname==='/directory-session'&&request.method==='POST'){
 if(!subs||!env.CONGREGATION_PASSWORD)return respond({error:'Directory authentication unavailable'},503);
 const ip=request.headers.get('CF-Connecting-IP')||'unknown',key='directory-attempt:'+await subKey(ip)+':'+Math.floor(Date.now()/900000);
 const attempts=Number(await subs.get(key)||0);if(attempts>=10)return respond({error:'Try again in 15 minutes'},429);
 await subs.put(key,String(attempts+1),{expirationTtl:1800});
 const b=await request.json(),email=String(b.email||'').trim().toLowerCase();
 if(email.length>254||!/^\S+@[^\s@]+\.[^\s@]+$/.test(email)||typeof b.password!=='string'||b.password.length>256||!await passwordCheck(b.password,env.CONGREGATION_PASSWORD))return respond({error:'Invalid email or congregation password'},401);
 const matches=(await env.CTI_V2_DB.prepare("SELECT DISTINCT p.person_id,p.display_name FROM persons p JOIN contact_methods c ON c.person_id=p.person_id WHERE p.membership_status='Current' AND p.life_status='living' AND c.method_type='email' AND lower(c.normalized_value)=?").bind(email).all()).results;
 if(matches.length!==1)return respond({error:'Email could not be uniquely matched; contact the office'},409);
 const session=token();await subs.put('directory-session:'+session,JSON.stringify({personId:matches[0].person_id,email}),{expirationTtl:3600});return respond({token:session});
}
if(['/directory/people','/directory/me'].includes(url.pathname)){
 const t=(request.headers.get('Authorization')||'').replace(/^Bearer /,'');
 const session=/^[a-f0-9-]{72}$/.test(t)&&subs?await subs.get('directory-session:'+t,'json'):null;
 if(!session)return respond({error:'Authenticate to continue'},401);
 const db=env.CTI_V2_DB,id=session.personId;
 if(!await db.prepare("SELECT p.person_id FROM persons p JOIN contact_methods c ON c.person_id=p.person_id WHERE p.person_id=? AND p.membership_status='Current' AND p.life_status='living' AND c.method_type='email' AND lower(c.normalized_value)=?").bind(id,session.email).first())return respond({error:'Session expired'},401);
 const installed=await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='person_directory_preferences'").first();
 const action=url.searchParams.get('action');
 if(action==='save'&&request.method==='POST'){
  const draft=await request.json();
  if(!draft||!Array.isArray(draft.operations)||draft.operations.length>100)return respond({error:'Invalid draft'},400);
  const fields=['display_name','given_name','family_name','hebrew_given_name','birth_month','birth_day','birth_year','public_biography'];
  const person=await db.prepare('SELECT '+fields.join(',')+',public_portrait FROM persons WHERE person_id=?').bind(id).first();
  const contacts=(await db.prepare('SELECT contact_id,method_type,value FROM contact_methods WHERE person_id=? ORDER BY contact_id').bind(id).all()).results;
  const consent=installed?await db.prepare('SELECT opted_in FROM person_directory_preferences WHERE person_id=?').bind(id).first():null;
  const before={person,contacts,consent};
  if(draft.expected!==JSON.stringify(before))return respond({error:'Record changed; reload'},409);
  const v=draft.values;
  if(!v||Object.keys(v).length!==fields.length||Object.keys(v).some(k=>!fields.includes(k))||typeof draft.optedIn!=='boolean')return respond({error:'Invalid personal fields'},400);
  for(const k of fields){if(k.startsWith('birth_')){const max=k==='birth_month'?12:k==='birth_day'?31:new Date().getFullYear();if(v[k]!==null&&(!Number.isInteger(v[k])||v[k]<1||v[k]>max))return respond({error:'Invalid birthday'},400)}else if(typeof v[k]!=='string'||v[k].length>(k==='public_biography'?50000:200))return respond({error:'Invalid personal information'},400)}
  if(!v.display_name.trim()||(v.birth_month===null)!==(v.birth_day===null)||v.birth_year!==null&&v.birth_month===null||v.birth_month!==null&&v.birth_day>new Date(Date.UTC(v.birth_year??2000,v.birth_month,0)).getUTCDate())return respond({error:'Invalid name or birthday'},400);
  if(!installed&&draft.optedIn)return respond({error:'Directory schema not installed'},409);
  const transactionGuards=[],ancestryAdds=[],auditChanges=[];
  const statements=[],next=new Map(contacts.map(c=>[c.contact_id,{...c}])),seen=new Set(),relationshipTargets=new Set();let groupSeen=false;
  for(const op of draft.operations){
   if(!op||typeof op!=='object'||Array.isArray(op))return respond({error:'Invalid draft operation'},400);
   if(op.kind==='groups'){
    if(groupSeen)return respond({error:'Duplicate group draft'},400);groupSeen=true;
    const readGroups=async()=> (await db.prepare("SELECT g.group_id,g.name,EXISTS(SELECT 1 FROM person_group_memberships m WHERE m.group_id=g.group_id AND m.person_id=? AND (m.start_date IS NULL OR m.start_date<=date('now')) AND (m.end_date IS NULL OR m.end_date>=date('now'))) AS enrolled,EXISTS(SELECT 1 FROM person_group_memberships m WHERE m.group_id=g.group_id AND m.person_id=? AND (m.position IS NOT NULL OR m.start_date IS NOT NULL OR m.end_date IS NOT NULL OR m.display_order IS NOT NULL)) AS protected FROM person_groups g WHERE g.group_type='static' AND g.group_id NOT LIKE 'meldatho-%' AND lower(g.name) NOT IN ('board','membership','founders','presidents','historical leadership','rabbinic leadership') AND g.board_can_add IS NOT 0 ORDER BY g.name COLLATE NOCASE,g.group_id").bind(id,id).all()).results;
    const groups=await readGroups();
    transactionGuards.push(db.prepare("SELECT CASE WHEN (SELECT json_group_array(json_object('group_id',group_id,'name',name,'enrolled',enrolled,'protected',protected)) FROM (SELECT g.group_id,g.name,EXISTS(SELECT 1 FROM person_group_memberships m WHERE m.group_id=g.group_id AND m.person_id=? AND (m.start_date IS NULL OR m.start_date<=date('now')) AND (m.end_date IS NULL OR m.end_date>=date('now'))) AS enrolled,EXISTS(SELECT 1 FROM person_group_memberships m WHERE m.group_id=g.group_id AND m.person_id=? AND (m.position IS NOT NULL OR m.start_date IS NOT NULL OR m.end_date IS NOT NULL OR m.display_order IS NOT NULL)) AS protected FROM person_groups g WHERE g.group_type='static' AND g.group_id NOT LIKE 'meldatho-%' AND lower(g.name) NOT IN ('board','membership','founders','presidents','historical leadership','rabbinic leadership') AND g.board_can_add IS NOT 0 ORDER BY g.name COLLATE NOCASE,g.group_id)) IS ? THEN 1 ELSE abs(-9223372036854775808) END").bind(id,id,JSON.stringify(groups)));
    if(op.expected!==JSON.stringify(groups))return respond({error:'Group memberships changed; reload'},409);
    if(!Array.isArray(op.selected)||new Set(op.selected).size!==op.selected.length||op.selected.some(g=>!groups.some(x=>x.group_id===g)))return respond({error:'Invalid group selection'},400);
    auditChanges.push({kind:'groups',before:groups,after:groups.map(g=>({...g,enrolled:op.selected.includes(g.group_id)?1:0}))});
    const wanted=new Set(op.selected);
    for(const g of groups){if(!!g.enrolled===wanted.has(g.group_id))continue;if(g.protected)return respond({error:'Membership managed by staff'},403);
    if(wanted.has(g.group_id))statements.push(db.prepare("INSERT INTO person_group_memberships(membership_id,group_id,person_id) SELECT ?,?,? WHERE NOT EXISTS (SELECT 1 FROM person_group_memberships WHERE group_id=? AND person_id=?)").bind(crypto.randomUUID(),g.group_id,id,g.group_id,id));
    else statements.push(db.prepare("DELETE FROM person_group_memberships WHERE group_id=? AND person_id=? AND position IS NULL AND start_date IS NULL AND end_date IS NULL AND display_order IS NULL").bind(g.group_id,id));}
    continue;
   }
   if(op.kind==='relationships'){
 const read=async()=> (await db.prepare("SELECT r.relationship_id,r.person_id_1,r.person_id_2,r.relationship_type,r.relationship_label,r.reciprocal_label,p.person_id AS other_id,p.display_name AS other_name,p.membership_status,p.life_status,EXISTS(SELECT 1 FROM meldatho_subscriptions s WHERE s.subscriber_person_id=? AND s.memorial_person_id=p.person_id) AS notify FROM relationships r JOIN persons p ON p.person_id=CASE WHEN r.person_id_1=? THEN r.person_id_2 ELSE r.person_id_1 END WHERE r.person_id_1=? OR r.person_id_2=? ORDER BY r.relationship_id").bind(id,id,id,id).all()).results;
 const before=await read(),b=op;
    transactionGuards.push(db.prepare("SELECT CASE WHEN (SELECT json_group_array(json_object('relationship_id',relationship_id,'person_id_1',person_id_1,'person_id_2',person_id_2,'relationship_type',relationship_type,'relationship_label',relationship_label,'reciprocal_label',reciprocal_label,'other_id',other_id,'other_name',other_name,'membership_status',membership_status,'life_status',life_status,'notify',notify)) FROM (SELECT r.relationship_id,r.person_id_1,r.person_id_2,r.relationship_type,r.relationship_label,r.reciprocal_label,p.person_id AS other_id,p.display_name AS other_name,p.membership_status,p.life_status,EXISTS(SELECT 1 FROM meldatho_subscriptions s WHERE s.subscriber_person_id=? AND s.memorial_person_id=p.person_id) AS notify FROM relationships r JOIN persons p ON p.person_id=CASE WHEN r.person_id_1=? THEN r.person_id_2 ELSE r.person_id_1 END WHERE r.person_id_1=? OR r.person_id_2=? ORDER BY r.relationship_id)) IS ? THEN 1 ELSE abs(-9223372036854775808) END").bind(id,id,id,id,JSON.stringify(before)));
 if(b.expected!==JSON.stringify(before))return respond({error:'Relationships changed; reload'},409);
 const old=before.find(r=>r.relationship_id===b.relationshipId),other=b.operation==='add'?b.otherId:old?.other_id;
 if(!other||other===id||!['add','edit','remove','notify'].includes(b.operation))return respond({error:'Invalid relationship operation'},400);
 if(relationshipTargets.has(other))return respond({error:'Multiple changes to the same relationship; revise draft'},409);relationshipTargets.add(other);
 const p=await db.prepare('SELECT person_id,membership_status,life_status FROM persons WHERE person_id=?').bind(other).first();if(!p)return respond({error:'Person not found'},404);
 transactionGuards.push(db.prepare("SELECT CASE WHEN EXISTS(SELECT 1 FROM persons WHERE person_id=? AND membership_status IS ? AND life_status IS ?) THEN 1 ELSE abs(-9223372036854775808) END").bind(other,p.membership_status,p.life_status));
 const deceased=p.life_status==='deceased',relationshipStatements=[];let after=null;
 if(b.operation==='add'||b.operation==='edit'){
 if(b.operation==='add'&&!deceased&&(!installed||!await db.prepare("SELECT p.person_id FROM persons p JOIN person_directory_preferences d ON d.person_id=p.person_id WHERE p.person_id=? AND p.life_status='living' AND p.membership_status='Current' AND d.opted_in=1").bind(other).first()))return respond({error:'Person is not an eligible relationship candidate'},403);
 if(b.operation==='add'&&!deceased)transactionGuards.push(db.prepare("SELECT CASE WHEN EXISTS(SELECT 1 FROM persons p JOIN person_directory_preferences d ON d.person_id=p.person_id WHERE p.person_id=? AND p.life_status='living' AND p.membership_status='Current' AND d.opted_in=1) THEN 1 ELSE abs(-9223372036854775808) END").bind(other));
 const type=b.type;if(!['parent','child','spouse','former_spouse','sibling','guardian','dependent','grandparent','grandchild','friend','other'].includes(type)||before.some(r=>r.other_id===other&&r.relationship_id!==old?.relationship_id))return respond({error:'Invalid or duplicate relationship'},409);
 const inverse={child:'parent',dependent:'guardian',grandchild:'grandparent'},canonical=inverse[type]||type;let a=inverse[type]?other:id,c=inverse[type]?id:other;if(['spouse','former_spouse','sibling','friend','other'].includes(canonical)&&a>c)[a,c]=[c,a];
 const label=String(b.label||'').trim(),reciprocal=String(b.reciprocalLabel||'').trim();if(label.length>120||reciprocal.length>120)return respond({error:'Invalid relationship label'},400);
 after={relationship_id:old?.relationship_id||'R-'+crypto.randomUUID(),person_id_1:a,person_id_2:c,relationship_type:canonical,status:'confirmed_by_user',relationship_label:(a===id?label:reciprocal)||null,reciprocal_label:(a===id?reciprocal:label)||null};
 if(['parent','grandparent'].includes(canonical))ancestryAdds.push(after);
 if(b.operation==='edit'){relationshipStatements.push(db.prepare('UPDATE relationships SET person_id_1=?,person_id_2=?,relationship_type=?,relationship_label=?,reciprocal_label=?,status=? WHERE relationship_id=?').bind(a,c,canonical,after.relationship_label,after.reciprocal_label,after.status,old.relationship_id))}else relationshipStatements.push(relationshipInsert(db,after));
 }else if(b.operation==='remove'){relationshipStatements.push(db.prepare('DELETE FROM relationships WHERE relationship_id=? AND (person_id_1=? OR person_id_2=?)').bind(old.relationship_id,id,id))}
 else {if(!deceased)return respond({error:'Not a Meldatho'},400);after=old}
 if(deceased&&b.operation!=='remove'){
 if(typeof b.notify!=='boolean')return respond({error:'Notification preference required'},400);
 if(b.notify)relationshipStatements.push(db.prepare("INSERT INTO meldatho_subscriptions(subscriber_person_id,memorial_person_id,relationship_choice,relationship_other) SELECT ?,?,'','' WHERE NOT EXISTS (SELECT 1 FROM meldatho_subscriptions WHERE subscriber_person_id=? AND memorial_person_id=?)").bind(id,other,id,other));
 else relationshipStatements.push(db.prepare('DELETE FROM meldatho_subscriptions WHERE subscriber_person_id=? AND memorial_person_id=?').bind(id,other));
 }

 auditChanges.push({kind:'relationship',before:old||null,after:b.operation==='remove'?null:after,notification:b.operation==='remove'?old?.notify:b.notify});
 statements.push(...relationshipStatements);
 continue;
   }
   if(op.kind!=='contact')return respond({error:'Unsupported draft operation'},400);
   if(op.operation==='add'&&op.contactId!==undefined)return respond({error:'New contacts must not specify an existing ID'},400);
   const old=next.get(op.contactId),type=old?.method_type||op.type,value=String(op.value||'').trim();
   if(!['add','edit','remove'].includes(op.operation)||op.operation!=='add'&&(!old||seen.has(op.contactId)))return respond({error:'Invalid contact operation'},400);
   if(old?.method_type==='email'&&old.value.toLowerCase()===session.email)return respond({error:'Authentication email must be changed through the office'},403);
   if(op.operation!=='remove'&&(!['email','phone','telephone'].includes(type)||value.length>254||!(type==='email'?/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value):/^\+?[0-9().\s-]{7,40}$/.test(value))))return respond({error:'Invalid contact'},400);
   const normalized=type==='email'?value.toLowerCase():value.replace(/[^0-9+]/g,'');
   const cid=old?.contact_id||'C-'+crypto.randomUUID();seen.add(cid);
   if(op.operation==='remove'){next.delete(cid);statements.push(db.prepare('DELETE FROM contact_methods WHERE person_id=? AND contact_id=?').bind(id,cid));continue}
   if(type==='email'&&await db.prepare("SELECT contact_id FROM contact_methods WHERE method_type='email' AND lower(normalized_value)=? AND person_id<>?").bind(normalized,id).first())return respond({error:'Email already registered'},409);
   if(type==='email')transactionGuards.push(db.prepare("SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM contact_methods WHERE method_type='email' AND lower(normalized_value)=? AND person_id<>?) THEN 1 ELSE abs(-9223372036854775808) END").bind(normalized,id));
   next.set(cid,{contact_id:cid,method_type:type,value});
   statements.push(old?db.prepare('UPDATE contact_methods SET value=?,normalized_value=?,review_status=? WHERE person_id=? AND contact_id=?').bind(value,normalized,'confirmed_by_user',id,cid):db.prepare('INSERT INTO contact_methods(contact_id,person_id,method_type,value,normalized_value,review_status) VALUES(?,?,?,?,?,?)').bind(cid,id,type,value,normalized,'confirmed_by_user'));
  }
  const keys=new Set();for(const c of next.values()){const key=c.method_type==='email'?'email:'+c.value.toLowerCase():['phone','telephone'].includes(c.method_type)?'phone:'+c.value.replace(/[^0-9+]/g,''):null;if(key&&keys.has(key))return respond({error:'Duplicate contact'},409);if(key)keys.add(key)}
  // Validate the final graph after all staged relationship writes, within the same batch.
  for(const edge of ancestryAdds)statements.push(db.prepare("WITH RECURSIVE edges(a,b) AS (SELECT CASE WHEN relationship_type IN ('child','grandchild') THEN person_id_2 ELSE person_id_1 END,CASE WHEN relationship_type IN ('child','grandchild') THEN person_id_1 ELSE person_id_2 END FROM relationships WHERE relationship_type IN ('parent','grandparent','child','grandchild') AND status IN ('confirmed','confirmed_by_user')), reachable(node) AS (SELECT ? UNION SELECT edges.b FROM edges JOIN reachable ON edges.a=reachable.node) SELECT CASE WHEN EXISTS(SELECT 1 FROM reachable WHERE node=?) THEN abs(-9223372036854775808) ELSE 1 END").bind(edge.person_id_2,edge.person_id_1));
  statements.push(db.prepare('UPDATE persons SET '+fields.map(k=>k+'=?').join(',')+' WHERE person_id=?').bind(...fields.map(k=>v[k]),id));
  if(installed)statements.push(db.prepare('INSERT INTO person_directory_preferences(person_id,opted_in,consent_at) VALUES(?,?,?) ON CONFLICT(person_id) DO UPDATE SET opted_in=excluded.opted_in,consent_at=CASE WHEN person_directory_preferences.opted_in=excluded.opted_in THEN person_directory_preferences.consent_at ELSE excluded.consent_at END').bind(id,draft.optedIn?1:0,draft.optedIn?new Date().toISOString():null));
  statements.push(db.prepare('INSERT INTO comm_audit(person_id,action,before_json,after_json,actor) VALUES(?,?,?,?,?)').bind(id,'self-draft',JSON.stringify({...before,changes:auditChanges.map(c=>({kind:c.kind,value:c.before}))}),JSON.stringify({values:v,contacts:[...next.values()],optedIn:draft.optedIn,changes:auditChanges.map(c=>({kind:c.kind,value:c.after,notification:c.notification}))}),id));
  // A failing guard aborts the entire D1 batch, including audit writes.
  const guard=db.prepare("SELECT CASE WHEN EXISTS(SELECT 1 FROM persons WHERE person_id=? AND life_status='living' AND membership_status='Current' AND "+fields.map(k=>k+' IS ?').join(' AND ')+" AND public_portrait IS ?) AND (SELECT count(*) FROM contact_methods WHERE person_id=?)=? AND EXISTS(SELECT 1 FROM contact_methods WHERE person_id=? AND method_type='email' AND lower(normalized_value)=?) THEN 1 ELSE abs(-9223372036854775808) END").bind(id,...fields.map(k=>person[k]),person.public_portrait,id,contacts.length,id,session.email);
  const contactGuards=contacts.map(c=>db.prepare("SELECT CASE WHEN EXISTS(SELECT 1 FROM contact_methods WHERE person_id=? AND contact_id=? AND method_type IS ? AND value IS ?) THEN 1 ELSE abs(-9223372036854775808) END").bind(id,c.contact_id,c.method_type,c.value));
  if(installed)transactionGuards.push(db.prepare("SELECT CASE WHEN (SELECT opted_in FROM person_directory_preferences WHERE person_id=?) IS ? THEN 1 ELSE abs(-9223372036854775808) END").bind(id,consent?.opted_in??null));
  try{await db.batch([guard,...contactGuards,...transactionGuards,...statements])}catch(e){return respond({error:'Draft transaction rejected; no relational changes committed'},409)}return respond({ok:true});
 }

 if(url.pathname==='/directory/people'){
  if(request.method!=='GET')return respond({error:'Method not allowed'},405);
  return respond({people:installed?(await db.prepare("SELECT p.display_name,p.public_portrait FROM persons p JOIN person_directory_preferences d ON d.person_id=p.person_id WHERE p.membership_status='Current' AND p.life_status='living' AND d.opted_in=1 ORDER BY p.family_name COLLATE NOCASE,p.given_name COLLATE NOCASE,p.display_name COLLATE NOCASE,p.person_id").all()).results:[]});
 }


 if(url.searchParams.get('action')==='logout'&&request.method==='POST'){await subs.delete('directory-session:'+t);return respond({ok:true})}
 if(url.searchParams.get('action')==='portrait'&&request.method==='POST'){
 const b=await request.json(),photo=b.photo;
 if(typeof photo!=='string'||!/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(photo)||photo.length>900000)return respond({error:'Upload a normalized JPEG portrait'},400);
 const bytes=un64(photo.split(',')[1]);if(bytes[0]!==255||bytes[1]!==216)return respond({error:'Invalid JPEG'},400);
 const current=await db.prepare('SELECT public_portrait FROM persons WHERE person_id=?').bind(id).first();
 if(current.public_portrait!==b.expected)return respond({error:'Portrait changed; reload'},409);
 try{return respond({ok:true,...await replaceMemorialPortrait(env,id,id,'congregant',bytes,null,true)})}catch(e){return respond({error:e.message},409)}
 }
 if(url.searchParams.get('action')==='groups'){
 const read=async()=> (await db.prepare("SELECT g.group_id,g.name,EXISTS(SELECT 1 FROM person_group_memberships m WHERE m.group_id=g.group_id AND m.person_id=? AND (m.start_date IS NULL OR m.start_date<=date('now')) AND (m.end_date IS NULL OR m.end_date>=date('now'))) AS enrolled,EXISTS(SELECT 1 FROM person_group_memberships m WHERE m.group_id=g.group_id AND m.person_id=? AND (m.position IS NOT NULL OR m.start_date IS NOT NULL OR m.end_date IS NOT NULL OR m.display_order IS NOT NULL)) AS protected FROM person_groups g WHERE g.group_type='static' AND g.group_id NOT LIKE 'meldatho-%' AND lower(g.name) NOT IN ('board','membership','founders','presidents','historical leadership','rabbinic leadership') AND g.board_can_add IS NOT 0 ORDER BY g.name COLLATE NOCASE,g.group_id").bind(id,id).all()).results;
 const before=await read();if(request.method==='GET')return respond({groups:before,expected:JSON.stringify(before)});
 if(request.method!=='POST')return respond({error:'Method not allowed'},405);
 const b=await request.json();if(b.expected!==JSON.stringify(before))return respond({error:'Group memberships changed; reload'},409);
 if(!Array.isArray(b.selected)||new Set(b.selected).size!==b.selected.length||b.selected.some(g=>!before.some(x=>x.group_id===g)))return respond({error:'Invalid group selection'},400);
 const wanted=new Set(b.selected),stmts=[];
 for(const g of before){if(!!g.enrolled===wanted.has(g.group_id))continue;if(g.protected)return respond({error:'This membership is managed by staff'},403);
 if(wanted.has(g.group_id))stmts.push(db.prepare("INSERT INTO person_group_memberships(membership_id,group_id,person_id) SELECT ?,?,? WHERE NOT EXISTS (SELECT 1 FROM person_group_memberships WHERE group_id=? AND person_id=?)").bind(crypto.randomUUID(),g.group_id,id,g.group_id,id));
 else stmts.push(db.prepare("DELETE FROM person_group_memberships WHERE group_id=? AND person_id=? AND position IS NULL AND start_date IS NULL AND end_date IS NULL AND display_order IS NULL").bind(g.group_id,id));
 }
 if(stmts.length){stmts.push(db.prepare('INSERT INTO comm_audit(person_id,action,before_json,after_json,actor) VALUES(?,?,?,?,?)').bind(id,'self-groups',JSON.stringify(before),JSON.stringify(b.selected),id));await db.batch(stmts)}
 const saved=await read();if(saved.some(g=>!!g.enrolled!==wanted.has(g.group_id)))return respond({error:'Group readback differs; reload'},409);return respond({groups:saved,expected:JSON.stringify(saved),verified:true});
 }
 if(url.searchParams.get('action')==='relationships'){
 const read=async()=> (await db.prepare("SELECT r.relationship_id,r.person_id_1,r.person_id_2,r.relationship_type,r.relationship_label,r.reciprocal_label,p.person_id AS other_id,p.display_name AS other_name,p.membership_status,p.life_status,EXISTS(SELECT 1 FROM meldatho_subscriptions s WHERE s.subscriber_person_id=? AND s.memorial_person_id=p.person_id) AS notify FROM relationships r JOIN persons p ON p.person_id=CASE WHEN r.person_id_1=? THEN r.person_id_2 ELSE r.person_id_1 END WHERE r.person_id_1=? OR r.person_id_2=? ORDER BY r.relationship_id").bind(id,id,id,id).all()).results;
 const before=await read();
 if(request.method==='GET'){const people=(await db.prepare("SELECT person_id,display_name,membership_status,life_status FROM persons WHERE person_id<>? AND (life_status='deceased' OR (life_status='living' AND membership_status='Current' AND person_id IN (SELECT person_id FROM person_directory_preferences WHERE opted_in=1))) ORDER BY display_name COLLATE NOCASE").bind(id).all()).results;return respond({relationships:before,people,expected:JSON.stringify(before)})}
 if(request.method!=='POST')return respond({error:'Method not allowed'},405);
 const b=await request.json();if(b.expected!==JSON.stringify(before))return respond({error:'Relationships changed; reload'},409);
 const old=before.find(r=>r.relationship_id===b.relationshipId),other=b.operation==='add'?b.otherId:old?.other_id;
 if(!other||other===id||!['add','remove','notify'].includes(b.operation))return respond({error:'Invalid relationship operation'},400);
 const p=await db.prepare('SELECT person_id,membership_status,life_status FROM persons WHERE person_id=?').bind(other).first();if(!p)return respond({error:'Person not found'},404);
 const deceased=p.life_status==='deceased',statements=[];let after=null;
 if(b.operation==='add'){
 if(!deceased&&(!installed||!await db.prepare("SELECT p.person_id FROM persons p JOIN person_directory_preferences d ON d.person_id=p.person_id WHERE p.person_id=? AND p.life_status='living' AND p.membership_status='Current' AND d.opted_in=1").bind(other).first()))return respond({error:'Person is not an eligible relationship candidate'},403);
 const type=b.type;if(!['parent','child','spouse','former_spouse','sibling','guardian','dependent','grandparent','grandchild','friend','other'].includes(type)||before.some(r=>r.other_id===other))return respond({error:'Invalid or duplicate relationship'},409);
 const inverse={child:'parent',dependent:'guardian',grandchild:'grandparent'},canonical=inverse[type]||type;let a=inverse[type]?other:id,c=inverse[type]?id:other;if(['spouse','former_spouse','sibling','friend','other'].includes(canonical)&&a>c)[a,c]=[c,a];
 const label=String(b.label||'').trim();if(label.length>120)return respond({error:'Invalid relationship label'},400);
 after={relationship_id:'R-'+crypto.randomUUID(),person_id_1:a,person_id_2:c,relationship_type:canonical,status:'confirmed_by_user',relationship_label:a===id?label||null:null,reciprocal_label:a===id?null:label||null};
 if(['parent','grandparent'].includes(canonical)&&await circularAncestry(db,after))return respond({error:'Circular ancestry'},409);
 statements.push(relationshipInsert(db,after));
 }else if(b.operation==='remove'){statements.push(db.prepare('DELETE FROM relationships WHERE relationship_id=? AND (person_id_1=? OR person_id_2=?)').bind(old.relationship_id,id,id))}
 else {if(!deceased)return respond({error:'Not a Meldatho'},400);after=old}
 if(deceased&&b.operation!=='remove'){
 if(typeof b.notify!=='boolean')return respond({error:'Notification preference required'},400);
 if(b.notify)statements.push(db.prepare("INSERT INTO meldatho_subscriptions(subscriber_person_id,memorial_person_id,relationship_choice,relationship_other) SELECT ?,?,'','' WHERE NOT EXISTS (SELECT 1 FROM meldatho_subscriptions WHERE subscriber_person_id=? AND memorial_person_id=?)").bind(id,other,id,other));
 else statements.push(db.prepare('DELETE FROM meldatho_subscriptions WHERE subscriber_person_id=? AND memorial_person_id=?').bind(id,other));
 }
 statements.push(db.prepare('INSERT INTO comm_audit(person_id,action,before_json,after_json,actor) VALUES(?,?,?,?,?)').bind(id,'self-relationship-'+b.operation,JSON.stringify(old||null),JSON.stringify({relationship:after,notify:b.notify}),id));
 await db.batch(statements);const saved=await read();return respond({relationships:saved,expected:JSON.stringify(saved)});
 }
 const fields=['display_name','given_name','family_name','hebrew_given_name','birth_month','birth_day','birth_year','public_biography'];
 const read=async()=>({person:await db.prepare('SELECT '+fields.join(',')+',public_portrait FROM persons WHERE person_id=?').bind(id).first(),contacts:(await db.prepare('SELECT contact_id,method_type,value FROM contact_methods WHERE person_id=? ORDER BY contact_id').bind(id).all()).results,consent:installed?await db.prepare('SELECT opted_in FROM person_directory_preferences WHERE person_id=?').bind(id).first():null});
 const before=await read();
 if(request.method==='POST'&&url.searchParams.get('action')==='contact'){
 const b=await request.json();if(b.expected!==JSON.stringify(before))return respond({error:'Record changed; reload'},409);
 const old=before.contacts.find(x=>x.contact_id===b.contactId),type=old?.method_type||b.type,value=String(b.value||'').trim();
 if(!['add','edit','remove'].includes(b.operation)||b.operation!=='add'&&!old)return respond({error:'Invalid contact operation'},400);
 if(old?.method_type==='email'&&old.value.toLowerCase()===session.email)return respond({error:'The email used to authenticate must be changed through the office during interim authentication'},403);
 if(b.operation!=='remove'&&(!['email','phone','telephone'].includes(type)||value.length>254||!(type==='email'?/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value):/^\+?[0-9().\s-]{7,40}$/.test(value))))return respond({error:'Invalid contact'},400);
 const normalized=type==='email'?value.toLowerCase():value.replace(/[^0-9+]/g,'');
 if(b.operation!=='remove'&&type==='email'&&await db.prepare("SELECT contact_id FROM contact_methods WHERE method_type='email' AND lower(normalized_value)=? AND contact_id<>?").bind(normalized,old?.contact_id||'').first())return respond({error:'Email already registered'},409);
 if(b.operation!=='remove'&&type!=='email'&&before.contacts.some(c=>c.contact_id!==old?.contact_id&&['phone','telephone'].includes(c.method_type)&&c.value.replace(/[^0-9+]/g,'')===normalized))return respond({error:'Telephone already registered for this person'},409);
 const contactId=old?.contact_id||'C-'+crypto.randomUUID();
 const stmt=b.operation==='remove'?db.prepare('DELETE FROM contact_methods WHERE person_id=? AND contact_id=?').bind(id,contactId):old?db.prepare('UPDATE contact_methods SET value=?,normalized_value=?,review_status=? WHERE person_id=? AND contact_id=?').bind(value,normalized,'confirmed_by_user',id,contactId):db.prepare('INSERT INTO contact_methods(contact_id,person_id,method_type,value,normalized_value,review_status) VALUES(?,?,?,?,?,?)').bind(contactId,id,type,value,normalized,'confirmed_by_user');
 await db.batch([stmt,db.prepare('INSERT INTO comm_audit(person_id,action,before_json,after_json,actor) VALUES(?,?,?,?,?)').bind(id,'self-contact-'+b.operation,JSON.stringify(old||null),JSON.stringify(b.operation==='remove'?null:{contactId,type,value}),id)]);
 const saved=await read();return respond({...saved,expected:JSON.stringify(saved),directoryInstalled:!!installed});
 }
 if(request.method==='GET')return respond({...before,expected:JSON.stringify(before),directoryInstalled:!!installed});
 if(request.method!=='POST')return respond({error:'Method not allowed'},405);
 const b=await request.json();if(b.expected!==JSON.stringify(before))return respond({error:'Record changed; reload'},409);
 const v=b.values;if(!v||Object.keys(v).some(k=>!fields.includes(k)))return respond({error:'Invalid fields'},400);
 for(const k of fields){if(k.startsWith('birth_')){const max=k==='birth_month'?12:k==='birth_day'?31:new Date().getFullYear();if(v[k]!==null&&(!Number.isInteger(v[k])||v[k]<1||v[k]>max))return respond({error:'Invalid birthday'},400)}else if(typeof v[k]!=='string'||v[k].length>(k==='public_biography'?50000:200))return respond({error:'Invalid personal information'},400)}
 if((v.birth_month===null)!==(v.birth_day===null)||v.birth_year!==null&&v.birth_month===null)return respond({error:'Enter both birthday month and day'},400);
 if(v.birth_month!==null){const year=v.birth_year??2000,days=new Date(Date.UTC(year,v.birth_month,0)).getUTCDate();if(v.birth_day>days)return respond({error:'Invalid birthday date'},400)}
 if(!v.display_name.trim()||typeof b.optedIn!=='boolean')return respond({error:'Invalid name or consent'},400);
 if(!installed&&b.optedIn)return respond({error:'Directory consent schema not installed'},409);
 const statements=[db.prepare('UPDATE persons SET '+fields.map(k=>k+'=?').join(',')+" WHERE person_id=? AND membership_status='Current'").bind(...fields.map(k=>v[k]),id)];
 if(installed)statements.push(db.prepare('INSERT INTO person_directory_preferences(person_id,opted_in,consent_at) VALUES(?,?,?) ON CONFLICT(person_id) DO UPDATE SET opted_in=excluded.opted_in,consent_at=CASE WHEN person_directory_preferences.opted_in=excluded.opted_in THEN person_directory_preferences.consent_at ELSE excluded.consent_at END').bind(id,b.optedIn?1:0,b.optedIn?new Date().toISOString():null));
 statements.push(db.prepare('INSERT INTO comm_audit(person_id,action,before_json,after_json,actor) VALUES(?,?,?,?,?)').bind(id,'self-edit',JSON.stringify(before),JSON.stringify({values:v,optedIn:b.optedIn}),id));
 await db.batch(statements);const saved=await read();return respond({...saved,expected:JSON.stringify(saved),directoryInstalled:!!installed});
}


if(url.pathname==='/groups-editor'&&['GET','POST'].includes(request.method)){
 const role=await verify(request,env);if(!['rabbi','president','secretary','board'].includes(role))return respond({error:'Forbidden'},403);
 const db=env.CTI_V2_DB;
 const historical=g=>['Founders','Presidents','Historical Leadership','Rabbinic Leadership'].includes(g.name);
 const b=request.method==='POST'?await request.json():null;
 if(role==='board'&&b&&b.operation!=='add')return respond({error:'Board may only add Persons to permitted Groups'},403);
 const id=b?.groupId||url.searchParams.get('id');
 try{
 if(!id&&!b)return respond({groups:(await db.prepare('SELECT group_id,name,group_type,membership_rule FROM person_groups ORDER BY name COLLATE NOCASE').all()).results});
 if(b?.operation==='create'){const name=String(b.name||'').trim();if(!name||name.length>100)throw Error('Invalid group name');if(await db.prepare('SELECT group_id FROM person_groups WHERE lower(name)=lower(?)').bind(name).first())throw Error('Group already exists');const groupId=crypto.randomUUID();await db.prepare("INSERT INTO person_groups(group_id,name,group_type) VALUES(?,?,'static')").bind(groupId,name).run();return respond({ok:true,groupId,verified:!!await db.prepare('SELECT group_id FROM person_groups WHERE group_id=? AND name=?').bind(groupId,name).first()})}
 const group=await db.prepare('SELECT * FROM person_groups WHERE group_id=?').bind(id).first();if(!group)throw Error('Group not found');
 const boardAdd=group.group_type==='static'&&!id.startsWith('meldatho-')&&!historical(group)&&group.name!=='Board'&&group.board_can_add!==0;
 if(role==='board'&&b&&(!boardAdd||b.position||b.startDate||b.endDate||b.displayOrder))return respond({error:'Board may only add ordinary members to permitted Groups'},403);
 const read=async()=> (await db.prepare("SELECT m.*,p.display_name,p.membership_status FROM person_group_memberships m JOIN persons p ON p.person_id=m.person_id WHERE m.group_id=? ORDER BY COALESCE(m.display_order,999999),p.display_name COLLATE NOCASE").bind(id).all()).results;
 if(!b){const members=group.group_type==='dynamic'?(await db.prepare("SELECT person_id,display_name,membership_status FROM persons WHERE membership_status='Current' ORDER BY display_name COLLATE NOCASE").all()).results:await read();return respond({group,members,allowDeceased:historical(group),boardAdd,people:(await db.prepare("SELECT person_id,display_name,membership_status FROM persons WHERE (?=1 OR membership_status<>'Meldatho') ORDER BY display_name COLLATE NOCASE").bind(historical(group)?1:0).all()).results})}
 if(group.group_type!=='static'||id.startsWith('meldatho-'))throw Error('This Group is managed automatically');
 if(b.operation==='rename'){const name=String(b.name||'').trim();if(!name||name.length>100)throw Error('Invalid name');if(['Board','Founders','Presidents','Historical Leadership','Rabbinic Leadership','Newsletter','Service Notifications','Events','Dvar Torah','Membership'].includes(group.name))throw Error('Core Group names are fixed');await db.prepare('UPDATE person_groups SET name=? WHERE group_id=?').bind(name,id).run();return respond({ok:true,verified:(await db.prepare('SELECT name FROM person_groups WHERE group_id=?').bind(id).first()).name===name})}
 if(b.operation==='remove'){await db.prepare('DELETE FROM person_group_memberships WHERE group_id=? AND membership_id=?').bind(id,b.membershipId).run();return respond({ok:true,verified:!await db.prepare('SELECT membership_id FROM person_group_memberships WHERE group_id=? AND membership_id=?').bind(id,b.membershipId).first()})}
 if(!['add','edit'].includes(b.operation))throw Error('Invalid operation');
 const existing=b.operation==='edit'?await db.prepare('SELECT * FROM person_group_memberships WHERE group_id=? AND membership_id=?').bind(id,b.membershipId).first():null;
 if(b.operation==='edit'&&!existing)throw Error('Membership not found');
 const ids=existing?[existing.person_id]:[...new Set(b.personIds||[])];if(!ids.length||ids.length>100)throw Error('Select 1–100 Persons');
 const position=String(b.position||'').trim()||null,start=b.startDate||null,end=b.endDate||null,order=b.displayOrder==null||b.displayOrder===''?null:Number(b.displayOrder);
 if(position?.length>100||[start,end].some(x=>x&&!/^\d{4}-\d{2}-\d{2}$/.test(x))||(start&&end&&start>end)||(order!==null&&!Number.isSafeInteger(order)))throw Error('Invalid position or term');
 const stmts=[],checks=[];
 for(const pid of ids){const p=await db.prepare('SELECT membership_status FROM persons WHERE person_id=?').bind(pid).first();if(!p||(!historical(group)&&p.membership_status==='Meldatho'))throw Error('Deceased Persons cannot be added to this Group');const mid=existing?.membership_id||crypto.randomUUID();if(!existing&&await db.prepare('SELECT membership_id FROM person_group_memberships WHERE group_id=? AND person_id=? AND position IS ? AND start_date IS ? AND end_date IS ?').bind(id,pid,position,start,end).first())continue;stmts.push(existing?db.prepare('UPDATE person_group_memberships SET position=?,start_date=?,end_date=?,display_order=? WHERE membership_id=? AND group_id=?').bind(position,start,end,order,mid,id):db.prepare('INSERT INTO person_group_memberships(membership_id,group_id,person_id,position,start_date,end_date,display_order) VALUES(?,?,?,?,?,?,?)').bind(mid,id,pid,position,start,end,order));checks.push(mid)}
 if(stmts.length)await db.batch(stmts);const members=await read();return respond({ok:true,verified:checks.every(mid=>members.some(m=>m.membership_id===mid&&m.position===position&&m.start_date===start&&m.end_date===end&&m.display_order===order)),members});
 }catch(e){return respond({error:e.message},409)}
}

if(url.pathname==='/person-delete'&&['GET','POST'].includes(request.method)){
 const role=await verify(request,env);if(!['rabbi','president','secretary'].includes(role))return respond({error:'Not authorized to delete Persons'},403);
 const db=env.CTI_V2_DB,b=request.method==='POST'?await request.json():null,id=b?.personId||url.searchParams.get('id');
 if(!/^P[0-9]+$/.test(id||''))return respond({error:'Invalid Person ID'},400);
 try{
 const snapshot=await personDeletionSnapshot(db,id);
 if(!b)return respond({personId:id,name:snapshot.person.display_name,dependencies:snapshot.dependencies,blocked:snapshot.blocked,expected:JSON.stringify(snapshot)});
 const actor=await personSession(b.personSession);if(!actor)return respond({error:'Identify yourself first'},401);
 if(actor.personId===id)throw Error('You cannot delete your own record');
 if(b.expected!==JSON.stringify(snapshot)||b.confirm!==id)throw Error('Record changed or confirmation missing');
 if(snapshot.blocked.length)throw Error('Resolve linked records before deleting: '+snapshot.blocked.map(x=>x.table).join(', '));
 const changeId=crypto.randomUUID();
 await db.batch([db.prepare("INSERT INTO change_history(change_id,entity_type,entity_id,operation,changed_by_person_id,changed_by_role,source,before_json,after_json,summary) VALUES(?,'Person',?,'delete',?,?,'Persons',?,'null','Person deleted')").bind(changeId,id,actor.personId,role,JSON.stringify(snapshot)),...snapshot.rows.map(r=>db.prepare('DELETE FROM "'+r.table+'" WHERE '+r.where).bind(...r.args)),db.prepare('DELETE FROM persons WHERE person_id=?').bind(id)]);
 if(await db.prepare('SELECT person_id FROM persons WHERE person_id=?').bind(id).first())throw Error('Deletion verification failed');
 return respond({ok:true,verified:true,changeId});
 }catch(e){return respond({error:e.message},409)}
}

if(url.pathname==='/changes/undo'&&request.method==='POST'){
 const role=await verify(request,env);if(!['rabbi','president','secretary'].includes(role))return respond({error:'Staff access required'},403);
 const b=await request.json();
 // Require both staff authorization and a Person-bound session.
 const actor=await personSession(b.personSession);if(!actor)return respond({error:'Identify yourself using your registered email and congregant passcode'},401);
 const db=env.CTI_V2_DB;
 const original=await db.prepare("SELECT * FROM change_history WHERE change_id=?").bind(String(b.changeId||'')).first();
 if(original&&['item','archive','item_identifications','item_files'].includes(original.entity_type)){
  if(!['rabbi','secretary'].includes(role))return respond({error:'Historical Undo requires Rabbi or Secretary'},403);
  try{return respond({ok:true,...await undoHistoryMetadata(db,{personId:actor.personId,role},original)})}catch(e){return respond({error:e.message},409)}
 }
 if(!original||original.entity_type!=='Person'||!['update','undo','delete'].includes(original.operation))return respond({error:'This change cannot be restored'},400);
 if(await db.prepare('SELECT change_id FROM change_history WHERE undo_of_change_id=?').bind(original.change_id).first())return respond({error:'This change has already been undone'},409);
 if(original.operation==='delete'){try{return respond(await restoreDeletedPerson(db,original,actor.personId,role))}catch(e){return respond({error:e.message},409)}}
 const asset=await db.prepare('SELECT * FROM change_asset_history WHERE change_id=?').bind(original.change_id).first();
 if(asset){try{const latest=await db.prepare("SELECT h.change_id FROM change_history h JOIN change_asset_history a ON a.change_id=h.change_id WHERE h.entity_id=? AND a.asset_slot='portrait' ORDER BY h.changed_at DESC,h.change_id DESC LIMIT 1").bind(original.entity_id).first();if(latest?.change_id!==original.change_id)return respond({error:'A newer portrait change exists'},409);const prior=asset.previous_version_path?await db.prepare('SELECT jpeg_bytes FROM portrait_versions WHERE filename=?').bind(asset.previous_version_path).first():null;if(asset.previous_version_path&&!prior)throw Error('Archived portrait missing');return respond({ok:true,...await replaceMemorialPortrait(env,original.entity_id,actor.personId,role,prior?new Uint8Array(prior.jpeg_bytes):null,original.change_id)})}catch(e){return respond({error:e.message},409)}}
 try{return respond({ok:true,...await recordMemorialChange(db,{personId:original.entity_id,actorId:actor.personId,role,source:'Changes',before:JSON.parse(original.after_json),after:JSON.parse(original.before_json),undoOf:original.change_id})})}catch(e){return respond({error:e.message},409)}
}
const serviceMonths=new Set(['Tishrei','Cheshvan','Kislev','Tevet','Shevat','Adar','Nisan','Iyar','Sivan','Tammuz','Av','Elul']);
const validMonths=value=>Array.isArray(value)&&value.length<=12&&value.every(m=>typeof m==='string'&&serviceMonths.has(m))&&new Set(value).size===value.length;
const saveMeldathoMonthGroups=async(personId,months,transaction=null)=>{
 const db=env.CTI_V2_DB;
 const groups=(await db.prepare("SELECT group_id FROM person_groups WHERE group_id IN ("+[...serviceMonths].map(()=>'?').join(',')+")").bind(...[...serviceMonths].map(m=>'meldatho-'+m.toLowerCase())).all()).results;
 if(groups.length!==12)throw Error('Meldatho month groups are not configured');
 const wanted=new Set(months.map(m=>'meldatho-'+m.toLowerCase()));
 const statements=[];
 for(const {group_id:g} of groups){
 if(wanted.has(g))statements.push(db.prepare("INSERT INTO person_group_memberships(membership_id,group_id,person_id) SELECT ?,?,? WHERE NOT EXISTS (SELECT 1 FROM person_group_memberships WHERE group_id=? AND person_id=? AND (end_date IS NULL OR end_date>=date('now')))").bind(crypto.randomUUID(),g,personId,g,personId));
 else statements.push(db.prepare("DELETE FROM person_group_memberships WHERE group_id=? AND person_id=?").bind(g,personId));
 }
 if(transaction)transaction.push(...statements);else await db.batch(statements);
};
const relationshipChoices=new Set(['Mother','Father','Mother-in-law','Father-in-law','Grandmother','Grandfather','Son','Daughter','Son-in-law','Daughter-in-law','Grandson','Granddaughter','Brother','Sister','Brother-in-law','Sister-in-law','Spouse','Friend','Other']);
const validMemorialRelationships=(ids,values)=>values&&typeof values==='object'&&!Array.isArray(values)&&Object.keys(values).every(id=>ids.includes(id))&&Object.keys(values).every(id=>{const v=values[id];return v&&relationshipChoices.has(v.choice)&&typeof v.other==='string'&&v.other.length<=120&&(v.choice!=='Other'||v.other.trim().length>0)});
const saveMemorialRelationships=async(record,authenticatedPerson=null,statements=null)=>{
 const db=env.CTI_V2_DB;
 const write=async rows=>{if(statements)statements.push(...rows);else await db.batch(rows)};
 const matches=authenticatedPerson?[{person_id:authenticatedPerson} ]:(await db.prepare("SELECT DISTINCT p.person_id FROM persons p JOIN contact_methods c ON c.person_id=p.person_id WHERE c.method_type='email' AND lower(c.normalized_value)=? AND p.membership_status<>'Meldatho'").bind(record.email).all()).results;
 for(const id of record.ids){const v=record.relationships?.[id];if(!v||!v.choice)continue;
 const raw=v.choice==='Other'?v.other:v.choice;
 const word=raw.toLowerCase().trim().replace(/[^a-z]/g,'').replace(/inlaw$/,'');
 const types={mother:'parent',father:'parent',mom:'parent',dad:'parent',parent:'parent',grandmother:'grandparent',grandfather:'grandparent',grandma:'grandparent',grandpa:'grandparent',grandparent:'grandparent',son:'child',daughter:'child',child:'child',grandson:'grandchild',granddaughter:'grandchild',grandchild:'grandchild',brother:'sibling',sister:'sibling',sibling:'sibling',husband:'spouse',wife:'spouse',spouse:'spouse'};
 const type=v.choice==='Friend'?'friend':v.choice==='Other'?'other':types[word];let reason=!type?'unrecognized relationship':matches.length!==1?'subscriber identity requires review':'';
 if(!reason){const person=matches[0].person_id;let a=['parent','grandparent'].includes(type)?id:person,b=a===id?person:id;const canonical={child:'parent',grandchild:'grandparent'}[type]||type;if(['sibling','spouse','friend','other'].includes(type)&&a>b)[a,b]=[b,a];
 const existing=(await db.prepare('SELECT * FROM relationships WHERE (person_id_1=? AND person_id_2=?) OR (person_id_1=? AND person_id_2=?)').bind(a,b,b,a).all()).results;
 const submittedLabel=raw.trim();const inLaw=/in[\s-]*law$/i.test(submittedLabel);const reverseLabel=({parent:'Child',child:'Parent',grandparent:'Grandchild',grandchild:'Grandparent',sibling:'Sibling',spouse:'Spouse',friend:'Friend',other:'Other'})[type]+(inLaw?'-in-law':'');const label=a===person?submittedLabel:reverseLabel,reciprocal=a===person?reverseLabel:submittedLabel;
 const matching=existing.find(x=>x.person_id_1===a&&x.person_id_2===b&&x.relationship_type===canonical&&['confirmed','confirmed_by_user','proposed'].includes(x.status));
 if(matching){
 const compatibleLabel=(old,next)=>{if(!old)return true;const x=old.toLowerCase(),y=next.toLowerCase();if(x===y)return true;const generic={mother:'parent',father:'parent',son:'child',daughter:'child',grandmother:'grandparent',grandfather:'grandparent',grandson:'grandchild',granddaughter:'grandchild',brother:'sibling',sister:'sibling'};const base=v=>v.replace(/-in-law$/,'');return x.endsWith('-in-law')===y.endsWith('-in-law')&&(base(x)===generic[base(y)]||base(y)===generic[base(x)]);};
 const compatible=compatibleLabel(matching.relationship_label,label)&&compatibleLabel(matching.reciprocal_label,reciprocal);
 if(compatible){
 if(authenticatedPerson){
 const updated={...matching,relationship_label:a===person?label:(matching.relationship_label||label),reciprocal_label:b===person?reciprocal:(matching.reciprocal_label||reciprocal),status:matching.status==='proposed'?'confirmed_by_user':matching.status};
 if(updated.status==='confirmed_by_user'&&await circularAncestry(db,updated)){reason='relationship would create circular ancestry'}else{
 if(JSON.stringify(updated)!==JSON.stringify(matching))await write([db.prepare('UPDATE relationships SET relationship_label=?,reciprocal_label=?,status=? WHERE relationship_id=? AND status=?').bind(updated.relationship_label,updated.reciprocal_label,updated.status,matching.relationship_id,matching.status),db.prepare('INSERT INTO comm_audit(person_id,action,before_json,after_json,actor) VALUES(?,?,?,?,?)').bind(person,'relationship-label-confirmation',JSON.stringify(matching),JSON.stringify(updated),'authenticated-congregant')]);continue;
 }
 }else if(matching.relationship_label&&matching.reciprocal_label)continue;
 }
 }
 if(existing.length)reason=reason||'existing relationship requires review';
 else if(a===b||await circularAncestry(db,{person_id_1:a,person_id_2:b,relationship_type:canonical}))reason='relationship would create circular ancestry';else{const rid='R-'+crypto.randomUUID();await write([relationshipInsert(db,{relationship_id:rid,person_id_1:a,person_id_2:b,relationship_type:canonical,status:authenticatedPerson?'confirmed_by_user':'proposed',relationship_label:label,reciprocal_label:reciprocal}),db.prepare('INSERT INTO comm_audit(person_id,action,before_json,after_json,actor) VALUES(?,?,?,?,?)').bind(person,'memorial-relationship-submission','null',JSON.stringify({relationship_id:rid,person_id_1:a,person_id_2:b,relationship_type:canonical,relationship_label:label,reciprocal_label:reciprocal,original:raw}),'verified-subscriber')]);continue}}
 if(statements&&authenticatedPerson){statements.push(db.prepare("INSERT INTO meldatho_relationship_reviews(subscriber_person_id,memorial_person_id,submitted_label,reason) VALUES(?,?,?,?) ON CONFLICT(subscriber_person_id,memorial_person_id) DO UPDATE SET submitted_label=excluded.submitted_label,reason=excluded.reason,status='pending',updated_at=CURRENT_TIMESTAMP").bind(authenticatedPerson,id,raw,reason));continue;}
 const reviewKey='relationship-review:'+await subKey(record.email)+':'+id;await env.CTI_PRIVATE_SETTINGS.put(reviewKey,JSON.stringify({email:record.email,name:record.name,memorialId:id,original:raw,reason,submittedAt:new Date().toISOString()}));
 }
};
const readMeldathoMonthGroups=async(personId)=>{
 const rows=(await env.CTI_V2_DB.prepare("SELECT DISTINCT group_id FROM person_group_memberships WHERE person_id=? AND (start_date IS NULL OR start_date<=date('now')) AND (end_date IS NULL OR end_date>=date('now'))").bind(personId).all()).results;
 const ids=new Set(rows.map(r=>r.group_id));
 return [...serviceMonths].filter(m=>ids.has('meldatho-'+m.toLowerCase()));
};
if(url.pathname==='/meldathos/update-request'&&request.method==='POST'){
 const b=await request.json(),session=await personSession(b.personSession);
 if(!session)return respond({error:'Authentication required'},401);
 const db=env.CTI_V2_DB;
 const eligible=(await db.prepare("SELECT DISTINCT p.person_id AS id,p.display_name AS name,p.hebrew_given_name AS hebrewName,p.hebrew_death_day AS day,p.hebrew_death_month AS month,p.hebrew_death_year AS year,p.death_date AS dateOfDeath,p.public_biography AS biography FROM persons p JOIN relationships r ON ((r.person_id_1=p.person_id AND r.person_id_2=?) OR (r.person_id_2=p.person_id AND r.person_id_1=?)) WHERE p.membership_status='Meldatho' AND p.memorial_active=1 AND r.status IN ('confirmed','confirmed_by_user') ORDER BY p.display_name").bind(session.personId,session.personId).all()).results;
 if(b.action==='list')return respond({name:session.name,people:eligible});
 const before=eligible.find(p=>p.id===b.id);
 if(!before)return respond({error:'A confirmed relationship is required'},403);
 const v=b.values;
 if(!v||typeof v.hebrewName!=='string'||v.hebrewName.length>200||typeof v.biography!=='string'||v.biography.length>50000||v.day!==null&&(!Number.isInteger(v.day)||v.day<1||v.day>30)||v.year!==null&&(!Number.isInteger(v.year)||v.year<1||v.year>9999)||v.month!==null&&![...serviceMonths,'Adar I','Adar II'].includes(v.month))return respond({error:'Invalid memorial information'},400);
 const CTIDates=(()=>{
const fmt=new Intl.DateTimeFormat('en-US-u-ca-hebrew',{day:'numeric',month:'long',year:'numeric',timeZone:'UTC'});
const names={Tishri:'Tishrei',Heshvan:'Cheshvan',Tamuz:'Tammuz'};
function parse(s){const d=new Date(s+'T12:00:00Z');if(!/^\d{4}-\d{2}-\d{2}$/.test(s)||!Number.isFinite(+d)||d.toISOString().slice(0,10)!==s)throw Error('Invalid English date');return d}
function heb(d){const p=Object.fromEntries(fmt.formatToParts(d).map(x=>[x.type,x.value]));return {day:Number(p.day),month:names[p.month]||p.month,year:Number(p.year)}}
function fromEnglish(s,sunset){const d=parse(s);if(sunset==='after')d.setUTCDate(d.getUTCDate()+1);return heb(d)}
function fromHebrew(day,month,year,sunset){if(!Number.isInteger(year)||year<5000||year>6999||!Number.isInteger(day)||day<1||day>30)throw Error('Invalid Hebrew date');const d=new Date(Date.UTC(year-3761,6,1,12));for(let i=0;i<550;i++,d.setUTCDate(d.getUTCDate()+1)){const h=heb(d);if(h.year===year&&h.month===month&&h.day===day){if(sunset==='after')d.setUTCDate(d.getUTCDate()-1);return d.toISOString().slice(0,10)}}throw Error('That Hebrew date does not exist. Check the month and leap year.')}
return {fromEnglish,fromHebrew,parse};
})();
 if(!['unknown','before','after'].includes(v.sunset))return respond({error:'Invalid sunset selection'},400);
 try{if(v.dateOfDeath!==null){const h=CTIDates.fromEnglish(v.dateOfDeath,v.sunset);if(h.day!==v.day||h.month!==v.month||h.year!==v.year)throw Error('English and Hebrew dates disagree');}else if(v.day&&v.month&&v.year){CTIDates.fromHebrew(v.day,v.month,v.year,v.sunset);throw Error('Complete English date required');}}catch(e){return respond({error:e.message},400);}
 const photo=b.photo||null;
 if(photo&&(typeof photo!=='string'||photo.length>9000000||!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(photo)))return respond({error:'Invalid photo or photo too large'},400);
 // Photo replacement is deliberately blocked until reversible asset storage is available.
 if(photo&&(!photo.startsWith('data:image/jpeg;base64,')||photo.length>1200000))return respond({error:'Select a normalized JPEG portrait smaller than 900 KB'},400);
 const prior={hebrew_given_name:before.hebrewName,hebrew_death_day:before.day,hebrew_death_month:before.month,hebrew_death_year:before.year,death_date:before.dateOfDeath,public_biography:before.biography};
 const desired={hebrew_given_name:v.hebrewName,hebrew_death_day:v.day,hebrew_death_month:v.month,hebrew_death_year:v.year,death_date:v.dateOfDeath,public_biography:v.biography};
 const dates=['hebrew_death_day','hebrew_death_month','hebrew_death_year','death_date'];
 const keys=Object.keys(desired).filter(k=>desired[k]!==prior[k]&&!(desired[k]===''&&prior[k]===null));
 if(keys.some(k=>dates.includes(k)))for(const k of dates)if(!keys.includes(k))keys.push(k);
 if(!keys.length&&!photo)return respond({ok:true,verified:true,unchanged:true});
 try{
 const result=keys.length?await recordMemorialChange(db,{personId:before.id,actorId:session.personId,role:'congregant',source:'Meldatho Update',before:Object.fromEntries(keys.map(k=>[k,prior[k]])),after:Object.fromEntries(keys.map(k=>[k,desired[k]]))}):null;
 const portrait=photo?await replaceMemorialPortrait(env,before.id,session.personId,'congregant',un64(photo.split(',')[1])):null;
 return respond({ok:true,verified:true,changeId:result?.changeId||portrait?.changeId});
 }catch(e){return respond({error:e.message,verified:false},409);}

}
const readRelationalPreferences=async(personId)=>{
 const db=env.CTI_V2_DB;
 const rows=(await db.prepare('SELECT memorial_person_id AS id,relationship_choice AS choice,relationship_other AS other FROM meldatho_subscriptions WHERE subscriber_person_id=?').bind(personId).all()).results;
 const months=(await db.prepare('SELECT month FROM meldatho_explicit_months WHERE person_id=?').bind(personId).all()).results.map(r=>r.month);
 return {memorialIds:rows.map(r=>r.id),relationships:Object.fromEntries(rows.map(r=>[r.id,{choice:r.choice,other:r.other}])),serviceMonths:months};
};
if(url.pathname==='/meldathos/preferences'&&request.method==='POST'){
 const b=await request.json(),session=await personSession(b.personSession);
 if(!session)return respond({error:'Authentication required'},401);
 return respond({name:session.name,...await readRelationalPreferences(session.personId)});
}
if(url.pathname==='/meldathos/subscribe'&&request.method==='POST'){
 const b=await request.json(),email=String(b.email||'').trim().toLowerCase(),name=String(b.name||'').trim();
 if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254||!name||name.length>120||b.consent!==true||!Array.isArray(b.memorialIds)||b.memorialIds.length>500||!validMonths(b.serviceMonths||[]))return respond({error:'Please provide your name, valid email, and selected memorials'},400);
 const ids=[...new Set(b.memorialIds)];
 if(ids.length!==b.memorialIds.length||ids.some(id=>typeof id!=='string'||id.length>150))return respond({error:'Invalid memorial selection'},400);
 const {results:people}=await env.CTI_V2_DB.prepare("SELECT person_id AS id,hebrew_death_month AS month FROM persons WHERE membership_status='Meldatho' AND memorial_active=1").all();
 const valid=new Set(people.map(p=>p.id));
 if(ids.some(id=>!valid.has(id)))return respond({error:'A selected memorial is unavailable'},400);
 if(!validMemorialRelationships(ids,b.relationships))return respond({error:'Specify a relationship for each selected memorial'},400);
 const session=await personSession(b.personSession);
 if(b.personSession&&(!session||session.email!==email))return respond({error:'Your person session expired or does not match your email'},401);
 if(session){
 const db=env.CTI_V2_DB,statements=[];
 statements.push(db.prepare('DELETE FROM meldatho_subscriptions WHERE subscriber_person_id=?').bind(session.personId),db.prepare('DELETE FROM meldatho_explicit_months WHERE person_id=?').bind(session.personId));
 for(const id of ids)statements.push(db.prepare('INSERT INTO meldatho_subscriptions(subscriber_person_id,memorial_person_id,relationship_choice,relationship_other) VALUES(?,?,?,?)').bind(session.personId,id,b.relationships[id]?.choice||'',b.relationships[id]?.other||''));
 for(const month of b.serviceMonths||[])statements.push(db.prepare('INSERT INTO meldatho_explicit_months(person_id,month) VALUES(?,?)').bind(session.personId,month));
 await saveMemorialRelationships({email,name:session.name,ids,relationships:b.relationships},session.personId,statements);
 const automaticMonths=people.filter(p=>ids.includes(p.id)).map(p=>/^Adar/.test(p.month||'')?'Adar':p.month).filter(m=>serviceMonths.has(m));
 const expectedMonths=[...new Set([...(b.serviceMonths||[]),...automaticMonths])];
 await saveMeldathoMonthGroups(session.personId,expectedMonths,statements);
 statements.push(db.prepare('INSERT INTO meldatho_preference_state(person_id) VALUES(?) ON CONFLICT(person_id) DO UPDATE SET verified_at=CURRENT_TIMESTAMP').bind(session.personId));
 await db.batch(statements);
 const savedIds=(await db.prepare('SELECT memorial_person_id AS id FROM meldatho_subscriptions WHERE subscriber_person_id=?').bind(session.personId).all()).results.map(r=>r.id);
 const savedMonths=await readMeldathoMonthGroups(session.personId);
 const savedPreferences=await readRelationalPreferences(session.personId);
 const same=(a,b)=>JSON.stringify([...a].sort())===JSON.stringify([...b].sort());
 if(!same(savedIds,ids)||!same(savedMonths,expectedMonths)||!same(savedPreferences.serviceMonths,b.serviceMonths||[])||ids.some(id=>savedPreferences.relationships[id]?.choice!==(b.relationships[id]?.choice||'')||savedPreferences.relationships[id]?.other!==(b.relationships[id]?.other||'')))return respond({error:'Saved selections could not be verified'},409);
 const confirmed=(await db.prepare("SELECT person_id_1,person_id_2,relationship_label,reciprocal_label FROM relationships WHERE (person_id_1=? OR person_id_2=?) AND status IN ('confirmed','confirmed_by_user')").bind(session.personId,session.personId).all()).results;
 const pendingRelationships=ids.filter(id=>{const v=b.relationships[id];if(!v)return false;const label=(v.choice==='Other'?v.other:v.choice).trim().toLowerCase();return !confirmed.some(r=>r.person_id_1===session.personId&&r.person_id_2===id&&String(r.relationship_label||'').toLowerCase()===label||r.person_id_2===session.personId&&r.person_id_1===id&&String(r.reciprocal_label||'').toLowerCase()===label)});
 return respond({ok:true,authenticated:true,verified:pendingRelationships.length===0,subscriptionCount:savedIds.length,monthCount:savedMonths.length,pendingRelationships:pendingRelationships.length,emailDeliveryDisabled:env.EMAIL_ENABLED!=='true'});
 }
 return respond({error:'Authenticate with your registered email and congregant passcode first'},401);
}
if(['/meldathos/confirm','/meldathos/manage'].includes(url.pathname))return respond({error:'Please authenticate on the Meldatho Notifications page with your registered email and congregant passcode'},410);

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
 const entries=await relationalMeldathoSubscribers(env);
 const month=url.searchParams.get('month'),memorial=url.searchParams.get('memorial');
 if(month&&!serviceMonths.has(month))return respond({error:'Invalid Hebrew month'},400);
 const filtered=entries.filter(r=>(!month||r.serviceMonths.includes(month))&&(!memorial||r.memorialIds.includes(memorial)));
 return respond({count:filtered.length,subscribers:filtered});
}

if(url.pathname==='/meldathos/reminder-dashboard'&&request.method==='GET'){
 if(!permitted(role,routeArea(url.pathname)||'history'))return respond({error:'Access not permitted for this role'},403);
 if(!subs)return respond({error:'Subscription storage unavailable'},503);
 const approved=await relationalMemorials(env);
 const counts=new Map(),subscribers=[],history=[];
 for(const s of await relationalMeldathoSubscribers(env)){
 subscribers.push({...s,memorialCount:s.memorialIds.length});
 for(const id of s.memorialIds)counts.set(id,(counts.get(id)||0)+1);
 }
 let cursor;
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
if(url.pathname==='/github-check'&&request.method==='GET'){if(!permitted(role,routeArea(url.pathname)||'history'))return respond({error:'Access not permitted for this role'},403);const f=await gh(env,'content/services.json');return respond({ok:true,repository:env.GITHUB_REPOSITORY,sha:f.sha,access:'read'});}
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
const validEventDate=d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number(d.slice(0,4))>=2000&&Number.isFinite(Date.parse(d+'T12:00:00Z'))&&new Date(d+'T12:00:00Z').toISOString().slice(0,10)===d;
const validEventTime=t=>!t||/^(?:0?[1-9]|1[0-2])(?::[0-5]\d)?\s*(?:AM|PM)$/i.test(t);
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
if(url.pathname==='/congregational-email/error-report-contact'&&request.method==='POST'){
 if(role!=='rabbi')return respond({error:'Rabbi access required'},403);
 if(!env.CTI_MAILING_LISTS)return respond({error:'Configuration storage unavailable'},503);
 const b=await request.json(),email=String(b.email||'').trim().toLowerCase();
 if(email.length>254||!/^([^\s@]+)@([^\s@]+)\.([^\s@]+)$/.test(email))return respond({error:'Invalid error report email address'},400);
 await env.CTI_MAILING_LISTS.put('email-config:error-report-recipient',email);
 const saved=await env.CTI_MAILING_LISTS.get('email-config:error-report-recipient');
 if(saved!==email)return respond({error:'Error report recipient could not be verified'},409);
 return respond({ok:true,email:saved});
}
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

 const rows=(await db.prepare("SELECT p.person_id,p.display_name,c.value AS email FROM persons p JOIN contact_methods c ON c.person_id=p.person_id WHERE p.membership_status<>'Meldatho' AND lower(c.method_type)='email' ORDER BY p.display_name").all()).results;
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
  const p=await db.prepare("SELECT p.person_id,p.display_name FROM persons p JOIN contact_methods c ON c.person_id=p.person_id WHERE p.person_id=? AND p.membership_status<>'Meldatho' AND lower(c.method_type)='email' AND lower(trim(c.value))=?").bind(b.personId,email).first();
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
 const role=await verify(request,env);if(!role)return respond({error:'Unauthorized'},401);if(!['rabbi','president','secretary'].includes(role))return respond({error:'Forbidden'},403);
 const db=env.CTI_V2_DB;if(!db)return respond({error:'Database unavailable'},503);

  const q=new URL(request.url).searchParams;
  if(action==='people'){
   const term=(q.get('q')||'').trim();if(term.length>120)return respond({error:'Search too long'},400);
   const offset=Number(q.get('offset')||0);if(!Number.isSafeInteger(offset)||offset<0||offset>100000)return respond({error:'Invalid offset'},400);
   const membership=q.get('membership')||'';
   const statuses=(await db.prepare("SELECT DISTINCT membership_status AS status FROM persons WHERE membership_status IS NOT NULL AND trim(membership_status)<>'' ORDER BY membership_status COLLATE NOCASE").all()).results.map(x=>x.status);
   if(membership&&!statuses.includes(membership))return respond({error:'Invalid membership filter'},400);
   const where=" FROM persons p WHERE (?='' OR p.membership_status=?) AND (instr(lower(p.display_name),lower(?))>0 OR instr(lower(COALESCE(p.family_name,'')),lower(?))>0 OR instr(lower(p.person_id),lower(?))>0 OR EXISTS (SELECT 1 FROM contact_methods c WHERE c.person_id=p.person_id AND instr(lower(c.value),lower(?))>0))";
   const args=[membership,membership,term,term,term,term];
   const result=await db.prepare("SELECT p.person_id,p.display_name,p.membership_status,p.identity_status,p.life_status"+where+" ORDER BY p.family_name COLLATE NOCASE,p.given_name COLLATE NOCASE,p.display_name COLLATE NOCASE,p.person_id LIMIT 51 OFFSET ?").bind(...args,offset).all();
   const total=await db.prepare("SELECT COUNT(*) AS n"+where).bind(...args).first();
   return respond({ok:true,people:result.results.slice(0,50),next:result.results.length>50?offset+50:null,total:total.n,statuses});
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
    const other=b.otherId,type=b.type;if(typeof other!=='string'||!/^P[0-9]+$/.test(other)||other===id||!['parent','child','spouse','former_spouse','sibling','guardian','dependent','grandparent','grandchild','friend','other'].includes(type))return respond({error:'Invalid relationship'},400);
    if(!await db.prepare('SELECT person_id FROM persons WHERE person_id=?').bind(other).first())return respond({error:'Related person not found'},404);
    const inverse={child:'parent',dependent:'guardian',grandchild:'grandparent'},canonical=inverse[type]||type;let a=inverse[type]?other:id,c=inverse[type]?id:other;
    const symmetric=['spouse','former_spouse','sibling','friend','other'].includes(canonical);if(symmetric&&a>c)[a,c]=[c,a];
    if(before.some(r=>r.relationship_type===canonical&&((r.person_id_1===a&&r.person_id_2===c)||(symmetric&&r.person_id_1===c&&r.person_id_2===a))))return respond({error:'Relationship already exists; review existing record'},409);
    const validLabel=v=>v==null||(typeof v==='string'&&v.trim().length>0&&v.length<=120);if(!validLabel(b.relationshipLabel)||!validLabel(b.reciprocalLabel))return respond({error:'Invalid relationship label'},400);const forward=b.relationshipLabel?.trim()||null,reverse=b.reciprocalLabel?.trim()||null;after={relationship_id:'R-'+crypto.randomUUID(),person_id_1:a,person_id_2:c,relationship_type:canonical,status:'confirmed_by_user',relationship_label:a===id?forward:reverse,reciprocal_label:a===id?reverse:forward};
    stmt=relationshipInsert(db,after);
   }else if(b.operation==='anniversary'){
    old=before.find(r=>r.relationship_id===b.relationshipId&&r.relationship_type==='spouse');if(!old)return respond({error:'Spouse relationship not found'},404);after=old;stmt=db.prepare('SELECT relationship_id FROM relationships WHERE relationship_id=?').bind(old.relationship_id);
   }else if(b.operation==='remove'){
    old=before.find(r=>r.relationship_id===b.relationshipId);if(!old)return respond({error:'Relationship not found'},404);after=null;stmt=db.prepare('DELETE FROM relationships WHERE relationship_id=?').bind(old.relationship_id);
   }else if(b.operation==='review'){
    old=before.find(r=>r.relationship_id===b.relationshipId);if(!old||!['confirmed_by_user','proposed','rejected'].includes(b.status))return respond({error:'Invalid relationship review'},400);
    after={...old,status:b.status};stmt=db.prepare('UPDATE relationships SET status=? WHERE relationship_id=? AND status=?').bind(b.status,old.relationship_id,old.status);
   }else return respond({error:'Unsupported relationship operation'},400);
   if(after?.status==='confirmed_by_user'&&['parent','grandparent'].includes(after.relationship_type)){
    if(await circularAncestry(db,after))return respond({error:'Relationship would create circular ancestry'},409);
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

  const b=await request.json(),id=b.personId;if(typeof id!=='string'||!/^P[0-9]+$/.test(id)||typeof b.membership!=='string'||!b.membership.trim())return respond({error:'Invalid membership'},400);
  const old=await db.prepare('SELECT membership_status FROM persons WHERE person_id=?').bind(id).first();if(!old)return respond({error:'Person not found'},404);
  if(!await db.prepare('SELECT 1 FROM persons WHERE membership_status=? LIMIT 1').bind(b.membership).first())return respond({error:'Unknown membership status'},400);if((b.membership==='Meldatho')!==(old.membership_status==='Meldatho'))return respond({error:'Use the dedicated deceased action'},409);
  if(old.membership_status!==b.expected)return respond({error:'Record changed; reload'},409);
  await db.batch([db.prepare('UPDATE persons SET membership_status=? WHERE person_id=?').bind(b.membership,id),db.prepare('INSERT INTO comm_audit(person_id,action,before_json,after_json,actor) VALUES(?,?,?,?,?)').bind(id,'membership-edit',JSON.stringify(old),JSON.stringify({membership_status:b.membership}),role)]);
  const saved=await db.prepare('SELECT membership_status FROM persons WHERE person_id=?').bind(id).first();if(saved?.membership_status!==b.membership)return respond({error:'Membership could not be verified'},409);return respond({ok:true,verified:true});
 }
 if(action==='person-death'&&request.method==='POST'){

  const b=await request.json(),id=b.personId;if(typeof id!=='string'||!/^P[0-9]+$/.test(id)||!['mark','correct','date','living','unknown'].includes(b.operation)||b.confirm!==true)return respond({error:'Explicit confirmation required'},400);
  const old=await db.prepare('SELECT life_status,death_date FROM persons WHERE person_id=?').bind(id).first();if(!old)return respond({error:'Person not found'},404);
  if(JSON.stringify(old)!==b.expected)return respond({error:'Record changed; reload'},409);
  if(!['living','unknown'].includes(b.operation)&&(b.operation==='mark')===(old.life_status==='deceased'))return respond({error:'Invalid status transition'},409);
  const life=['living','unknown'].includes(b.operation)?b.operation:b.operation==='correct'?(b.lifeStatus==='living'?'living':'unknown'):'deceased',death=life!=='deceased'?null:b.deathDate||null;
  if(death!==null&&(typeof death!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(death)||!Number.isFinite(Date.parse(death))||new Date(death).toISOString().slice(0,10)!==death||death>new Date().toISOString().slice(0,10)))return respond({error:'Invalid death date'},400);
  const after={life_status:life,death_date:death};const statements=[db.prepare(`UPDATE persons SET life_status=?,death_date=?,membership_status=CASE WHEN ?='deceased' THEN 'Meldatho' WHEN membership_status='Meldatho' THEN 'Associate' ELSE membership_status END,memorial_active=CASE WHEN ?='deceased' THEN memorial_active ELSE 0 END WHERE person_id=?`).bind(life,death,life,life,id),db.prepare('INSERT INTO comm_audit(person_id,action,before_json,after_json,actor) VALUES(?,?,?,?,?)').bind(id,'death-'+b.operation,JSON.stringify(old),JSON.stringify(after),role)];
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
  const values=action==='person-create'?{person_id:'P'+String(10000+crypto.getRandomValues(new Uint32Array(1))[0]%90000),display_name:typeof b.name==='string'?b.name.trim():'',identity_status:'confirmed_by_user',membership_status:'Associate',life_status:'living'}:{contact_id:'C-'+crypto.randomUUID(),person_id:b.personId,method_type:'email',value:typeof b.email==='string'?b.email.trim():'',normalized_value:typeof b.email==='string'?b.email.trim().toLowerCase():'',review_status:'confirmed_by_user'};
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
  const data=await read();const person=await db.prepare('SELECT membership_status FROM persons WHERE person_id=?').bind(id).first();return respond({ok:true,installed:true,...data,directoryEligible:person.membership_status!=='Meldatho',expected:JSON.stringify(data)});
 }
 return respond({error:'Unsupported Persons operation'},405);
}

async function v2GroupRecipients(db,env,category){
  const group=await db.prepare('SELECT group_id,name FROM person_groups WHERE group_id=?').bind(category).first();
if(!group)throw Error('Unknown recipient group');
const preferenceKeys={Newsletter:'newsletter','Dvar Torah':'torah','Service Notifications':'service',Events:'event',Membership:'membership','Torah Study':'study',Board:'board','Ladies’ Auxiliary':'auxiliary','Rabbinical Colleagues':'rabbinical'};
const preferenceKey=preferenceKeys[group.name]||group.group_id;
const rows=(await db.prepare("SELECT p.person_id,p.display_name,p.membership_status,f.preference,c.value AS email,EXISTS(SELECT 1 FROM person_group_memberships m JOIN person_groups g ON g.group_id=m.group_id WHERE m.person_id=p.person_id AND g.group_id=? AND (m.start_date IS NULL OR m.start_date<=date('now')) AND (m.end_date IS NULL OR m.end_date>=date('now'))) AS in_group,EXISTS(SELECT 1 FROM person_associates a WHERE a.person_id=p.person_id AND a.active=1) AS associate FROM persons p LEFT JOIN comm_preferences f ON f.person_id=p.person_id AND f.category=? LEFT JOIN contact_methods c ON c.person_id=p.person_id AND lower(c.method_type)='email' ORDER BY p.person_id").bind(group.group_id,preferenceKey).all()).results;
const valid=e=>/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e),norm=e=>String(e||'').trim().toLowerCase();
const legacy=new Set(),addresses=new Map(),missing=new Map();
  for(const r of rows){const email=norm(r.email);let reason,eligible=false;
   if(r.membership_status==='Meldatho')reason='Deceased';
   else if(r.preference==='unsubscribed')reason='Unsubscribed';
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

