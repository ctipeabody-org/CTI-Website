import assert from 'node:assert/strict';
import fs from 'node:fs';
const source=fs.readFileSync('cloudflare/cti-admin-api.js','utf8');
const worker=(await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'))).default;
const config=JSON.parse(fs.readFileSync('cloudflare/wrangler.jsonc','utf8'));
const env={...config.vars};
let reads=0;
env.CTI_TORAH_QUEUE={async list(){reads++;return {keys:[],list_complete:true}}};
globalThis.fetch=async()=>{throw Error('Unexpected external network access')};
const tasks=[];
const ctx={waitUntil(p){tasks.push(p)}};
await worker.scheduled({},env,ctx);
await Promise.all(tasks);
assert.equal(reads,1,'Reader queue should be checked independently of email');
assert.equal(tasks.length,1,'Email reminders must remain disabled');
assert.ok(config.triggers.crons.includes('*/5 * * * *'));
const response=await worker.fetch(new Request('https://test.invalid/health'),env);
assert.equal(response.status,200);
assert.equal((await response.json()).ok,true);
const denied=await worker.fetch(new Request('https://test.invalid/session'),env);
assert.equal(denied.status,401);
const cors=await worker.fetch(new Request('https://test.invalid/subscriptions/request',{method:'OPTIONS',headers:{Origin:new URL(env.SITE_ORIGIN).origin}}),env);
assert.equal(cors.status,204);
assert.equal(cors.headers.get('access-control-allow-origin'),new URL(env.SITE_ORIGIN).origin);
console.log('PASS isolated scheduler, email isolation, health, anonymous session denial and CORS');

const id='torah-1-11-2026', readerPath='content/dvar-torah/fixture.md', indexPath='content/dvar-torah/index.json';
const key='reader:'+id;
const queue=new Map();
const files=new Map([[indexPath,{sha:'index-sha',text:JSON.stringify({items:[{book:1,portion:11,year:2026,name:'Vayigash',status:'pending',podcast:'https://example.invalid/episode'}]})}]]);
const writes=[];
env.GITHUB_TOKEN='fixture-only';
env.CTI_TORAH_QUEUE={async list(){return {keys:[...queue.keys()].map(name=>({name})),list_complete:true}},async get(k){return queue.has(k)?JSON.parse(queue.get(k)):null},async put(k,v){queue.set(k,v)}};
globalThis.fetch=async(url,opts={})=>{
 const prefix='https://api.github.com/repos/'+env.GITHUB_REPOSITORY+'/contents/';
 assert.ok(String(url).startsWith(prefix),'Unexpected external request');
 const p=decodeURIComponent(String(url).slice(prefix.length)),old=files.get(p);
 if(opts.method==='PUT'){const body=JSON.parse(opts.body);assert.equal(body.sha,old?.sha);files.set(p,{sha:'new-'+writes.length,text:Buffer.from(body.content,'base64').toString()});writes.push(p);return Response.json({ok:true,content:{sha:files.get(p).sha},commit:{sha:'fixture-commit'}})}
 return old?Response.json({sha:old.sha,content:Buffer.from(old.text).toString('base64')}):Response.json({message:'Not found'},{status:404});
};
const item={recordId:id,sourcePath:readerPath,sourceSha:'unpublished',content:'# Fixture Reader',revision:'r1',status:'pending',releaseAt:new Date(Date.now()+3600000).toISOString()};
async function tick(){tasks.length=0;await worker.scheduled({},env,ctx);await Promise.all(tasks)}
queue.set(key,JSON.stringify(item));await tick();assert.equal(writes.length,0,'Future Reader must not publish');
queue.set(key,JSON.stringify({...item,releaseAt:new Date(Date.now()-60000).toISOString()}));await tick();
assert.deepEqual(writes,[readerPath,indexPath]);assert.equal(files.get(readerPath).text,item.content);
assert.equal(JSON.parse(queue.get(key)).status,'published');
assert.equal(JSON.parse(files.get(indexPath).text).items[0].podcast,'https://example.invalid/episode');
await tick();assert.equal(writes.length,2,'Published Reader must not publish again');
console.log('PASS future release protection, due Reader publication, podcast preservation and repeat execution');

Object.assign(env,{ADMIN_PASSWORD:'fixture-rabbi',SECRETARY_PASSWORD:'fixture-secretary',BOARD_PASSWORD:'fixture-board',MELDADOS_PASSWORD:'fixture-memorial',CONGREGATION_PASSWORD:'fixture-congregation',SESSION_SECRET:'fixture-session-secret'});
const privateSettings=new Map();
env.CTI_PRIVATE_SETTINGS={async get(k){return privateSettings.has(k)?JSON.parse(privateSettings.get(k)):null},async put(k,v){privateSettings.set(k,v)}};
async function request(path,body,token){return worker.fetch(new Request('https://test.invalid'+path,{method:body===undefined?'GET':'POST',headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})}),env)}
const sessions={};
for(const [password,role] of [['fixture-rabbi','rabbi'],['fixture-secretary','secretary'],['fixture-board','board'],['fixture-memorial','congregant']]){
 const res=await request('/login',{password});assert.equal(res.status,200);const data=await res.json();assert.equal(data.role,role);assert.ok(data.token);sessions[role]=data.token;
}
for(const password of ['fixture-congregation','wrong'])assert.equal((await request('/login',{password})).status,401);

