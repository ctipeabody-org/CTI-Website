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
  let role='rabbi',enabled=false,reject=true;
  const groups=[{group_id:'open-group',name:'Fixture interest',group_type:'static',ordered:0},{group_id:'board',name:'Board',group_type:'static',ordered:1},{group_id:'membership',name:'Membership',group_type:'dynamic',ordered:0}];
  await page.route('**/*',async route=>{
   const u=new URL(route.request().url()),headers={'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,OPTIONS'};
   if(u.origin===base)return route.continue();
   if(route.request().method()==='OPTIONS')return route.fulfill({status:204,headers});
   const respond=(json,status=200)=>route.fulfill({json,status,headers});
   if(u.pathname==='/session')return respond({role});
   if(u.pathname==='/person-session'&&route.request().method()==='GET')return respond({name:'Fixture Staff',email:'staff@example.test'});
   if(u.pathname==='/person-session'){assert.deepEqual(route.request().postDataJSON(),{email:'staff@example.test',passcode:'fixture-passcode'});return respond({token:'identified-fixture',name:'Fixture Staff'})}
   if(u.pathname!=='/groups-editor')return route.abort();
   if(route.request().method()==='POST'){
    const body=route.request().postDataJSON();attempts.push(body);
    if(reject){reject=false;return respond({error:'Synthetic stale policy'},409)}
    assert.equal(role,'rabbi');assert.equal(body.groupId,'open-group');assert.equal(body.expected,enabled);
    enabled=body.enabled;return respond({ok:true,verified:true});
   }
   if(!u.searchParams.has('id'))return respond({groups});
   const group=groups.find(g=>g.group_id===u.searchParams.get('id'));assert.ok(group);
   const eligible=group.group_id==='open-group';
   return respond({group,members:[],people:[],allowDeceased:false,boardAdd:eligible,selfEnrollmentEligible:eligible,selfEnrollmentEnabled:eligible&&enabled});
  });
  await page.goto(base+'/admin/groups.html');
  const checkbox=page.getByLabel('Allow congregants to join or leave this Group in Edit My Information');
  const save=page.getByRole('button',{name:'Save enrollment setting'});
  const identify=async()=>{await page.getByLabel('Registered email').fill('staff@example.test');await page.getByLabel('CTI passcode').fill('fixture-passcode');await page.getByRole('button',{name:'Identify',exact:true}).click();await page.getByText('Identified as Fixture Staff',{exact:true}).waitFor();};
  await checkbox.waitFor();
  assert.equal(await checkbox.isChecked(),false);assert.equal(await save.isDisabled(),true);
  await checkbox.check();assert.equal(await save.isDisabled(),true);await identify();assert.equal(await save.isEnabled(),true);
  assert.equal(attempts.length,0,'Checkbox only stages policy until Save');
  await save.click();await page.getByText('Synthetic stale policy',{exact:true}).waitFor();
  assert.equal(await checkbox.isChecked(),true);assert.equal(await save.isEnabled(),true);
  await save.click();await page.getByText('Enrollment setting saved and verified',{exact:true}).waitFor();
  assert.deepEqual(attempts,[{operation:'self-enrollment',groupId:'open-group',expected:false,enabled:true,personSession:'identified-fixture'},{operation:'self-enrollment',groupId:'open-group',expected:false,enabled:true,personSession:'identified-fixture'}]);
  assert.equal(await checkbox.isChecked(),true);assert.equal(await save.isDisabled(),true);
  await page.reload();await checkbox.waitFor();assert.equal(await checkbox.isChecked(),true);
  await page.getByRole('combobox',{name:'Group',exact:true}).selectOption('board');await page.getByRole('heading',{name:'Board',exact:true}).waitFor();assert.equal(await checkbox.isVisible(),false);
  await page.getByRole('combobox',{name:'Group',exact:true}).selectOption('membership');await page.getByRole('heading',{name:'Membership',exact:true}).waitFor();assert.equal(await checkbox.isVisible(),false);
  await page.getByRole('combobox',{name:'Group',exact:true}).selectOption('open-group');await checkbox.waitFor();await checkbox.uncheck();assert.equal(await save.isDisabled(),false);await page.getByText('Identified as Fixture Staff',{exact:true}).waitFor();await save.click();await page.getByText('Enrollment setting saved and verified',{exact:true}).waitFor();assert.equal(enabled,false);
  role='board';await page.reload();await page.getByRole('heading',{name:'Fixture interest',exact:true}).waitFor();assert.equal(await checkbox.isVisible(),false);
  assert.equal(attempts.length,3);assert.deepEqual(errors,[]);
  console.log('PASS Groups admin: staff-only policy, staged save, failure/retry, persisted readback, protected groups and Board denial');
 }finally{await browser?.close();server.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
