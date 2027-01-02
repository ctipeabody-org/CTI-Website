'use strict';
const {chromium,webkit}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs'),http=require('node:http'),path=require('node:path');
(async()=>{
 const server=http.createServer((req,res)=>{const p=path.resolve('.','.'+new URL(req.url,'http://localhost').pathname);if(!p.startsWith(process.cwd()+path.sep)||!fs.existsSync(p)||!fs.statSync(p).isFile()){res.writeHead(404);return res.end()}res.setHeader('Content-Type',p.endsWith('.js')?'application/javascript':p.endsWith('.html')?'text/html':p.endsWith('.css')?'text/css':p.endsWith('.json')?'application/json':'application/octet-stream');res.end(fs.readFileSync(p))});
 await new Promise(r=>server.listen(0,'127.0.0.1',r)); const origin='http://127.0.0.1:'+server.address().port;
 let browser;try{
 browser=await ({chromium,webkit})[process.env.CTI_BROWSER||'chromium'].launch();
 const page=await browser.newPage();let apiCalls=[],role='secretary',failGroups=false,retiredSourceRequests=0;
 const groups=[{group_id:'g-board',name:'Board'},{group_id:'g-admin',name:'Administrators'},{group_id:'g-torah',name:'Dvar Torah'},{group_id:'g-service',name:'Service Notifications'},{group_id:'g-event',name:'Events'},{group_id:'g-news',name:'Newsletter'}];
 const defaultTemplate={label:'Fixture',subject:'Fixture',heading:'Heading',message:'שלום **bold** [Source](https://example.invalid/source)',greeting:''};
 const headers={'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,OPTIONS'};
 await page.route('**/*',async route=>{
 const u=new URL(route.request().url()),method=route.request().method();
 if(u.origin===origin&&u.pathname.endsWith('/docs/rabbinical-reconciliation-2026-12-19.json'))return route.fulfill({json:{records:[]}});
 if(u.origin===origin&&u.pathname.endsWith('/content/dvar-torah/index.json'))return route.fulfill({json:{items:[{book:2,portion:1,year:2027,name:'Shemot',title:'Fixture Torah',category:'weekly',date:'2027-01-01',status:'published'}]}});
 if(u.origin===origin)return route.continue();
 if(method==='OPTIONS')return route.fulfill({status:204,headers});
 const json=(data,status=200)=>route.fulfill({json:data,status,headers});
 if(u.hostname==='accounts.google.com')return route.fulfill({contentType:'application/javascript',body:'window.google={accounts:{oauth2:{initTokenClient:o=>({requestAccessToken:()=>o.callback({access_token:"fixture",expires_in:3600})})}}};'});
 if(u.hostname==='www.googleapis.com'){
  const folder='application/vnd.google-apps.folder',doc='application/vnd.google-apps.document';
  const q=u.searchParams.get('q')||'';
  if(q.includes('1Wi2TdXf0v-psdEULePqceghjZG5Ns9uF'))return json({files:[{id:'fixture-portion-folder',name:'2-1 Shemot',mimeType:folder}]});
  if(q.includes('fixture-portion-folder'))return json({files:[{id:'fixture-year-folder',name:'5787',mimeType:folder}]});
  if(q.includes('fixture-year-folder'))return json({files:[{id:'fixture-reader-file',name:'2027 — Shemot — ReaderPath — Fixture — APPROVED',mimeType:doc},{id:'fixture-email-file',name:'2027 — Shemot — EmailPath — Fixture — APPROVED',mimeType:doc}]});
  if(u.pathname.includes('fixture-reader-file'))return route.fulfill({body:'# Fixture Torah\n\nReader fixture.',headers});
  if(u.pathname.includes('fixture-email-file'))return route.fulfill({body:'Subject: **Fixture subject**\n\nשלום **email** [Source](https://example.invalid/source)',headers});
  return json({files:[]});
 }
 if(u.hostname==='www.hebcal.com')return json({items:[{category:'parashat',title:'Parashat Shemot',date:'2027-01-02'}]});
 if(u.hostname.includes('workers.dev')){
  const b=method==='POST'?route.request().postDataJSON():null;
  apiCalls.push({path:u.pathname,body:b});
  if(u.pathname==='/session')return json({role,name:'Test User',email:'fixture@example.invalid'});
  if(u.pathname==='/congregational-email/config')return json({sender:'fixture@example.invalid',editableReplyToDefault:'fixture@example.invalid'});
  if(u.pathname==='/groups-editor')return failGroups?json({error:'fixture groups unavailable'},503):json({groups});
  if(u.pathname==='/email-templates')return json({catalog:{templates:Object.fromEntries(['custom','shabbat','newsletter','event'].map(k=>[k,defaultTemplate])),closing:'Fixture'}});
  if(u.pathname==='/settings/congregation/zoom')return json({settings:{}});
  if(u.pathname==='/events/list')return json({events:[]});
  if(u.pathname==='/congregational-email'){assert.equal(b.action,'preflight');return json({ok:true,total:1,eligible:1,suppressed:0,enabled:false,configured:true,reviewFingerprint:'fixture',category:b.audience,recipients:[{email:'fixture@example.invalid'}],attachmentCount:0,attachmentBytes:null})}
  if(u.pathname==='/torah/source')return json({sha:'source',content:'שלום **bold** [Source](https://example.invalid/source)\n\nNext paragraph.'});
  if(u.pathname==='/torah/draft')return json(method==='POST'?{sha:'draft'}:{sha:null,draft:null});
  if(u.pathname==='/torah/schedule')return json({item:null});
  if(u.pathname==='/torah/email-source')return json({ok:true,item:{}});
  return json({error:'unexpected fixture API'},404)
 }
 if(u.hostname==='ctipeabody-org.github.io'){
  if(u.pathname.endsWith('/services.json'))return json({services:[]});
  if(u.pathname.endsWith('/newsletters.json'))return json({issues:[]});
  if(u.pathname.endsWith('/meldados.json')){retiredSourceRequests++;return route.fulfill({status:404,contentType:'text/html',body:'<html>Not Found</html>',headers})}
 }
 return route.abort();
 });
 await page.goto(origin+'/admin/email.html?type=custom');
 await page.locator('#audience option[value="g-admin"]').waitFor({state:'attached'});
 assert.doesNotMatch(await page.locator('#status').innerText(),/Could not load all source records/);assert.equal(retiredSourceRequests,0);
 assert.deepEqual(await page.locator('#audience option').evaluateAll(es=>es.map(e=>e.value)),['',...groups.map(g=>g.group_id)]);
 await page.locator('#audience').selectOption('g-admin');
 await page.locator('#preview-message').waitFor();
 await page.locator('#preview-message').evaluate(el=>{el.innerHTML='<div>שלום <strong>edited</strong> <a href="https://example.invalid/source">Source</a></div><div>Second line</div>';el.dispatchEvent(new InputEvent('input',{bubbles:true}));});
 assert.equal(await page.locator('#message').inputValue(),'שלום **edited** [Source](https://example.invalid/source)\nSecond line');
 await page.locator('#review-recipients').click();
 await page.waitForFunction(()=>document.querySelector('#readiness').textContent.includes('LOCKED'));
 const request=apiCalls.filter(x=>x.path==='/congregational-email').at(-1).body;
 assert.equal(request.audience,'g-admin');assert.match(request.html,/<strong>edited<\/strong>/);assert.match(request.html,/https:\/\/example.invalid\/source/);assert.match(request.html,/שלום/);assert.doesNotMatch(request.html,/contenteditable/);assert.equal(request.action,'preflight');
 await page.locator('#audience').selectOption('g-board');await page.locator('#review-recipients').click();await page.waitForFunction(()=>document.querySelector('#readiness').textContent.includes('LOCKED'));
 assert.equal(apiCalls.filter(x=>x.path==='/congregational-email').at(-1).body.audience,'g-board');
 failGroups=true;await page.reload();await page.locator('#audience option').first().waitFor({state:'attached'});await page.waitForFunction(()=>document.querySelector('#audience-hint').textContent.includes('Groups unavailable'));
 assert.equal(await page.locator('#audience').isDisabled(),true);const count=apiCalls.filter(x=>x.path==='/congregational-email').length;
 await page.locator('#review-recipients').click();await page.waitForFunction(()=>document.querySelector('#readiness').textContent.includes('Groups unavailable'));assert.equal(apiCalls.filter(x=>x.path==='/congregational-email').length,count);
 failGroups=false;role='rabbi';await page.goto(origin+'/admin/torah-studio.html');await page.locator('#historicalRecord option').nth(1).waitFor({state:'attached'});
 await page.locator('#historicalRecord').selectOption({index:1});await page.locator('#loadHistorical').click();
 const editor=page.frameLocator('#readerPreview').locator('.sermon[contenteditable="true"]');await editor.waitFor();
 await editor.evaluate(el=>{el.innerHTML='<p>שלום <strong>revised</strong> <a href="https://example.invalid/source">Source</a></p><p>Second paragraph</p>';el.dispatchEvent(new InputEvent('input',{bubbles:true}))});
 assert.match(await page.locator('#reader').inputValue(),/שלום \*\*revised\*\* \[Source\]\(https:\/\/example.invalid\/source\)/);
 await page.locator('#editReader').click();await page.waitForFunction(()=>document.querySelector('#selectionStatus').textContent.includes('saved privately'));
 const saved=apiCalls.filter(x=>x.path==='/torah/draft'&&x.body).at(-1).body;
 assert.match(saved.content,/שלום \*\*revised\*\*/);assert.match(saved.content,/Second paragraph/);
 await page.locator('#connect').click();await page.locator('#year').waitFor();await page.waitForFunction(()=>document.querySelector('#email').value.includes('Fixture subject'));
 const emailEditor=page.frameLocator('#emailPreview').locator('#editable-email-body[contenteditable="true"]');await emailEditor.waitFor();
 await emailEditor.evaluate(el=>{el.innerHTML='<p>שלום <strong>revised email</strong> <a href="https://example.invalid/source">Source</a></p>';el.dispatchEvent(new InputEvent('input',{bubbles:true}))});
 assert.match(await page.locator('#email').inputValue(),/\*\*revised email\*\*/);
 assert.equal(await page.locator('#torahEmailSubject').inputValue(),'Fixture subject');
 await page.locator('#reviewTorahEmail').click();await page.waitForFunction(()=>/Live sending locked|Review failed/.test(document.querySelector('#torahEmailStatus').textContent));assert.match(await page.locator('#torahEmailStatus').innerText(),/Live sending locked/);
 const torah=apiCalls.filter(x=>x.path==='/congregational-email').at(-1).body;assert.equal(torah.audience,'g-torah');assert.equal(torah.subject,'Fixture subject');assert.match(torah.html,/<strong>revised email<\/strong>/);assert.match(torah.html,/https:\/\/example.invalid\/source/);assert.equal(await page.locator('#sendTorahEmail').isDisabled(),true);
 assert.equal(apiCalls.filter(x=>x.path==='/congregational-email'&&x.body?.action!=='preflight').length,0);
 console.log('PASS canonical Groups, secretary inline formatting, locked preflight, group failure closure and direct Reader draft save');
 }finally{await browser?.close();server.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