const emailSource={fileId:'fixtureEmailPath123',filename:'2026 — Vayigash — EmailPath — Fixture — APPROVED',artifactType:'EmailPath',hebrewYear:5787,occasion:'Vayigash',sourceRevision:'1'};
const emailImport={recordId:id,source:emailSource,content:'שלום **approved email**'};
let imported=await request('/torah/email-source',emailImport,sessions.rabbi);
assert.equal(imported.status,200);const originalEmail=(await imported.json()).item;
imported=await request('/torah/email-source',emailImport,sessions.rabbi);
assert.equal(imported.status,200);assert.equal((await imported.json()).unchanged,true);
assert.equal((await request('/torah/email-source',{...emailImport,source:{...emailSource,fileId:'differentEmailPath123'}},sessions.rabbi)).status,409);
assert.equal((await request('/torah/email-source',{...emailImport,source:{...emailSource,filename:'EmailPath DRAFT'}},sessions.rabbi)).status,400);
assert.equal(JSON.parse(queue.get('email-source:'+id)).content,originalEmail.content);
assert.equal(JSON.parse(queue.get('email-source:'+id)).distributionStatus,'not-sent');
assert.equal(writes.length,2,'Email import must not change public files');
console.log('PASS independent EmailPath import, repeat import, source conflict and no public writes');

const zoom='/settings/congregation/zoom';
assert.equal((await request(zoom)).status,401);
for(const role of ['board','congregant']){
 assert.equal((await request(zoom,undefined,sessions[role])).status,403);
 assert.equal((await request(zoom,{url:'https://zoom.us/j/12345678901'},sessions[role])).status,403);
}
for(const role of ['rabbi','secretary']){
 assert.equal((await request(zoom,undefined,sessions[role])).status,200);
 assert.equal((await request(zoom,{url:'https://example.invalid/j/123'},sessions[role])).status,400);
 assert.equal((await request(zoom,{url:'https://zoom.us/j/12345678901'},sessions[role])).status,200);
}
assert.equal((await request('/congregation/zoom',{password:'wrong'})).status,401);
const zr=await request('/congregation/zoom',{password:'fixture-congregation'});assert.equal(zr.status,200);assert.equal((await zr.json()).url,'https://zoom.us/j/12345678901');
console.log('PASS five password separation, private Zoom read/write permissions and URL validation');

