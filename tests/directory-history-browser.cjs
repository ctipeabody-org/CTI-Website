'use strict';
const {chromium,webkit}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs'),http=require('node:http'),path=require('node:path');
(async()=>{
 const server=http.createServer((req,res)=>{
  const p=path.resolve('.','.'+new URL(req.url,'http://localhost').pathname);
  if(!p.startsWith(process.cwd()+path.sep)||!fs.existsSync(p)||!fs.statSync(p).isFile()){res.writeHead(404);return res.end()}
  res.setHeader('Content-Type',p.endsWith('.js')?'application/javascript':p.endsWith('.html')?'text/html':p.endsWith('.css')?'text/css':'application/octet-stream');res.end(fs.readFileSync(p));
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const base='http://127.0.0.1:'+server.address().port;let browser;
 try{
  browser=await ({chromium,webkit})[process.env.CTI_BROWSER||'chromium'].launch();
  const page=await browser.newPage({viewport:{width:1200,height:900}}),errors=[],attempts=[];
  page.on('pageerror',e=>errors.push(e.message));
  const common={entity_type:'Person',entity_id:'P00001',operation:'update',changed_by_person_id:'P00001',actor_name:'Fixture Member',changed_by_role:'congregant',changed_at:'2026-12-31T12:00:00Z',source:'Directory',summary:'Directory information updated',undone:0};
  const before={snapshot_version:2,scope:{personId:'P00001'},person:[{person_id:'P00001',display_name:'Previous Name'}],households:[{household_id:'H-example',street_address:'Previous Street'}],contacts:[{contact_id:'C-source',source_id:'Source file',value:'978-555-0101'}]};
  const after={...before,person:[{person_id:'P00001',display_name:'Saved Name'}],households:[{household_id:'H-example',street_address:'Saved Street'}],contacts:[]};
  const directory={...common,change_id:'fixture-directory',before_json:JSON.stringify(before),after_json:JSON.stringify(after)};
  const policy={...common,change_id:'fixture-group',entity_type:'Group',entity_id:'G-example',source:'Groups',changed_by_role:'rabbi',summary:'Group self-enrollment enabled',before_json:'{"self_enrollment":0}',after_json:'{"self_enrollment":1}'};
  const entries=[directory,policy];let reject=true;
  await page.route('**/*',async route=>{
   const u=new URL(route.request().url()),headers={'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,OPTIONS'};
   if(u.origin===base)return route.continue();
   if(route.request().method()==='OPTIONS')return route.fulfill({status:204,headers});
   const respond=(json,status=200)=>route.fulfill({json,status,headers});
   if(u.pathname==='/session')return respond({role:'rabbi'});
   if(u.pathname==='/person-session'){assert.deepEqual(route.request().postDataJSON(),{email:'staff@example.test',passcode:'fixture-passcode'});return respond({token:'identified-fixture',name:'Fixture Staff'})}
   if(u.pathname==='/changes/portrait-recovery')return respond({pending:[]});
   if(u.pathname==='/changes')return respond({entries:entries.filter(e=>!u.searchParams.has('type')||u.searchParams.get('type')===e.entity_type),next:null});
   if(u.pathname==='/changes/undo'){
    const body=route.request().postDataJSON();attempts.push(body);assert.equal(body.personSession,'identified-fixture');
    if(reject){reject=false;return respond({error:'A newer change exists. Nothing restored.'},409)}
    const original=entries.find(e=>e.change_id===body.changeId);assert.ok(original);original.undone=1;
    entries.unshift({...original,change_id:'undo-'+original.change_id,operation:'undo',summary:'Restored',before_json:original.after_json,after_json:original.before_json,undo_of_change_id:original.change_id,undone:0});
    return respond({verified:true});
   }
   return route.abort();
  });
  await page.goto(base+'/admin/changes.html');
  const article=page.locator('article').filter({has:page.getByRole('heading',{name:'Person — P00001',exact:true})}).first();
  await article.waitFor();await article.getByText('View changes',{exact:true}).click();
  await article.getByText('Personal information — display name',{exact:true}).waitFor();
  await article.getByText('Mailing address — H-example — street address',{exact:true}).waitFor();
  await article.getByText('Previous Street',{exact:true}).waitFor();
  await article.getByText('Source file',{exact:false}).waitFor();
  const undo=article.getByRole('button',{name:'Undo changes',exact:true});
  await undo.click();await page.getByText('Identify yourself first.',{exact:true}).waitFor();assert.equal(attempts.length,0);
  await page.getByLabel('Registered email').fill('staff@example.test');await page.getByLabel('Congregant passcode').fill('fixture-passcode');
  await page.getByRole('button',{name:'Identify',exact:true}).click();await page.getByText('Identified as Fixture Staff',{exact:true}).waitFor();
  page.once('dialog',async d=>{assert.match(d.message(),/entire Directory save/);await d.dismiss()});await undo.click();assert.equal(attempts.length,0);
  page.once('dialog',d=>d.accept());await undo.click();await page.getByText('A newer change exists. Nothing restored.',{exact:true}).waitFor();
  page.once('dialog',d=>d.accept());await undo.click();await page.getByText('Undone',{exact:true}).waitFor();
  assert.equal(await page.locator('article').filter({hasText:'Person — P00001'}).getByRole('button',{name:'Undo changes'}).count(),0,'No second Undo or redo');
  await page.getByLabel('Record type').selectOption('Group');await page.getByRole('button',{name:'Apply filters'}).click();
  await page.getByRole('heading',{name:'Group — G-example'}).waitFor();await page.getByRole('heading',{name:'Person — P00001'}).first().waitFor({state:'detached'});
  page.once('dialog',d=>d.accept());await page.getByRole('button',{name:'Undo changes',exact:true}).click();await page.getByText('Undone',{exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Undo changes',exact:true}).count(),0);
  assert.deepEqual(attempts.map(x=>x.changeId),['fixture-directory','fixture-directory','fixture-group']);assert.deepEqual(errors,[]);
  console.log('PASS Changes: readable relational differences, identified staff, cancel, rejection, exact restore, Group filter and no repeat Undo');
 }finally{await browser?.close();server.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
