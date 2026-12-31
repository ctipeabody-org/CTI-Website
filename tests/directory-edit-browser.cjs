'use strict';
const {chromium,webkit}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs'),http=require('node:http'),path=require('node:path');
(async()=>{
 const server=http.createServer((req,res)=>{
  const p=path.resolve('.','.'+new URL(req.url,'http://localhost').pathname);
  if(!p.startsWith(process.cwd()+path.sep)||!fs.existsSync(p)||!fs.statSync(p).isFile()){res.writeHead(404);return res.end()}
  res.setHeader('Content-Type',p.endsWith('.js')?'application/javascript':p.endsWith('.html')?'text/html':p.endsWith('.css')?'text/css':'application/octet-stream');res.end(fs.readFileSync(p))
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const base='http://127.0.0.1:'+server.address().port;
 let browser;
 try{
  browser=await ({chromium,webkit})[process.env.CTI_BROWSER||'chromium'].launch();
  const page=await browser.newPage({viewport:{width:1280,height:900}}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  let person={display_name:'Fixture Owner',given_name:'Fixture',family_name:'Owner',hebrew_given_name:'',birth_month:null,birth_day:null,birth_year:null,public_biography:'',public_portrait:null};
  let contacts=[{contact_id:'C1',method_type:'email',value:'fixture@example.invalid'}],groups=[{group_id:'G1',name:'Fixture interest',enrolled:0,protected:0},{group_id:'G2',name:'Staff-managed role',enrolled:1,protected:1}],attempts=[];
  let households=[{household_id:'H1',street_address:'1 Fixture Street',city_state_zip:'Example, MA 00000',review_status:'confirmed',relationship_label:'Head',member_count:2}];
  const consent={opted_in:1},expected=()=>JSON.stringify({person,contacts,consent,households});
  await page.route('**/*',async route=>{
   const u=new URL(route.request().url()),headers={'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,OPTIONS'};
   if(u.origin===base)return route.continue();
   if(route.request().method()==='OPTIONS')return route.fulfill({status:204,headers});
   const respond=(json,status=200)=>route.fulfill({json,status,headers});
   if(u.pathname==='/person-session'&&u.searchParams.get('action')==='logout')return route.fulfill({json:{ok:true},headers});if(u.pathname==='/person-session')return respond({token:'fixture'});
   if(u.pathname==='/directory/people')return respond({people:[{display_name:person.display_name}]});
   if(u.pathname!=='/directory/me')return route.abort();
   const action=u.searchParams.get('action');
   if(action==='portrait')return respond({path:null,revision:null,versions:[],recovery:null});
   if(action==='groups')return respond({groups,expected:JSON.stringify(groups)});
   if(action==='relationships')return respond({relationships:[],people:[],expected:'[]'});
   if(action==='save'){
    const body=route.request().postDataJSON();attempts.push(body);
    if(attempts.length===1)return respond({error:'Synthetic stale-record rejection'},409);
    assert.equal(body.expected,expected());
    person={...person,...body.values};contacts=[...contacts,{contact_id:'C2',method_type:'phone',value:body.operations[0].value}];
    groups=groups.map(g=>({...g,enrolled:body.operations[1].selected.includes(g.group_id)?1:0}));
    const address=body.operations.find(o=>o.kind==='household');
    assert.equal(address.householdId,'H1');assert.equal(address.personalMove,true);
    households=[{household_id:'H-new',street_address:address.street_address,city_state_zip:address.city_state_zip,review_status:'confirmed_by_user',relationship_label:null,member_count:1}];
    return respond({ok:true})
   }
   if(action==='logout')return respond({ok:true});
   return respond({person,contacts,consent,households,expected:expected(),directoryInstalled:true})
  });
  await page.goto(base+'/directory.html');
  await page.getByLabel('Registered email').fill('fixture@example.invalid');
  await page.getByLabel('Congregation password').fill('fixture');
  await page.getByRole('button',{name:'Authenticate'}).click();
  await page.locator('.directory-member').first().waitFor();
  await page.getByRole('button',{name:'Edit My Information'}).click();
  await page.getByRole('heading',{name:'Editing as Fixture Owner'}).waitFor();
  const save=page.getByRole('button',{name:'Save Changes',exact:true});
  await save.waitFor();assert.equal(await save.isDisabled(),true);
  assert.equal(await page.getByLabel('Staff-managed role').isDisabled(),true);
  await page.getByLabel('Display name').fill('Edited Fixture Owner');
  await page.getByLabel('New contact').fill('978-555-0100');
  await page.locator('form').filter({has:page.getByLabel('New contact')}).locator('select').selectOption('phone');
  await page.getByRole('button',{name:'Add contact',exact:true}).click();
  await page.getByLabel('Fixture interest').check();
  assert.equal(await page.getByLabel('Street address').inputValue(),'1 Fixture Street');
  await page.getByLabel('Street address').fill('3 Fixture Street');
  await page.getByLabel('This is my own separate mailing address',{exact:false}).check();
  assert.equal(await save.isEnabled(),true);
  await save.click();
  await page.getByRole('status').filter({hasText:'pending changes retained'}).waitFor();
  assert.equal(await page.getByLabel('Display name').inputValue(),'Edited Fixture Owner');
  assert.equal(await page.getByLabel('Fixture interest').isChecked(),true);
  assert.equal(await page.getByLabel('Street address').inputValue(),'3 Fixture Street');
  assert.equal(await save.isEnabled(),true);
  await save.click();
  await page.getByRole('heading',{name:'Editing as Edited Fixture Owner'}).waitFor();
  await page.getByRole('status').filter({hasText:'Changes saved'}).waitFor();
  assert.deepEqual(attempts[0],attempts[1],'Rejected request retains the same pending draft');
  assert.equal(attempts.length,2);
  assert.equal(attempts[1].operations[0].kind,'contact');
  assert.equal(attempts[1].operations[0].value,'978-555-0100');
  assert.deepEqual(attempts[1].operations[1].selected,['G1','G2']);
  assert.deepEqual(attempts[1].operations[2],{kind:'household',householdId:'H1',street_address:'3 Fixture Street',city_state_zip:'Example, MA 00000',personalMove:true});
  await page.reload();
  await page.locator('.directory-member').first().waitFor();
  await page.getByRole('button',{name:'Edit My Information'}).click();
  await page.getByRole('heading',{name:'Editing as Edited Fixture Owner'}).waitFor();
  await page.getByText('Fixture interest',{exact:true}).waitFor();
  assert.equal(await page.getByLabel('Fixture interest').isChecked(),true);
  assert.equal(await page.getByLabel('Street address').inputValue(),'3 Fixture Street');
  assert.equal(await page.getByRole('button',{name:'Save Changes',exact:true}).isDisabled(),true);
  await page.getByLabel('Display name').fill('Discard this change');
  page.once('dialog',d=>d.accept());
  await page.getByRole('button',{name:'Discard Changes'}).click();
  await page.getByRole('heading',{name:'Editing as Edited Fixture Owner'}).waitFor();
  assert.equal(await page.getByLabel('Display name').inputValue(),'Edited Fixture Owner');
  assert.deepEqual(errors,[]);
  console.log('PASS directory Edit My Information: one draft, rejected save retained, retry, reload and discard');
 }finally{await browser?.close();server.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