const master='content/collection-records.json', services='content/services.json';
files.set(master,{sha:'master-fixture',text:JSON.stringify({items:[{id:'CTI-999',title:'Fixture',collection:'archive',status:'unapproved'}]})});
files.set(services,{sha:'services-fixture',text:'{"services":[]}'});
const publish={path:services,content:'{"services":[],"overrides":[]}',expectedSha:'services-fixture'};
for(const role of ['board','congregant'])assert.equal((await request('/publish',publish,sessions[role])).status,403);
assert.equal((await request('/publish',{...publish,expectedSha:'stale'},sessions.secretary)).status,409);
assert.equal((await request('/publish',publish,sessions.secretary)).status,200);
assert.equal(files.get(services).text,publish.content);
assert.equal((await request('/publish',publish,sessions.rabbi)).status,409);
const edit={id:'CTI-999',changes:{title:'Edited fixture'}};
assert.equal((await request('/master/save',edit,sessions.congregant)).status,403);
assert.equal((await request('/master/save',edit,sessions.board)).status,200);
assert.equal((await request('/master/save',{id:edit.id,changes:{status:'active'}},sessions.board)).status,403);
assert.equal((await request('/master/save',{id:edit.id,changes:{status:'active'}},sessions.secretary)).status,200);
const upload={id:edit.id,slot:'originalImage',name:'fixture.png',data:'iVBORw0KGgo=',originalCaption:'Fixture caption'};
assert.equal((await request('/master/upload',upload,sessions.congregant)).status,403);
assert.equal((await request('/master/upload',{...upload,name:'fixture.exe'},sessions.rabbi)).status,400);
assert.equal((await request('/master/upload',upload,sessions.rabbi)).status,200);
assert.equal((await request('/master/upload',upload,sessions.rabbi)).status,409);
const record=JSON.parse(files.get(master).text).items[0];
assert.equal(record.title,'Edited fixture');assert.equal(record.status,'active');
assert.equal(record.originalImage,'assets/collections/CTI-999-ORG-1.png');
assert.equal(record.originalImageCaption,'Fixture caption');
assert.ok(files.has(record.originalImage));
console.log('PASS schedule writes, stale revision rejection, archive editing and approval roles, upload registration and original preservation');

const state=JSON.parse(files.get(master).text);state.nextRecordNumber=1000;files.set(master,{sha:'creation-fixture',text:JSON.stringify(state)});
assert.equal((await request('/master/create',{collection:'archive'},sessions.congregant)).status,403);
assert.equal((await request('/master/create',{collection:'invalid'},sessions.rabbi)).status,400);
for(const [collection,role,id] of [['archive','board','CTI-1000'],['gallery','secretary','CTI-1001']]){
 const res=await request('/master/create',{collection},sessions[role]);assert.equal(res.status,200);assert.equal((await res.json()).id,id);
 const doc=JSON.parse(files.get(master).text);const created=doc.items.find(x=>x.id===id);assert.equal(created.status,'unapproved');assert.equal(created.collection,collection);assert.equal(created.thumbnailSpecification.aspectRatio,'4:3');
}
assert.equal(JSON.parse(files.get(master).text).nextRecordNumber,1002);
const mail=new Map([['congregation',JSON.stringify(['one@example.invalid','ONE@example.invalid','two@example.invalid','invalid'])],['unsubscribed:two@example.invalid','true']]);
env.CTI_MAILING_LISTS={async get(k){return mail.get(k)||null},async put(){throw Error('Unexpected mailing list write')}};
env.RESEND_API_KEY='fixture-only';
const draft={type:'custom',subject:'Fixture',html:'<div><a href="'+env.SITE_ORIGIN+'/unsubscribe.html">Unsubscribe</a></div>',text:'Fixture',action:'preflight'};
for(const role of ['board','congregant'])assert.equal((await request('/congregational-email',draft,sessions[role])).status,403);
for(const role of ['rabbi','secretary']){
 const res=await request('/congregational-email',draft,sessions[role]);assert.equal(res.status,503);assert.match((await res.json()).error,/Persons database unavailable/);
}
assert.equal((await request('/congregational-email',{...draft,html:'<div>Missing unsubscribe</div>'},sessions.rabbi)).status,400);
assert.equal((await request('/congregational-email',{...draft,action:'send',confirm:true},sessions.rabbi)).status,503);
console.log('PASS archive creation and numbering, email preflight, deduplication, suppression and delivery lock');

