// End-to-end acceptance: real browser pages, actual Worker, isolated canonical
// SQL/KV fixtures. Only the external GitHub portrait store is mocked.
import {chromium,webkit} from 'playwright';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import worker from '../cloudflare/cti-admin-api.js';
import {createDirectoryFixture} from './directory-fixture.mjs';

const {sql,env,rows}=createDirectoryFixture({portraits:true});
const files=new Map(),remoteWrites=[],calls=[],errors=[];
const oldFetch=globalThis.fetch,blob=bytes=>createHash('sha1').update(bytes).digest('hex');
const portraitPath='assets/portraits/P00001.jpg';
globalThis.fetch=async(url,opts={})=>{
 const prefix='https://api.github.com/repos/fixture/fixture/contents/';
 assert.ok(String(url).startsWith(prefix),'No production network calls');
 const key=String(url).slice(prefix.length);assert.equal(key,portraitPath);
 const prior=files.get(key),method=opts.method||'GET';
 if(method==='GET')return prior?Response.json({sha:blob(prior),content:prior.toString('base64')}):Response.json({message:'Not Found'},{status:404});
 const body=JSON.parse(opts.body);assert.equal(body.branch,'main');assert.equal(body.sha,prior?blob(prior):undefined);
 assert.ok(['PUT','DELETE'].includes(method));remoteWrites.push(method);
 if(method==='PUT')files.set(key,Buffer.from(body.content,'base64'));else files.delete(key);
 return Response.json({ok:true});
};
const server=http.createServer((req,res)=>{
 const url=new URL(req.url,'http://localhost'),relative=url.pathname.slice(1);
 if(relative.startsWith('assets/portraits/')){
  const bytes=files.get(relative);if(!bytes){res.writeHead(404);return res.end()}
  res.setHeader('Content-Type','image/jpeg');return res.end(bytes);
 }
 const p=path.resolve('.',relative);
 if(!p.startsWith(process.cwd()+path.sep)||!fs.existsSync(p)||!fs.statSync(p).isFile()){res.writeHead(404);return res.end()}
 res.setHeader('Content-Type',p.endsWith('.js')?'application/javascript':p.endsWith('.html')?'text/html':p.endsWith('.css')?'text/css':'application/octet-stream');res.end(fs.readFileSync(p));
});
let browser;
try{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const base=env.SITE_ORIGIN='http://127.0.0.1:'+server.address().port;
 const apiBase='https://cti-admin-api.congregation-tifereth-israel.workers.dev';
 const login=await worker.fetch(new Request(apiBase+'/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({password:env.ADMIN_PASSWORD})}),env);
 assert.equal(login.status,200);const staffToken=(await login.json()).token;
 browser=await ({chromium,webkit})[process.env.CTI_BROWSER||'chromium'].launch();
 const page=await browser.newPage({viewport:{width:1200,height:900}});
 page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(({base,staffToken})=>{if(location.origin===base)localStorage.setItem('ctiInstitutionalAdminSession',staffToken)},{base,staffToken});
 await page.route('**/*',async route=>{
  const req=route.request(),u=new URL(req.url());
  if(u.origin===base)return route.continue();
  if(u.origin!==apiBase)return route.abort();
  if(u.pathname==='/public/meldathos')return route.fulfill({json:{people:[{id:'P00004',englishName:'Fixture Memorial',hebrewName:'',hebrewDay:10,hebrewMonth:'Tevet',approved:true}]},headers:{'access-control-allow-origin':'*'}});
  const method=req.method(),body=req.postDataBuffer();
  if(method==='POST')calls.push({path:u.pathname,action:u.searchParams.get('action'),body:JSON.parse(body.toString())});
  const real=await worker.fetch(new Request(req.url(),{method,headers:await req.allHeaders(),...(body?{body}:{})}),env);
  return route.fulfill({status:real.status,headers:Object.fromEntries(real.headers.entries()),body:Buffer.from(await real.arrayBuffer())});
 });
 // Sort by stable row identity instead of physical rowid, since Undo reinserts exact original IDs.
 const logicalState=()=>JSON.stringify(['persons','contact_methods','households','household_members','person_groups','person_group_memberships','relationships','meldatho_subscriptions','person_directory_preferences'].map(t=>rows('SELECT * FROM '+t).map(r=>JSON.stringify(r)).sort()));
 const original=logicalState();
 const identify=async()=>{await page.getByLabel('Registered email').fill('p00002@example.test');await page.getByLabel(/(?:CTI|Congregant) passcode/i).fill(env.CONGREGATION_PASSWORD);await page.getByRole('button',{name:'Identify',exact:true}).click();await page.getByText('Identified as Fixture Relative',{exact:true}).waitFor()};
 // Staff enables one Group via real staff UI and authenticated Person identity.
 await page.goto(base+'/admin/groups.html');
 await page.getByRole('combobox',{name:'Group',exact:true}).selectOption('G1');
 await page.getByRole('heading',{name:'Fixture interest',exact:true}).waitFor();
 const policy=page.getByLabel('Allow congregants to join or leave this Group in Edit My Information');
 await policy.waitFor();await policy.check();
 const savePolicy=page.getByRole('button',{name:'Save enrollment setting'});
 assert.equal(await savePolicy.isDisabled(),true);
 await identify();await savePolicy.click();
 await page.getByText('Enrollment setting saved and verified',{exact:true}).waitFor();
 assert.equal(rows("SELECT self_enrollment FROM person_groups WHERE group_id='G1'")[0].self_enrollment,1);
 assert.equal(rows("SELECT changed_by_person_id FROM change_history WHERE source='Groups'")[0].changed_by_person_id,'P00002');
 // Congregant browses private Directory and stages every category in one draft.
 await page.goto(base+'/directory.html');
 await page.getByRole('button',{name:'Sign out'}).waitFor();await page.getByRole('button',{name:'Sign out'}).click();
 await page.getByLabel('Registered email').fill('p00001@example.test');
 await page.getByLabel('Congregation password').fill(env.CONGREGATION_PASSWORD);
 await page.getByRole('button',{name:'Authenticate',exact:true}).click();
 await page.locator('.directory-member').first().waitFor();
 assert.deepEqual((await page.locator('.directory-member h3').allTextContents()).sort(),['Fixture Owner','Fixture Relative']);
 await page.getByRole('button',{name:'Edit My Information'}).click();
 await page.getByRole('heading',{name:'Editing as Fixture Owner'}).waitFor();
 const save=page.getByRole('button',{name:'Save Changes',exact:true});await save.waitFor();
 assert.equal(await save.isDisabled(),true);
 await page.getByLabel('Display name').fill('Accepted Fixture Owner');
 await page.getByLabel('Public biography').fill('Synthetic biography');
 await page.getByLabel('Include me in the Directory').uncheck();
 await page.getByLabel('New contact').fill('978-555-0194');
 await page.locator('form').filter({has:page.getByLabel('New contact')}).locator('select').selectOption('phone');
 await page.getByRole('button',{name:'Add contact',exact:true}).click();
 await page.getByLabel('Street address').fill('42 Fixture Road');
 await page.getByLabel('This is my own separate mailing address',{exact:false}).check();
 const family=page.locator('section').filter({has:page.getByRole('heading',{name:'Family relationships',exact:true})}).last();
 const addRelation=family.locator('form');
 await addRelation.locator('select').nth(0).selectOption('deceased');
 await addRelation.locator('select').nth(1).selectOption('P00004');
 await addRelation.locator('select').nth(2).selectOption('friend');
 await addRelation.getByText('Specific relationship wording (optional)',{exact:true}).click();
 await addRelation.getByLabel('Relationship description (optional)',{exact:true}).fill('Family friend');
 await addRelation.getByLabel('Reciprocal description (optional)',{exact:true}).fill('Friend');
 assert.equal(await addRelation.getByLabel('Receive Meldatho notifications for this relative').isChecked(),true);
 await addRelation.getByRole('button',{name:'Add family relationship',exact:true}).click();
 await page.getByLabel('Fixture interest',{exact:true}).check();
 const bitmap=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=320;c.height=440;const g=c.getContext('2d');g.fillStyle='#2468a0';g.fillRect(0,0,320,440);return c.toDataURL('image/png').split(',')[1]});
 await page.getByLabel('Upload or replace portrait').setInputFiles({name:'synthetic.png',mimeType:'image/png',buffer:Buffer.from(bitmap,'base64')});
 await page.getByAltText('Pending portrait preview').waitFor();
 await page.waitForFunction(()=>{const el=document.querySelector('img[alt="Pending portrait preview"]');return el?.complete&&el.naturalWidth===600&&el.naturalHeight===800});
 assert.equal(calls.filter(c=>c.path==='/directory/me').length,0,'Draft must not write before Save Changes');
 await save.click();await page.getByText('Changes saved',{exact:true}).waitFor();
 await page.getByRole('heading',{name:'Editing as Accepted Fixture Owner'}).waitFor();
 const memberWrites=calls.filter(c=>c.path==='/directory/me');
 assert.deepEqual(memberWrites.map(c=>c.action),['save','portrait']);
 assert.deepEqual(memberWrites[0].body.operations.map(o=>o.kind).sort(),['contact','groups','household','relationships']);
 assert.equal(rows("SELECT display_name FROM persons WHERE person_id='P00001'")[0].display_name,'Accepted Fixture Owner');
 assert.equal(rows("SELECT opted_in FROM person_directory_preferences WHERE person_id='P00001'")[0].opted_in,0);
 assert.equal(rows("SELECT value FROM contact_methods WHERE person_id='P00001' AND method_type='phone'")[0].value,'978-555-0194');
 assert.equal(rows("SELECT h.street_address FROM households h JOIN household_members m USING(household_id) WHERE m.person_id='P00001'")[0].street_address,'42 Fixture Road');
 assert.deepEqual(rows("SELECT person_id FROM household_members WHERE household_id='H1'").map(r=>r.person_id),['P00002']);
 assert.equal(rows("SELECT relationship_type FROM relationships WHERE person_id_1='P00001' AND person_id_2='P00004'")[0].relationship_type,'friend');
 assert.equal(rows("SELECT * FROM meldatho_subscriptions WHERE subscriber_person_id='P00001' AND memorial_person_id='P00004'").length,1);
 assert.equal(rows("SELECT * FROM person_group_memberships WHERE group_id='G1' AND person_id='P00001'").length,1);
 assert.equal(rows("SELECT public_portrait FROM persons WHERE person_id='P00001'")[0].public_portrait,portraitPath);
 assert.ok(files.get(portraitPath)?.length>0);
 assert.deepEqual(remoteWrites,['PUT']);
 assert.equal(rows("SELECT * FROM change_history WHERE source='Directory'").length,1);
 assert.equal(rows("SELECT * FROM change_history WHERE source='Portrait'").length,1);
 assert.equal(rows("SELECT * FROM comm_audit").length,0);
 await page.getByRole('button',{name:'Directory',exact:true}).click();
 await page.getByLabel('Search directory').waitFor();
 assert.deepEqual(await page.locator('.directory-member h3').allTextContents(),['Fixture Relative']);
 const memberLoginCount=calls.filter(c=>c.path==='/person-session'&&c.action===null).length;
 await page.goto(base+'/update-meldatho.html?id=P00004');
 await page.getByText('Editing as Accepted Fixture Owner',{exact:true}).waitFor();
 assert.equal(await page.locator('#person').inputValue(),'P00004');
 assert.equal(await page.getByRole('button',{name:'Sign in',exact:true}).isVisible(),false);
 await page.goto(base+'/subscribe-meldados.html');
 await page.getByText('Editing as Accepted Fixture Owner',{exact:true}).waitFor();
 assert.equal(await page.getByRole('button',{name:'Sign in',exact:true}).isVisible(),false);
 await page.goto(base+'/directory.html');
 await page.getByLabel('Search directory').waitFor();
 assert.equal(calls.filter(c=>c.path==='/person-session'&&c.action===null).length,memberLoginCount,'Directory, Meldatho Update and Notifications reuse one sign-in');
 await page.getByRole('button',{name:'Sign out'}).click();
 await page.getByRole('button',{name:'Authenticate',exact:true}).waitFor();
 await page.goto(base+'/update-meldatho.html?id=P00004');
 await page.getByRole('button',{name:'Sign in',exact:true}).waitFor();
 assert.equal(await page.locator('#editor').isVisible(),false);
 // Staff review and undo both saves, then the policy; existing rows are restored.
 await page.goto(base+'/admin/changes.html');
 await page.getByText('Change history loaded.',{exact:true}).waitFor();await identify();
 const undoEntry=async summary=>{
  const entry=page.locator('article').filter({has:page.getByText(summary,{exact:true})});
  await entry.waitFor();
  page.once('dialog',d=>d.accept());await entry.getByRole('button',{name:'Undo changes',exact:true}).click();
  await entry.getByText('Undone',{exact:true}).waitFor();
 };
 await undoEntry('Portrait updated');
 assert.equal(files.has(portraitPath),false);assert.deepEqual(remoteWrites,['PUT','DELETE']);
 await undoEntry('Directory information updated');
 await undoEntry('Group self-enrollment enabled');
 assert.equal(logicalState(),original,'All logical canonical data restored exactly');
 assert.equal(rows("SELECT COUNT(*) AS n FROM change_history WHERE operation='undo' AND changed_by_person_id='P00002'")[0].n,3);
 assert.equal(rows("SELECT COUNT(*) AS n FROM directory_portrait_recovery")[0].n,0);
 assert.equal(rows('PRAGMA foreign_key_check').length,0);
 assert.deepEqual(errors,[]);
 console.log('PASS integrated browser → actual Worker → isolated SQL: staff enrollment, unified Directory save and portrait, consent/privacy, Changes review and exact identified Undo');
}finally{globalThis.fetch=oldFetch;await browser?.close();server.close();sql.close()}
