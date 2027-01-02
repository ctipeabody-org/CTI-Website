(()=>{'use strict';
const CLIENT='318496530412-15udto20n1paeofa39t87ee4dsj0qf3a.apps.googleusercontent.com',ROOT=CTIRabbinicalDrive.folders.parasha;
const $=id=>document.getElementById(id),norm=s=>String(s||'').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]/g,'');
let manuscriptSource=null;let readerDraft=null,readerOriginal='',approvingReader=false,proposedRecord=false,token='',expires=0,client,folders=[],records=[],selected=null,files=[],loadId=0,source=null;
const say=s=>$('selectionStatus').textContent=s,publication=s=>$('publishState').textContent=s;
function podcastStatus(message,url){const el=$('podcastStatus');el.replaceChildren();const label=document.createElement('strong');label.textContent='Podcast: ';el.append(label,document.createTextNode(message));if(url){const link=document.createElement('a');link.href=url;link.target='_blank';link.rel='noopener noreferrer';link.textContent=' Open episode';el.append(' ',link)}}
async function checkPodcast(record,readerText,seq){podcastStatus('Checking The Blue Thread RSS catalog…');try{const episodes=await CTIPodcast.load({refresh:true});const title=record?.title||readerText.match(/^#\s+(.+)$/m)?.[1]?.trim()||'';const candidate=record?{...record,hebrewYear:manuscriptSource?.hebrewYear}:null;const identity=CTIPodcast.identity(candidate);const url=CTIPodcast.resolve(candidate,episodes);if(seq!==loadId)return;if(url){const episode=episodes.find(e=>e.url===url||e.appleUrl===url);podcastStatus('Found — '+[CTIPodcast.label(episode),episode?.title||title].filter(Boolean).join(' · ')+(proposedRecord?' · Automatically linked at Reader publication when the match remains unique.':''),url);if(record&&!proposedRecord){const button=document.createElement('button');button.type='button';button.textContent=record.podcast===url?'Podcast already linked':'Add Podcast to Website';button.disabled=record.podcast===url;button.style.marginLeft='10px';$('podcastStatus').append(' ',button);button.onclick=async()=>{if(seq!==loadId||source!==record)return;if(!confirm('Save this podcast link for '+(record.title||record.name)+'?'))return;button.disabled=true;try{const catalog=await CTIAuth.api('/torah/catalog');const key=CTITorahFiles.key(record);const current=catalog.items.find(r=>CTITorahFiles.key(r)===key);if(!current||!catalog.sha)throw Error('Website record unavailable');if(current.podcast&&current.podcast!==url&&!confirm('Replace the existing podcast link?')){button.disabled=false;return}await CTIAuth.api('/torah/podcast',{recordId:key,podcast:url,expectedSha:catalog.sha});record.podcast=url;if(seq===loadId)podcastStatus('Saved — '+(episode?.title||title),url)}catch(e){if(seq===loadId){button.disabled=false;publication('Podcast update failed: '+e.message)}}}}}else podcastStatus('Not Found — '+(identity?CTIPodcast.label(identity)+' is not uniquely available in the RSS catalog.':'No numbered episode or explicit link available.'));if(record&&!proposedRecord){const pick=document.createElement('select');pick.setAttribute('aria-label','Select podcast episode');pick.append(new Option('Choose podcast episode manually',''));for(const ep of episodes)pick.append(new Option([CTIPodcast.label(ep),ep.title].filter(Boolean).join(' · '),ep.appleUrl||ep.url));const save=document.createElement('button');save.type='button';save.textContent='Link Selected Episode';save.disabled=true;pick.onchange=()=>save.disabled=!pick.value;save.onclick=async()=>{if(seq!==loadId||source!==record||!pick.value)return;const chosen=pick.value;if(!confirm('Link selected episode to '+record.name+'?'))return;save.disabled=true;try{const catalog=await CTIAuth.api('/torah/catalog');const key=CTITorahFiles.key(record);const current=catalog.items.find(r=>CTITorahFiles.key(r)===key);if(!current||!catalog.sha)throw Error('Website record unavailable');if(current.podcast&&current.podcast!==chosen&&!confirm('Replace existing podcast link?'))return;await CTIAuth.api('/torah/podcast',{recordId:key,podcast:chosen,expectedSha:catalog.sha});record.podcast=chosen;if(seq===loadId)void checkPodcast(record,readerText,seq)}catch(e){publication('Podcast update failed: '+e.message)}finally{save.disabled=false}};$('podcastStatus').append(' ',pick,' ',save)}}catch(e){if(seq===loadId)podcastStatus('Unable to check feed — '+e.message)}}
$('refreshPodcast').onclick=()=>{if(selected)void checkPodcast(source,$('reader').value,loadId)};
let scheduleOverride=false;
function nextFriday(){const now=new Date(),parts=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit',weekday:'short'}).formatToParts(now);const val=k=>parts.find(p=>p.type===k).value;const date=new Date(Date.UTC(Number(val('year')),Number(val('month'))-1,Number(val('day'))));const weekdays={Sun:0,Mon:1,Tue:2,Wed:3,Thu:4,Fri:5,Sat:6};date.setUTCDate(date.getUTCDate()+(5-weekdays[val('weekday')]+7)%7);return date.toISOString().slice(0,10)}
async function updateSchedule(force=false){if(scheduleOverride&&!force)return;const date=nextFriday();$('scheduleDate').value=date;$('scheduleTime').value='';$('scheduleStatus').textContent='Checking CTI Service Schedule for '+date+'…';try{const response=await fetch('../content/services.json',{cache:'no-store'});if(!response.ok)throw Error('Service schedule unavailable');const data=await response.json();const services=CTIServiceCalendar.build(data,{from:date,until:date});const fridayServices=services.filter(s=>s.date===date&&!/cancelled/i.test(s.status||'')&&(/shabbat|friday|kabbalat|erev/i.test(s.description||'')||/monthly:/i.test(s.id||'')));const hasServices=fridayServices.length>0;$('scheduleTime').value=hasServices?'21:30':'15:00';$('scheduleStatus').textContent=hasServices?'Friday services scheduled ('+fridayServices.map(s=>s.description).join(', ')+'). Default: 9:30 PM Eastern.':'No Friday evening services scheduled. Default: 3:00 PM Eastern.';$('scheduleDate').disabled=false;$('scheduleTime').disabled=false;$('resetSchedule').disabled=false;scheduleOverride=false}catch(e){$('scheduleStatus').textContent='Cannot determine Friday services: '+e.message+'. Please check the Service Schedule.';$('scheduleDate').disabled=true;$('scheduleTime').disabled=true;$('resetSchedule').disabled=true}}
$('scheduleDate').addEventListener('change',()=>{scheduleOverride=true;$('scheduleStatus').textContent='Custom publication date and time (Eastern). Approval will schedule the Reader.'});
$('scheduleTime').addEventListener('change',()=>{scheduleOverride=true;$('scheduleStatus').textContent='Custom publication date and time (Eastern). Approval will schedule the Reader.'});
$('resetSchedule').onclick=()=>{scheduleOverride=false;void updateSchedule(true)};
const escapeHtml=s=>CTITorahMarkdown.escape(s);
let currentEmailHtml='',sharedEmailFrame=null;
let emailReview=null,emailReviewContext='',emailSending=false,deliveryRole='';
function resetEmailReview(){emailReview=null;emailReviewContext='';$('testTorahEmail').disabled=true;$('sendTorahEmail').disabled=true;$('torahRecipientDetails').hidden=true;$('torahRecipientList').replaceChildren();$('torahEmailStatus').textContent='';}
function plainMetadataTitle(value){return String(value||'').replace(/\*\*(\S(?:.*?\S)?)\*\*/g,'$1').replace(/__(\S(?:.*?\S)?)__/g,'$1').trim();}
function syncEmailSubject(){const text=$('email').value;const key=recoveryKey||'';if($('torahEmailSubject').dataset.key===key)return;$('torahEmailSubject').dataset.key=key;const subject=text.match(/^Subject:\s*(.+)$/im)?.[1]?.trim()||source?.title||'';$('torahEmailSubject').value=plainMetadataTitle(subject);resetEmailReview();}
$('torahEmailSubject').addEventListener('input',resetEmailReview);$('torahEmailReplyTo').addEventListener('input',resetEmailReview);
for(const id of ['scheduleDate','scheduleTime'])$(id).addEventListener('input',resetEmailReview);
function emailReviewSnapshot(){return JSON.stringify([currentEmailHtml,$('torahEmailSubject').value,$('torahEmailReplyTo').value,$('scheduleDate').value,$('scheduleTime').value])}
function setPreview(id,html){if($(id).srcdoc!==html)$(id).srcdoc=html;}
fetch('../templates/email/framework.html',{cache:'no-cache'}).then(async r=>{if(!r.ok)throw Error('Email framework unavailable');const frame=new DOMParser().parseFromString(await r.text(),'text/html').querySelector('article.letter');if(!frame||!['heading','message','extra','closing'].every(f=>frame.querySelector('#preview-'+f)))throw Error('Invalid email framework');sharedEmailFrame=frame;updatePreviews()}).catch(e=>{$('emailPreview').srcdoc='<p>Email framework unavailable. Reload before exporting.</p>';console.error(e)});
function cleanReaderBody(text,title,byline,eyebrow){
 const lines=String(text||'').replace(/\r\n?/g,'\n').split('\n');
 const plain=v=>v.trim().replace(/^#{1,6}\s+/,'').replace(/^\*\*(.*?)\*\*$/,'$1').trim();
 const header=new Set([title,byline,eyebrow].filter(Boolean).map(norm));
 while(lines.length){const line=plain(lines[0]);if(!line||header.has(norm(line))||/^(?:status:\s*)?(?:draft|approved|published)$/i.test(line)||/^d[’'ʼ]var torah\s*[·|]/i.test(line)){lines.shift();continue}break}
 return lines.join('\n').trim();
}
function updatePreviews(mode, draft){
 const editing=mode==='reader'||mode==='email';
 const readerText=mode==='reader'?draft:$('reader').value,emailText=mode==='email'?draft:$('email').value;
 if(!editing){$('editReader').disabled=!readerText.trim();$('editEmail').disabled=!emailText.trim();$('torahEmailDelivery').hidden=deliveryRole!=='rabbi'||!emailText.trim();syncEmailSubject();resetEmailReview();}
 const record=source;
 const title=record?.title||readerText.split('\n').find(x=>x.startsWith('# '))?.slice(2)||'D’var Torah';
 const byline=record?.byline||'Rabbi Phillip Blue',eyebrow=record?.eyebrow||'D’var Torah';
 const body=CTITorahMarkdown.render(cleanReaderBody(readerText,title,byline,eyebrow));
 const reader='<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="script-src &apos;none&apos;; object-src &apos;none&apos;; base-uri &apos;self&apos;; form-action &apos;none&apos;"><base href="../"><link rel="stylesheet" href="assets/styles.css"><style>body{margin:0}.page-hero{padding:24px 0}.wrap{width:calc(100% - 36px);max-width:900px;margin:auto}.sermon{padding:18px 0 45px}</style></head><body><section class="page-hero"><div class="wrap"><div class="eyebrow">'+escapeHtml(eyebrow)+'</div><h1>'+escapeHtml(title)+'</h1><p class="lead">'+escapeHtml(byline)+'</p></div></section><section><div class="wrap content sermon">'+body+'</div></section></body></html>';
 if(mode==='reader')return reader;
 const raw=emailText.replace(/\r\n?/g,'\n');
 const clean=raw.replace(/^CTI CONGREGATIONAL EMAIL[^\n]*\n?/im,'').replace(/^Subject:[^\n]*\n?/im,'').replace(/^Status:[^\n]*\n?/im,'').trim();
 const site=new URL('../',location.href).href;
 const emailBody=CTITorahMarkdown.render(clean).replace(/\b(href|src)="([^"]*)"/gi,(whole,attr,value)=>{
  if(!value||/^(mailto:|tel:|#|data:)/i.test(value))return whole;
  try{const url=new URL(value.replace(/^\.\.\//,''),site);
   if(url.hostname==='bluetallitot-hub.github.io'&&/^\/cti-website(?:\/|$)/i.test(url.pathname))return attr+'="'+escapeHtml(new URL(url.pathname.replace(/^\/cti-website\/?/i,'')+url.search+url.hash,site).href)+'"';
   return attr+'="'+escapeHtml(url.href)+'"';
  }catch{return whole}
 });
 const serviceDate=$('scheduleDate').value||'';
 const serviceMessage=$('scheduleStatus').textContent.startsWith('Friday services scheduled');
 const serviceBlock=serviceMessage?'<h2>Shabbat Services</h2><p>'+escapeHtml(serviceDate)+'</p><p><a class="link" href="'+site+'services.html">Service Information</a></p>':'';
 if(!sharedEmailFrame){if(editing)return '<p>Email framework unavailable.</p>';setPreview('readerPreview',reader);setPreview('emailPreview','<p>Email framework loading or unavailable.</p>');currentEmailHtml='';return}
 const article=sharedEmailFrame.cloneNode(true);
 article.querySelector('#preview-heading').textContent=title;
 const heading=article.querySelector('#preview-heading');
 const by=document.createElement('p');by.textContent=byline;heading.after(by);
 const message=article.querySelector('#preview-message');const content=document.createElement('div');content.className='body';content.id='editable-email-body';content.innerHTML=emailBody;message.replaceWith(content);
 article.querySelector('#preview-extra').innerHTML=serviceBlock;
 article.querySelector('#preview-closing').textContent='';
 for(const el of article.querySelectorAll('[href],[src]'))for(const attr of ['href','src'])if(el.hasAttribute(attr)){const v=el.getAttribute(attr);if(v.startsWith('../'))el.setAttribute(attr,new URL(v.slice(3),site).href)}
 article.style.cssText='max-width:620px;margin:auto;background:#fffdf8;padding:32px;text-align:center;font-family:Arial,sans-serif;color:#244642;overflow-wrap:anywhere';
 article.querySelector('img').style.cssText='width:155px;max-width:100%';
 heading.style.cssText='font-size:27px;font-family:Georgia,serif';
 for(const h of article.querySelectorAll('h2'))h.style.cssText='font-size:22px;font-family:Georgia,serif';
 article.querySelector('hr').style.cssText='border:0;border-top:2px solid #b28b4e;margin:24px 0';
 content.style.cssText='text-align:left;font:17px/1.75 Georgia,serif;color:#244642';
 article.querySelector('footer').style.cssText='border-top:1px solid #d8c8a8;padding-top:20px;margin-top:24px;font-size:13px';
 for(const link of article.querySelectorAll('a.link'))link.style.cssText='display:inline-block;background:#174a66;color:white;text-decoration:none;padding:13px 24px;border-radius:4px';
 const email='<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="script-src &apos;none&apos;; object-src &apos;none&apos;; form-action &apos;none&apos;"><title>'+escapeHtml(title)+'</title></head><body style="margin:0;background:#f6f4ef;padding:30px 12px">'+CTIEmailLayout.render(article)+'</body></html>';
 if(mode==='email')return email;
 currentEmailHtml=email;
 setPreview('readerPreview',reader);setPreview('emailPreview',email);
}
$('openEmailWindow').addEventListener('click',()=>{if(!currentEmailHtml){alert('Email framework is not ready.');return}const popup=window.open('','_blank');if(!popup){alert('Please allow pop-ups to open the email.');return;}popup.document.open();popup.document.write(currentEmailHtml);popup.document.close();popup.focus();});
let recoveryKey=null;
async function torahEmailPayload(){
 if(deliveryRole!=='rabbi'||!currentEmailHtml||!$('email').value.trim())throw Error('Load an approved EmailPath first.');
 const replyTo=$('torahEmailReplyTo').value.trim();if(!replyTo||!$('torahEmailReplyTo').checkValidity())throw Error('Enter a valid Reply-To address.');
 const scheduleDate=$('scheduleDate').value,scheduleTime=$('scheduleTime').value;if(!scheduleDate||!scheduleTime)throw Error('Choose the Eastern publication and email date/time first.');
 const subject=$('torahEmailSubject').value.trim();if(!subject||subject.length>200)throw Error('Enter an email subject.');
 const {groups}=await CTIAuth.api('/groups-editor');const matches=groups.filter(g=>g.name==='Dvar Torah');if(matches.length!==1)throw Error('Dvar Torah Group unavailable or ambiguous.');
 const doc=new DOMParser().parseFromString(currentEmailHtml,'text/html'),table=doc.body.querySelector('table');
 if(!table||!table.querySelector('a[href$="unsubscribe.html"]'))throw Error('Email template or unsubscribe link missing.');
 const text=[$('torahEmailSubject').value,$('email').value.replace(/^CTI CONGREGATIONAL EMAIL[^\n]*\n?/im,'').replace(/^Subject:[^\n]*\n?/im,'').replace(/^Status:[^\n]*\n?/im,'').trim(),'Unsubscribe: '+table.querySelector('a[href$="unsubscribe.html"]').href].filter(Boolean).join('\n\n');
 return {type:'rabbinical',recipientMode:'list',audience:matches[0].group_id,subject,html:table.outerHTML,text,replyTo,scheduleDate,scheduleTime};
}
async function reviewTorahEmail(){
 resetEmailReview();const seq=loadId,context=emailReviewSnapshot();
 $('torahEmailStatus').textContent='Checking current Dvar Torah recipients…';
 try{const payload=await torahEmailPayload();const result=await CTIAuth.api('/congregational-email',{...payload,action:'preflight'});
 if(seq!==loadId||context!==emailReviewSnapshot())return;
 emailReview=result;emailReviewContext=context;
 $('torahEmailSender').textContent=result.sender||'Not configured';$('torahEmailStatus').textContent=result.eligible+' eligible · '+result.suppressed+' suppressed · '+(result.enabled&&result.configured?'Scheduling enabled':'Live sending locked')+' · Email release: '+$('scheduleDate').value+' '+$('scheduleTime').value+' Eastern';
 for(const r of result.recipients||[]){const li=document.createElement('li');li.textContent=r.email;$('torahRecipientList').append(li)}
 $('torahRecipientDetails').hidden=false;
 $('testTorahEmail').disabled=!result.testEnabled||!result.testRecipient;
 $('sendTorahEmail').disabled=!(result.enabled&&result.configured&&result.eligible);
 }catch(e){$('torahEmailStatus').textContent='Review failed: '+e.message}
}
async function deliverTorahEmail(test){
 if(emailSending||!emailReview)return;
 const review=emailReview,context=emailReviewContext,seq=loadId;
 if(context!==emailReviewSnapshot()){resetEmailReview();return}
 if(test?(!review.testEnabled||!review.testRecipient):(!review.enabled||!review.configured||!review.eligible))return;
 if(!confirm(test?'Send one test email to '+review.testRecipient+'?':'Schedule the reviewed Dvar Torah for '+$('scheduleDate').value+' at '+$('scheduleTime').value+' Eastern, for '+review.eligible+' eligible recipients? No email is submitted before then.'))return;
 emailSending=true;$('testTorahEmail').disabled=true;$('sendTorahEmail').disabled=true;
 try{const payload=await torahEmailPayload();if(seq!==loadId||context!==emailReviewSnapshot())throw Error('Message changed; review again.');
 const result=await CTIAuth.api('/congregational-email',{...payload,action:test?'test':'schedule',confirm:true,reviewFingerprint:review.reviewFingerprint,...(test?{testRecipient:review.testRecipient,testAttempt:crypto.randomUUID()}:{})});
 resetEmailReview();$('torahEmailStatus').textContent=test?'Test submitted. Confirm it arrived before enabling live delivery.':result.status==='scheduled'?'Email scheduled for '+new Date(result.releaseAt).toLocaleString('en-US',{timeZone:'America/New_York',dateStyle:'medium',timeStyle:'short'})+' Eastern · '+result.eligible+' recipients. Check Sent Email History to cancel or verify.':'Submission status: '+result.status;
 }catch(e){resetEmailReview();$('torahEmailStatus').textContent='Delivery stopped: '+e.message+'. Check delivery history before retrying.'}finally{emailSending=false}
}
$('reviewTorahEmail').onclick=reviewTorahEmail;$('testTorahEmail').onclick=()=>deliverTorahEmail(true);$('sendTorahEmail').onclick=()=>deliverTorahEmail(false);

function rememberEdition(mode,text){if(!recoveryKey)return;try{localStorage.setItem(recoveryKey+':'+mode,JSON.stringify({text,at:new Date().toISOString()}))}catch(e){throw Error('Local draft recovery unavailable: '+e.message)}}
function recoverEdition(mode,original){try{const saved=JSON.parse(localStorage.getItem(recoveryKey+':'+mode)||'null');if(saved&&typeof saved.text==='string'&&saved.text!==original&&confirm('Recover your locally edited '+mode+' edition saved '+saved.at+'? Cancel uses the Drive original without deleting your saved copy.'))return saved.text}catch(e){console.warn('Draft recovery unavailable',e)}return original}
let remoteRevision=null,remoteReady=false;
async function recoverRemote(seq){
 remoteReady=false;remoteRevision=null;if(!source)return;
 const key=CTITorahFiles.key(source);
 try{const result=await CTIAuth.api('/torah/draft?recordId='+encodeURIComponent(key));if(seq!==loadId)return;
 remoteRevision=result.sha||null;remoteReady=true;attachPreview('reader');
 const d=result.draft;if(d&&!d.approved&&typeof d.content==='string'&&d.content!==$('reader').value&&confirm('Recover private Reader draft saved '+(d.updatedAt||'previously')+'? This replaces the current preview only.')){$('reader').value=d.content;rememberEdition('reader',d.content);updatePreviews()}
 }catch(e){if(seq===loadId){if(proposedRecord&&/404|Valid new weekly record required/i.test(e.message)){remoteReady=true;attachPreview('reader');return}publication('Private draft lookup unavailable: '+e.message)}}
}
async function savePrivateReader(text,seq){
 if(!source||seq!==loadId||!remoteReady)throw Error('Private draft not ready. Reload the edition before saving.');
 const record=source,key=CTITorahFiles.key(record),expectedDraftSha=remoteRevision;let src;
 try{src=await CTIAuth.api('/torah/source?path='+encodeURIComponent(CTITorahFiles.path(record)))}catch(e){if(/404|not found/i.test(e.message))src={sha:'unpublished'};else throw e}
 if(seq!==loadId)throw Error('Selection changed');
 const result=await CTIAuth.api('/torah/draft',{recordId:key,...(proposedRecord?{proposed:record}:{}),sourceSha:src.sha,...(manuscriptSource?{manuscriptSource}:{}),expectedDraftSha,content:cleanReaderBody(text,record.title,record.byline,record.eyebrow)});
 if(!result.sha)throw Error('Private draft revision missing');if(seq===loadId)remoteRevision=result.sha;
}
// The body in each actual preview is the editor. Keep unsaved/source metadata
// separate from the canonical text so title, subject and Drive provenance survive.
function previewBody(mode){const doc=$(mode+'Preview').contentDocument;return doc?.querySelector(mode==='reader'?'.sermon':'#editable-email-body')}
function sourcePrefix(mode,text){
 if(mode==='reader'){
  const title=source?.title||text.split('\n').find(x=>x.startsWith('# '))?.slice(2)||'D’var Torah';
  const clean=cleanReaderBody(text,title,source?.byline||'Rabbi Phillip Blue',source?.eyebrow||'D’var Torah');
  const index=clean?text.indexOf(clean):-1;return index>0?text.slice(0,index):'';
 }
 const lines=text.split('\n');const prefix=[];
 while(lines.length&&(!lines[0].trim()||/^(CTI CONGREGATIONAL EMAIL|Subject:|Status:)/i.test(lines[0])))prefix.push(lines.shift());
 return prefix.length?prefix.join('\n')+'\n':'';
}
function attachPreview(mode){
 const el=previewBody(mode),toolbar=$(mode+'Toolbar');
 if(!el||!$(mode).value.trim()||!recoveryKey||mode==='reader'&&source&&!remoteReady){toolbar.replaceChildren();return}
 if(el.dataset.ctiPreviewBound==='true')return;el.dataset.ctiPreviewBound='true';const seq=loadId,prefix=sourcePrefix(mode,$(mode).value);
 CTIPreviewEditor.bind(el,body=>{
  if(seq!==loadId)return;
  const text=prefix+CTIPreviewEditor.body(body);
  $(mode).value=text;
  try{rememberEdition(mode,text);say('Edited '+mode+' draft saved in this browser. Drive original unchanged.')}catch(e){say(e.message)}
  if(mode==='email'){currentEmailHtml=updatePreviews('email',text);resetEmailReview()}
  if(mode==='reader'){$('publish').disabled=!!selected?.holiday||!source||!body.textContent.trim();$('publishNow').disabled=!source||!body.textContent.trim()}
 },toolbar);
}
for(const mode of ['reader','email'])$(mode+'Preview').addEventListener('load',()=>attachPreview(mode));
async function savePreview(mode){
 const seq=loadId,text=$(mode).value;if(!text.trim()||!recoveryKey)return;
 try{rememberEdition(mode,text);if(mode==='reader'&&source){await savePrivateReader(text,seq);if(seq!==loadId)return;if($(mode).value!==text){say('Earlier Reader revision saved privately; newer edits remain in this browser. Save again.');return}say('Reader draft saved privately. Drive original unchanged.')}else say('Email draft saved in this browser. Drive original unchanged.');updatePreviews()}catch(e){if(seq===loadId)say('Draft saved in this browser only: '+e.message)}
}
$('editReader').onclick=()=>savePreview('reader');$('editEmail').onclick=()=>savePreview('email');
$('reader').addEventListener('input',updatePreviews);$('email').addEventListener('input',updatePreviews);
async function drive(path,options={}){if(!token||Date.now()>expires)throw Error('Google Drive session expired. Reconnect.');const r=await fetch('https://www.googleapis.com/drive/v3/'+path,{...options,headers:{...options.headers,Authorization:'Bearer '+token}});if(!r.ok)throw Error('Google Drive error '+r.status);return r}
async function children(id){let all=[],next='';do{const q=encodeURIComponent("'"+id+"' in parents and trashed = false");const r=await drive('files?q='+q+'&fields='+encodeURIComponent('nextPageToken,files(id,name,mimeType,modifiedTime,webViewLink,version)')+'&page_size=1000'+(next?'&page_token='+encodeURIComponent(next):''));const d=await r.json();all.push(...d.files||[]);next=d.nextPageToken||''}while(next);return all}
async function read(f){const path=f.mimeType==='application/vnd.google-apps.document'?'files/'+encodeURIComponent(f.id)+'/export?mimeType=text%2Fmarkdown':'files/'+encodeURIComponent(f.id)+'?alt=media';const r=await drive(path);const text=await r.text();if(text.length>200000)throw Error('File is too large');return text}
async function showPodcastFolders(folder,nested,seq){if(seq!==loadId)return;const target=$('podcastAssets');target.replaceChildren(document.createTextNode('Podcast production folders (private Drive): '));for(const f of nested){const a=document.createElement('a');a.href='https://drive.google.com/drive/folders/'+encodeURIComponent(f.id);a.target='_blank';a.rel='noopener noreferrer';a.textContent=[...(f.ancestors||[]),f.name].join(' / ');target.append(a,' · ')}if(!nested.length)target.append('None found.');}
let yearCalendar={};
async function calendarYears(folder,files){const years=[...new Set(files.flatMap(f=>[f.name,...(f.ancestors||[])].flatMap(n=>String(n).match(/\b(?:57|58)\d{2}\b/g)||[])).map(Number))];const result={};for(const hy of years){try{const response=await fetch('https://www.hebcal.com/hebcal?v=1&cfg=json&maj=off&min=off&mod=off&nx=off&s=on&year='+hy+'&yt=H');if(!response.ok)continue;const d=await response.json();const name=norm(folder.name.replace(/^\d+-\d+\s*/,''));const matches=(d.items||[]).filter(x=>x.category==='parashat'&&norm(x.title.replace(/^Parashat\s+/i,''))===name);if(matches.length===1)result[hy]=Number(matches[0].date.slice(0,4))}catch(e){console.warn('Hebrew year lookup unavailable',e)}}return result}
function fileYear(f){return CTIRabbinicalDrive.year(f,selected?.name,yearCalendar)}
let reconciledSources=[];
async function loadReconciledSources(){const response=await fetch('../docs/rabbinical-reconciliation-2026-12-19.json',{cache:'no-store'});if(!response.ok)throw Error('Canonical source associations unavailable');reconciledSources=(await response.json()).records||[];}
function linkedRecords(year){return records.filter(r=>r.year===year&&reconciledSources.some(a=>a.name===r.name&&a.year===year&&files.some(f=>f.id===a.sourceFileId&&CTIRabbinicalDrive.type(f)==='reader')));}
function chooseFile(kind,year){
 if(kind==='reader'){const matches=linkedRecords(year);if(matches.length===1){const a=reconciledSources.find(x=>x.name===matches[0].name&&x.year===year);return files.find(f=>f.id===a.sourceFileId)||null}if(matches.length>1)return null;}
 return CTIRabbinicalDrive.choose(files,kind,year,selected?.name,yearCalendar);
}
async function loadFolder(){const id=++loadId;const folder=folders.find(f=>f.id===$('portion').value);if(!folder)return;selected=folder;$('publish').disabled=true;$('publishNow').disabled=true;source=null;$('reader').value='';$('email').value='';podcastStatus('Select a sermon to check the RSS feed.');updatePreviews();say('Finding ReaderPath and EmailPath editions in '+folder.name+'…');try{const podcastFolders=[];const discovered=await CTIRabbinicalDrive.walk(folder.id,children,f=>podcastFolders.push(f));const calendar=await calendarYears(folder,discovered);if(id!==loadId)return;files=discovered;yearCalendar=calendar;void showPodcastFolders(folder,podcastFolders,id);const years=[...new Set([...files.map(fileYear).filter(Boolean),...records.filter(r=>norm(r.name)===norm(folder.name.replace(/^\d+-\d+\s*/,''))).map(r=>r.year).filter(Boolean),new Date().getFullYear()])].sort((a,b)=>b-a);$('year').replaceChildren(...years.map(y=>new Option(String(y),String(y))));$('year').disabled=false;await loadEditions();void updateSchedule()}catch(e){say(e.message)}}
async function loadEditions(){manuscriptSource=null;remoteReady=false;remoteRevision=null;recoveryKey=null;const id=++loadId,year=Number($('year').value),approvedReader=chooseFile('reader',year),email=chooseFile('email',year);$('publish').disabled=true;source=null;proposedRecord=false;publication('Review the editions before scheduling.');$('reader').value='';$('email').value='';podcastStatus('Checking after editions load…');updatePreviews();const drafts=files.filter(f=>fileYear(f)===year&&/\bReaderPath\b/i.test(f.name)&&/\bDRAFT\b/i.test(f.name)&&CTIRabbinicalDrive.type({...f,name:f.name.replace(/\bDRAFT\b/i,'APPROVED')})==='reader');const reader=approvedReader;readerDraft=!approvedReader&&reader?reader:null;readerOriginal='';$('approveReaderDrive').disabled=true;$('readerFile').textContent=(readerDraft?'Draft — '+readerDraft.name:reader?.name)||(drafts.length?'ReaderPath exists but is marked DRAFT — approve in Drive: '+drafts.map(f=>f.name).join('; '):'No unique approved Reader Edition found');$('emailFile').textContent=email?.name||'Email Edition missing';say('Loading editions for '+selected.name+' ('+year+')…');try{const [rt,et]=await Promise.all([reader?read(reader):'',email?read(email):'']);if(id!==loadId)return;recoveryKey='cti-torah-recovery:v1:'+selected.id+':'+year;$('reader').value=recoverEdition('reader',rt);$('email').value=recoverEdition('email',et);readerOriginal=rt;if(approvedReader){const hy=approvedReader.ancestors?.map(x=>/^\s*(57\d{2}|58\d{2})\s*$/.exec(x)?.[1]).find(Boolean);if(hy)manuscriptSource={fileId:approvedReader.id,filename:approvedReader.name,artifactType:'ReaderPath',hebrewYear:Number(hy),occasion:selected.name,sourceRevision:approvedReader.version||approvedReader.modifiedTime||''};}$('approveReaderDrive').disabled=true;const name=norm(selected.name.replace(/^\d+-\d+\s*/,''));const ref=selected.name.match(/^(\d+)-(\d+)\s+(.+)$/);const matches=selected.holiday?linkedRecords(year):records.filter(r=>!r.holidayCode&&r.year===year&&r.category==='weekly'&&(ref?r.book===Number(ref[1])&&r.portion===Number(ref[2]):norm(r.name)===name));source=matches.length===1?matches[0]:null;if(!selected.holiday&&!matches.length&&reader&&rt.trim()&&ref){const title=rt.match(/^#\s+(.+)$/m)?.[1]?.trim()||reader.name.replace(/\.md$/i,'').split(' — ').filter(x=>! /^(APPROVED|PUBLISHED|DRAFT)$/i.test(x.trim())).pop().trim();source={book:Number(ref[1]),portion:Number(ref[2]),year,name:ref[3].trim(),title:plainMetadataTitle(title),category:'weekly',byline:'A Reader’s Edition · Rabbi Phillip Blue',eyebrow:'D’var Torah · '+ref[3].trim()+' · '+year};proposedRecord=true;}
if(!selected.holiday&&email&&et.trim()&&ref&&matches.length<=1){const hy=email.ancestors?.map(x=>/^\s*(57\d{2}|58\d{2})\s*$/.exec(x)?.[1]).find(Boolean);if(hy){const recordId=CTITorahFiles.key(source||{book:Number(ref[1]),portion:Number(ref[2]),year,category:'weekly'});try{await CTIAuth.api('/torah/email-source',{recordId,source:{fileId:email.id,filename:email.name,artifactType:'EmailPath',hebrewYear:Number(hy),occasion:selected.name,sourceRevision:email.version||email.modifiedTime||''},content:et});if(id!==loadId)return;$('emailFile').textContent=email.name+' — private source saved';}catch(e){if(id!==loadId)return;$('emailFile').textContent=email.name+' — source save failed: '+e.message;}}}
updatePreviews();void checkPodcast(source,rt,id);say((reader?'Reader found. ':'Reader missing. ')+(email?'Email found. ':'Email missing. ')+(source?(proposedRecord?'New website record prepared privately; created on release.':'Existing CTI website record matched.'):matches.length>1?'Multiple website records match; publishing disabled.':'No matching CTI website record yet; publishing disabled.'));
$('publish').disabled=selected.holiday||!(reader&&source&&$('reader').value.trim());$('publishNow').disabled=!(approvedReader&&source&&manuscriptSource&&$('reader').value.trim());publication(selected.holiday?'Holiday ReaderPath: use Publish Now after review; Friday scheduling is reserved for weekly portions.':readerDraft?'Draft ReaderPath: review and explicitly approve for website publication. Drive original stays unchanged.':source&&approvedReader?'Reader Edition ready for approval and scheduling. Schedule the Email Edition separately.':'Cannot schedule until a Reader Edition and one matching website record exist.');if(source){await recoverRemote(id);if(id===loadId)void refreshPending();}
}catch(e){say('Could not load editions: '+e.message)}}
async function approveReaderDrive(){if(!readerDraft||approvingReader)return;const f=readerDraft,seq=loadId,content=$('reader').value;if(!content.trim())return;if(content!==readerOriginal){say('Approval stopped: the preview has unsaved edits. Edit the original in Drive and reload before approval, to preserve document formatting.');return}const name=f.name.replace(/\bDRAFT\b/i,'APPROVED');if(!confirm('Approve the reviewed ReaderPath and rename it to '+name+'? This does not publish it.'))return;approvingReader=true;const controls=['approveReaderDrive','connect','portion','year','editReader','publish'];const states=controls.map(id=>$(id).disabled);controls.forEach(id=>$(id).disabled=true);try{const fresh=await (await drive('files/'+encodeURIComponent(f.id)+'?fields=id,name,modifiedTime,capabilities(canRename)')).json();if(fresh.name!==f.name||fresh.modifiedTime!==f.modifiedTime||!fresh.capabilities?.canRename||await read(f)!==readerOriginal)throw Error('Source changed or cannot be renamed. Reconnect and review again.');if(seq!==loadId)throw Error('Selection changed');await drive('files/'+encodeURIComponent(f.id)+'?fields=id,name',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({name})});say('ReaderPath approved in Drive. Reloading editions…');await loadFolder()}catch(e){say('Drive approval stopped: '+e.message)}finally{approvingReader=false;controls.slice(1,4).forEach((id,i)=>$(id).disabled=states[i+1]);$('approveReaderDrive').disabled=!readerDraft||!readerOriginal.trim();$('editReader').disabled=!$('reader').value.trim()}}
$('approveReaderDrive').disabled=true;
async function connect(){if(!window.google?.accounts?.oauth2){say('Google sign-in is still loading. Try again.');return}if(!client)client=google.accounts.oauth2.initTokenClient({client_id:CLIENT,scope:'https://www.googleapis.com/auth/drive.readonly',callback:async r=>{if(r.error){say('Google sign-in failed: '+r.error);return}token=r.access_token;expires=Date.now()+((r.expires_in||3500)-60)*1000;try{await loadReconciledSources();const weekly=(await children(ROOT)).filter(f=>f.mimeType==='application/vnd.google-apps.folder'&&/^\d+-\d+\s/.test(f.name)).sort((a,b)=>a.name.localeCompare(b.name,undefined,{numeric:true}));let holidays=[];try{holidays=(await children(CTIRabbinicalDrive.folders.holidays)).filter(f=>f.mimeType==='application/vnd.google-apps.folder').map(f=>({...f,holiday:true})).sort((a,b)=>a.name.localeCompare(b.name))}catch(e){console.warn('Holiday source lookup unavailable',e)}folders=[...weekly,...holidays];$('portion').replaceChildren(...folders.map(f=>new Option((f.holiday?'Holiday — ':'')+f.name.replace(/^\d+-\d+\s*/,''),f.id)));$('portion').disabled=false;$('connect').textContent='Reconnect Drive';const sat=new Date();sat.setDate(sat.getDate()+(6-sat.getDay()+7)%7);const date=sat.toISOString().slice(0,10);try{const res=await fetch('https://www.hebcal.com/hebcal?v=1&cfg=json&maj=off&min=off&mod=off&nx=off&s=on&start='+date+'&end='+date);const data=await res.json();const name=norm((data.items||[]).find(x=>x.category==='parashat')?.title?.replace(/^Parashat\s+/i,'')||'');const f=folders.find(x=>norm(x.name.replace(/^\d+-\d+\s*/,''))===name);if(f)$('portion').value=f.id}catch(e){console.warn('Weekly parasha lookup unavailable',e)}await loadFolder()}catch(e){say(e.message)}}});client.requestAccessToken({prompt:token?'':'consent'})}
let publishing=false;
async function publish(immediate=false){if(publishing)return;if(approvingReader||!source||!$('reader').value.trim()||(selected?.holiday&&(!immediate||!manuscriptSource)))return;const date=$('scheduleDate').value,time=$('scheduleTime').value;if(!immediate&&(!date||!time)){publication('Choose a Reader publication date and time.');return}const record=source,isNew=proposedRecord,seq=loadId,raw=$('reader').value,body=cleanReaderBody(raw,record.title,record.byline,record.eyebrow);if(!body.trim()){publication('Reader body is empty after removing administrative headers.');return}const key=CTITorahFiles.key(record),button=$('publish');if(!confirm((readerDraft?'Override DRAFT status for website publication only. The Drive original will remain DRAFT.\n\n':'')+(immediate?'Publish '+source.name+' ('+source.year+') now?':'Approve and schedule '+source.name+' ('+source.year+') for '+date+' at '+time+' Eastern?')+' Email scheduling is separate.'))return;publishing=true;button.disabled=true;$('publishNow').disabled=true;publication('Saving private Reader draft…');try{let src;try{src=await CTIAuth.api('/torah/source?path='+encodeURIComponent(CTITorahFiles.path(record)))}catch(e){if(/404|not found/i.test(e.message))src={sha:'unpublished'};else throw e}
if(!remoteReady)throw Error('Private draft lookup not ready. Reload before publishing.');const draftSha=remoteRevision;
if(seq!==loadId)throw Error('Selection changed; publication stopped.');rememberEdition('reader',raw);const saved=await CTIAuth.api('/torah/draft',{recordId:key,...(isNew?{proposed:record}:{}),sourceSha:src.sha,...(manuscriptSource?{manuscriptSource}:{}),expectedDraftSha:draftSha,content:body});if(!saved.sha)throw Error('Draft revision could not be verified.');if(seq===loadId)remoteRevision=saved.sha;
const approved=await CTIAuth.api(immediate?'/torah/publish':'/torah/approve',{recordId:key,expectedDraftSha:saved.sha,date,time,confirm:immediate});if(seq===loadId)remoteRevision=approved.sha||remoteRevision;if(immediate){if(approved.status!=='published')throw Error('Immediate release not confirmed');publication('Reader published to GitHub. Website deployment may take a few minutes.');await refreshPending();return}if(!approved.scheduled)throw Error('Approval did not create a pending release.');
publication('Reader approved and scheduled for '+approved.date+' at '+approved.time+' Eastern. Status: pending. Email scheduling is separate.');say('The Reader remains unpublished until the scheduled release.');await refreshPending();
}catch(e){publication('Scheduling stopped: '+e.message);say('Check the Reader scheduling error before retrying.')}finally{publishing=false;button.disabled=!source||!$('reader').value.trim();$('publishNow').disabled=button.disabled}}
async function refreshPending(){if(!source)return;const key=CTITorahFiles.key(source);try{const result=await CTIAuth.api('/torah/schedule?recordId='+encodeURIComponent(key));const item=result.item;const el=$('pendingStatus');el.textContent=item?'Status: '+item.status+' — '+item.date+' '+item.time+' Eastern'+(item.error?' — '+item.error:''):'No pending release';$('cancelRelease').disabled=!item||!['pending','failed'].includes(item.status);$('changeRelease').disabled=!item||!['pending','failed'].includes(item.status)}catch(e){$('pendingStatus').textContent='Schedule unavailable: '+e.message}}
async function manageRelease(action){if(!source)return;const key=CTITorahFiles.key(source);if(!confirm(action==='cancel'?'Cancel the pending Reader publication?':'Change the scheduled publication date/time?'))return;try{const result=await CTIAuth.api('/torah/schedule',{recordId:key,action,...(action==='reschedule'?{date:$('scheduleDate').value,time:$('scheduleTime').value}:{})});publication('Reader schedule: '+result.status);await refreshPending()}catch(e){publication('Schedule change failed: '+e.message)}}
$('cancelRelease').onclick=()=>manageRelease('cancel');$('changeRelease').onclick=()=>manageRelease('reschedule');

$('connect').onclick=connect;$('portion').onchange=loadFolder;$('year').onchange=loadEditions;$('publish').onclick=()=>publish(false);$('publishNow').onclick=()=>publish(true);
async function loadHistorical(){
 if(publishing)return;const record=records.find(r=>CTITorahFiles.key(r)===$('historicalRecord').value);if(!record)return;
 const seq=++loadId;source=null;remoteReady=false;recoveryKey=null;$('publish').disabled=true;$('publishNow').disabled=true;$('reader').value='';$('email').value='';updatePreviews();
 try{const result=await CTIAuth.api('/torah/source?path='+encodeURIComponent(CTITorahFiles.path(record)));if(seq!==loadId)return;
 source=record;manuscriptSource=null;proposedRecord=false;readerDraft=null;readerOriginal=result.content;recoveryKey='cti-torah-historical:v1:'+CTITorahFiles.key(record);
 $('reader').value=recoverEdition('reader',result.content);$('readerFile').textContent='Existing website Reader Edition';$('emailFile').textContent='No Drive email loaded in historical mode';$('podcastAssets').textContent='';$('approveReaderDrive').disabled=true;
 updatePreviews();await recoverRemote(seq);if(seq!==loadId)return;
 $('publish').disabled=!$('reader').value.trim();$('publishNow').disabled=$('publish').disabled;publication('Historical Reader loaded. Review before publishing any correction.');say('Editing existing website record; Drive is not required.');void checkPodcast(record,$('reader').value,seq);void refreshPending();void updateSchedule();
 }catch(e){if(seq===loadId)say('Historical Reader unavailable: '+e.message)}
}
$('loadHistorical').onclick=loadHistorical;
$('editMetadata').onclick=async()=>{
 if(publishing)return;const key=$('historicalRecord').value;if(!key)return;
 try{const catalog=await CTIAuth.api('/torah/catalog');const record=catalog.items.find(r=>CTITorahFiles.key(r)===key);if(!record||!catalog.sha)throw Error('Record unavailable');
 CTIContentEditor.open({title:'Edit website sermon details',fields:[{key:'title',label:'Title',value:record.title||''},{key:'date',label:'Date (YYYY-MM-DD)',value:record.date||''},{key:'description',label:'Collection description',value:record.description||'',multiline:true}],preview:values=>'<h2>'+escapeHtml(values.title)+'</h2><p>'+escapeHtml(values.date)+'</p><p>'+escapeHtml(values.description)+'</p>',onSave:async values=>{
 if(!confirm('Publish these collection details? The Reader body and podcast link will not change.'))throw Error('Metadata publication cancelled.');
 const result=await CTIAuth.api('/torah/metadata',{recordId:key,expectedSha:catalog.sha,...values,confirm:true});if(!result.ok||!result.item)throw Error('Update not confirmed');
 const index=records.findIndex(r=>CTITorahFiles.key(r)===key);if(index>=0)records[index]=result.item;
 const option=[...$('historicalRecord').options].find(o=>o.value===key);if(option)option.textContent=result.item.date+' — '+result.item.title;
 if(source&&CTITorahFiles.key(source)===key){source=result.item;updatePreviews()}publication('Collection details committed. Website updates after deployment.');
 }});
 }catch(e){publication('Metadata editor unavailable: '+e.message)}
};

CTIAuth.requireRole(true).then(async(session)=>{if(!['rabbi','torah-author'].includes(session?.role)){const notice=document.createElement('p');notice.className='card status';notice.setAttribute('role','alert');notice.textContent='Rabbi access required';$('main').before(notice);return}deliveryRole=session.role;$('main').hidden=false;try{const r=await fetch('../content/dvar-torah/index.json',{cache:'no-store'});if(!r.ok)throw Error('Unable to load CTI sermon catalog');records=(await r.json()).items||[];for(const record of [...records].sort((a,b)=>(b.date||'').localeCompare(a.date||''))){$('historicalRecord').append(new Option((record.date||record.year)+' — '+record.title,CTITorahFiles.key(record)))}}catch(e){say(e.message)}}).catch(()=>{});
})();