const leaders='content/leaders.json', memorials='content/meldados.json', events='content/events.json';
files.set(leaders,{sha:'leaders-fixture',text:JSON.stringify({leaders:[{id:'fixture-leader',name:'Fixture',introduction:'Old',biography:'Old'}]})});
const bio={id:'fixture-leader',bio:'New introduction',fullBio:'New biography'};
assert.equal((await request('/leadership/update',bio,sessions.congregant)).status,403);
assert.equal((await request('/leadership/update',bio,sessions.board)).status,200);
assert.equal(JSON.parse(files.get(leaders).text).leaders[0].biography,bio.fullBio);
assert.equal((await request('/leadership/update',{...bio,id:'missing'},sessions.rabbi)).status,404);
const memorialFields=['hebrew_given_name','hebrew_death_day','hebrew_death_month','hebrew_death_year','biography','memorial_active','public_biography','public_link_url','public_link_label'];
let memorialPerson={person_id:'P99999',display_name:'Fixture',life_status:'deceased',hebrew_given_name:'',hebrew_death_day:null,hebrew_death_month:null,hebrew_death_year:null,biography:'Old',memorial_active:1,public_biography:'Preserved',public_link_url:'',public_link_label:''};
env.CTI_V2_DB={prepare(sql){return {bind(...args){return {async first(){assert.match(sql,/^SELECT .* FROM persons WHERE person_id=\?$/);return args[0]===memorialPerson.person_id?{...memorialPerson}:null},async run(){assert.match(sql,/^UPDATE persons SET /);assert.equal(args[9],memorialPerson.person_id);assert.deepEqual(args.slice(10),[...memorialFields.map(k=>memorialPerson[k]),memorialPerson.life_status]);for(let i=0;i<memorialFields.length;i++)memorialPerson[memorialFields[i]]=args[i];return {meta:{changes:1}}}}}}}};
const memorialPath='/v2/person-memorial?id=P99999';
const expected=(await (await request(memorialPath,undefined,sessions.rabbi)).json()).person;
const values=Object.fromEntries(memorialFields.map(k=>[k,expected[k]]));values.biography='New memorial biography';
const memorial={expected,values};
assert.equal((await request(memorialPath,memorial)).status,401);
for(const role of ['board','congregant'])assert.equal((await request(memorialPath,memorial,sessions[role])).status,403);
assert.equal((await request(memorialPath,memorial,sessions.rabbi)).status,200);
assert.equal((await request(memorialPath,memorial,sessions.rabbi)).status,409);
assert.equal(memorialPerson.biography,values.biography);
assert.equal(memorialPerson.public_biography,'Preserved');
assert.equal((await request('/meldados/update',{},sessions.rabbi)).status,404);
delete env.CTI_V2_DB;
files.set(events,{sha:'events-fixture',text:'{"events":[]}'});
const event={title:'Fixture event',date:'2027-01-15',time:'',endTime:'',location:'Fixture',description:'Fixture'};
assert.equal((await request('/events/add',event,sessions.board)).status,403);
assert.equal((await request('/events/add',{...event,date:'2027-02-30'},sessions.rabbi)).status,400);
assert.equal((await request('/events/add',event,sessions.secretary)).status,200);
assert.equal((await request('/events/add',event,sessions.rabbi)).status,409);
const created=JSON.parse(files.get(events).text).events[0];
const editEvent={...event,id:created.id,originalDate:event.date,originalTitle:event.title,title:'Edited fixture event'};
assert.equal((await request('/events/edit',editEvent,sessions.secretary)).status,200);
assert.equal((await request('/events/edit',editEvent,sessions.rabbi)).status,409);
assert.equal(JSON.parse(files.get(events).text).events[0].title,editEvent.title);
console.log('PASS leadership biography, memorial biography and field preservation, event creation and editing, role and conflict checks');

/* Rabbi publication workflow: isolated fixtures, no live GitHub or email. */
const newRecord={book:1,portion:12,year:2027,name:'Fixture',title:'Fixture sermon'};
const newId='torah-1-12-2027',newPath='content/dvar-torah/Genesis/1-12-27-Reader (Fixture).md';
const draftBody={recordId:newId,proposed:newRecord,sourceSha:'unpublished',expectedDraftSha:null,content:'Fixture body — שלום',manuscriptSource:{fileId:'fixtureReaderPath123',filename:'2027 — Fixture — ReaderPath — APPROVED',artifactType:'ReaderPath',hebrewYear:5787,occasion:'Fixture',sourceRevision:'1'}};
const beforeWrites=writes.length;
assert.equal((await request('/torah/draft',draftBody,sessions.board)).status,403);
const savedDraft=await request('/torah/draft',draftBody,sessions.rabbi);
assert.equal(savedDraft.status,200,await savedDraft.clone().text());
const revision=(await savedDraft.json()).sha;
assert.equal(writes.length,beforeWrites,'Private draft must not write public files');
const repeatedReader=await request('/torah/draft',{...draftBody,expectedDraftSha:revision},sessions.rabbi);
assert.equal(repeatedReader.status,200,await repeatedReader.clone().text());
const repeatedReaderResult=await repeatedReader.json();assert.equal(repeatedReaderResult.unchanged,true);assert.equal(repeatedReaderResult.sha,revision);
assert.equal((await request('/torah/draft',{...draftBody,expectedDraftSha:revision,manuscriptSource:{...draftBody.manuscriptSource,fileId:'differentReaderPath123'}},sessions.rabbi)).status,409);
assert.equal(JSON.parse(queue.get('draft:'+newId)).manuscriptSource.fileId,draftBody.manuscriptSource.fileId);

assert.equal((await request('/torah/draft',draftBody,sessions.rabbi)).status,409);
const recovered=await request('/torah/draft?recordId='+newId,undefined,sessions.rabbi);
assert.equal((await recovered.json()).draft.content,draftBody.content);
assert.equal((await request('/torah/publish',{recordId:newId,expectedDraftSha:revision},sessions.rabbi)).status,403);
const released=await request('/torah/publish',{recordId:newId,expectedDraftSha:revision,confirm:true},sessions.rabbi);
assert.equal(released.status,200,await released.clone().text());
assert.equal(files.get(newPath).text,draftBody.content);
assert.equal(JSON.parse(files.get(indexPath).text).items.filter(x=>x.name==='Fixture').length,1);
assert.equal(JSON.parse(queue.get('reader:'+newId)).status,'published');
assert.equal(JSON.parse(queue.get('reader:'+newId)).manuscriptSource.fileId,draftBody.manuscriptSource.fileId);
assert.ok(!files.get(newPath).text.includes(draftBody.manuscriptSource.fileId));
console.log('PASS new Reader private draft, stale revision, recovery, explicit confirmation and immediate publication');

const rabbi=sessions.rabbi;
const metadataSha='a'.repeat(40);
files.get(indexPath).sha=metadataSha;
const metadata={recordId:newId,expectedSha:metadataSha,title:'Revised fixture title',description:'Fixture description',date:'2027-01-15',confirm:true};
for(const role of ['secretary','board','congregant'])assert.equal((await request('/torah/metadata',metadata,sessions[role])).status,403);
assert.equal((await request('/torah/metadata',{...metadata,date:'2027-02-30'},rabbi)).status,400);
assert.equal((await request('/torah/metadata',{...metadata,expectedSha:'b'.repeat(40)},rabbi)).status,409);
assert.equal((await request('/torah/metadata',{...metadata,date:'2028-01-15'},rabbi)).status,400);
const metadataResult=await request('/torah/metadata',metadata,rabbi);
assert.equal(metadataResult.status,200,await metadataResult.clone().text());
assert.equal((await metadataResult.json()).item.title,metadata.title);
assert.equal(files.get(newPath).text,draftBody.content);
console.log('PASS metadata roles, invalid dates, stale catalog and Reader preservation');

const scheduledRecord={book:2,portion:1,year:2027,name:'Scheduled Fixture',title:'Scheduled fixture'};
const scheduledId='torah-2-01-2027';
const scheduledDraft=await request('/torah/draft',{recordId:scheduledId,proposed:scheduledRecord,sourceSha:'unpublished',content:'Scheduled fixture body'},rabbi);
assert.equal(scheduledDraft.status,200);
const scheduledRevision=(await scheduledDraft.json()).sha;
const friday=new Date(Date.now()+14*86400000);while(friday.getUTCDay()!==5)friday.setUTCDate(friday.getUTCDate()+1);
const date=friday.toISOString().slice(0,10);
const beforeSchedule=writes.length;
const approved=await request('/torah/approve',{recordId:scheduledId,expectedDraftSha:scheduledRevision,date,time:'15:00'},rabbi);
assert.equal(approved.status,200,await approved.clone().text());
const schedule=await approved.json();assert.equal(schedule.time,'15:00');
const local=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(schedule.releaseAt));
assert.equal(local,'15:00');
await tick();assert.equal(writes.length,beforeSchedule);
const changed=await request('/torah/schedule',{recordId:scheduledId,action:'reschedule',date,time:'21:30'},rabbi);
assert.equal(changed.status,200,await changed.clone().text());
assert.equal((await changed.json()).time,'21:30');
const cancelled=await request('/torah/schedule',{recordId:scheduledId,action:'cancel'},rabbi);
assert.equal(cancelled.status,200);
assert.equal(JSON.parse(queue.get('reader:'+scheduledId)).status,'cancelled');
await tick();assert.equal(writes.length,beforeSchedule);
console.log('PASS future scheduling, Eastern time, rescheduling and cancellation without public writes');

{
/* Email preflight: all addresses and database responses are synthetic. */
env.CTI_MAILING_LISTS={async get(k){return k==='congregation'||k==='torah'?JSON.stringify(['legacy@example.invalid']):k==='unsubscribed:suppressed@example.invalid'?'1':null}};
const fixtureRows=[
 {person_id:'p1',display_name:'Fixture',membership_status:'Current',life_status:'living',email:'member@example.invalid'},
 {person_id:'p2',display_name:'Fixture duplicate',membership_status:'Current',life_status:'living',email:'member@example.invalid'},
 {person_id:'p3',display_name:'Fixture deceased',membership_status:'Current',life_status:'deceased',email:'deceased@example.invalid'},
 {person_id:'p4',display_name:'Fixture suppressed',membership_status:'Current',life_status:'living',email:'suppressed@example.invalid'},
 {person_id:'p5',display_name:'Fixture opt-in',membership_status:'Former',life_status:'living',preference:'subscribed',email:'optin@example.invalid'}
];
const groups={'Events':'fixture-events','Dvar Torah':'fixture-torah','Newsletter':'fixture-newsletter'};
env.CTI_V2_DB={prepare(sql){let args=[];return {bind(...values){args=values;return this},async first(){if(sql.includes('FROM person_groups')){const name=Object.keys(groups).find(n=>groups[n]===args[0]||n===args[1]);return name?{group_id:groups[name],name}:null}if(sql.includes('sqlite_master'))return null;throw Error('Unexpected query '+sql)},async all(){if(sql.includes('FROM persons p'))return {results:fixtureRows.map(row=>({...row,membership_status:row.life_status==='deceased'?'Meldatho':row.membership_status,in_group:1,associate:row.person_id==='p5'?1:0}))};if(sql.includes('FROM comm_delivery_history'))return {results:[]};throw Error('Unexpected query '+sql)}}},async batch(){throw Error('Locked delivery must not reserve records')}};
const mail={type:'event',eventId:created.id,subject:'Fixture event',html:'<table><tr><td><a href="'+env.SITE_ORIGIN+'/unsubscribe.html">Unsubscribe</a></td></tr></table>',text:'Fixture',action:'preflight'};
const pre=await request('/congregational-email',mail,sessions.secretary);assert.equal(pre.status,200,await pre.clone().text());const summary=await pre.json();assert.equal(summary.eligible,2);assert.equal(summary.attachmentCount,1);assert.equal(summary.enabled,false);assert.equal(summary.recipientSource,'persons');
assert.equal((await request('/congregational-email',{...mail,eventId:'missing'},sessions.secretary)).status,404);
assert.equal((await request('/congregational-email',{...mail,action:'send',confirm:true},sessions.secretary)).status,503);
assert.equal((await request('/congregational-email',{...mail,type:'rabbinical'},sessions.secretary)).status,403);
assert.equal((await request('/congregational-email',{...mail,type:'rabbinical'},sessions.rabbi)).status,400);
const rabbiPre=await request('/congregational-email',{...mail,type:'rabbinical',recipientMode:'list',audience:'torah'},sessions.rabbi);assert.equal(rabbiPre.status,200,await rabbiPre.clone().text());const rabbiReport=await rabbiPre.json();assert.equal(rabbiReport.replyTo,'rabbi@ctipeabody.org');assert.equal(rabbiReport.recipients.length,2);const audiencePre=await request('/congregational-email',{...mail,type:'rabbinical',recipientMode:'list',audience:'newsletter'},sessions.rabbi);assert.equal(audiencePre.status,200);assert.equal((await audiencePre.json()).category,groups.Newsletter);assert.equal((await request('/congregational-email',{...mail,type:'rabbinical',recipientMode:'list',audience:'invalid'},sessions.rabbi)).status,400);assert.equal((await request('/congregational-email',{...mail,audience:'torah'},sessions.secretary)).status,400);
assert.equal((await request('/congregational-email/history',undefined,sessions.board)).status,403);
const history=await request('/congregational-email/history',undefined,sessions.rabbi);assert.equal(history.status,200,await history.clone().text());const historyReport=await history.json();assert.equal(historyReport.queueInstalled,false);assert.deepEqual(historyReport.campaigns,[]);
console.log('PASS locked email preflight, Persons eligibility, deduplication, event attachment, Rabbi reply routing and history permissions');

}
