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
  const page=await browser.newPage({viewport:{width:1200,height:900}}),errors=[],uploads=[],saves=[];
  page.on('pageerror',e=>errors.push(e.message));
  let person={display_name:'Fixture Owner',given_name:'Fixture',family_name:'Owner',hebrew_given_name:'',birth_month:null,birth_day:null,birth_year:null,public_biography:'',public_portrait:'assets/portraits/P00001.jpg'};
  const contacts=[],consent={opted_in:1},households=[],revision='initial-revision';let currentRevision=revision,recovery=null,recoveries=0,priorPreview=null,archived=[];
  const expected=()=>JSON.stringify({person,contacts,consent,households});
  await page.route('**/*',async route=>{
   const u=new URL(route.request().url()),headers={'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,OPTIONS'};
   if(u.origin===base)return route.continue();
   if(route.request().method()==='OPTIONS')return route.fulfill({status:204,headers});
   const respond=(json,status=200)=>route.fulfill({json,status,headers});
   if(u.pathname==='/person-session'&&u.searchParams.get('action')==='logout')return route.fulfill({json:{ok:true},headers});if(u.pathname==='/person-session')return respond({token:'fixture'});
   if(u.pathname==='/directory/people')return respond({people:[{display_name:person.display_name}]});
   if(u.pathname!=='/directory/me')return route.abort();
   const action=u.searchParams.get('action');
   if(action==='groups')return respond({groups:[],expected:'[]'});
   if(action==='relationships')return respond({relationships:[],people:[],expected:'[]'});
   if(action==='save'){const b=route.request().postDataJSON();saves.push(b);assert.equal(b.expected,expected());person={...person,...b.values};return respond({ok:true})}
   if(action==='portrait-recover'){recoveries++;assert.ok(recovery);recovery=null;return respond({ok:true,recovered:true})}
   if(action==='portrait'){
    if(route.request().method()==='GET'){
     if(u.searchParams.has('version'))return respond({photo:priorPreview});
     return respond({path:person.public_portrait,revision:currentRevision,versions:archived,recovery});
    }
    const b=route.request().postDataJSON();uploads.push(b);assert.equal(b.expected,person.public_portrait);assert.equal(b.expectedRevision,currentRevision);
    if(uploads.length===1){priorPreview=b.photo;recovery={state:'recovery_required',canRecover:true};return respond({error:'Synthetic recovery required'},409)}
    if(uploads.length===2){assert.equal(b.photo,priorPreview);currentRevision='new-revision';archived=[{filename:'P00001-v001.jpg',version_number:1,archived_at:'2026-12-31T00:00:00Z'}];return respond({ok:true,verified:true,revision:currentRevision})}
    assert.equal(b.restoreVersion,'P00001-v001.jpg');assert.equal(b.photo,undefined);currentRevision='restored-revision';return respond({ok:true,verified:true,revision:currentRevision});
   }
   return respond({person,contacts,consent,households,expected:expected(),directoryInstalled:true});
  });
  await page.goto(base+'/directory.html');
  await page.getByLabel('Registered email').fill('fixture@example.invalid');
  await page.getByLabel('Congregation password').fill('fixture');
  await page.getByRole('button',{name:'Authenticate'}).click();
  await page.locator('.directory-member').first().waitFor();
  await page.getByRole('button',{name:'Edit My Information'}).click();
  await page.getByRole('heading',{name:'Editing as Fixture Owner'}).waitFor();
  const save=page.getByRole('button',{name:'Save Changes',exact:true});
  await save.waitFor();
  const bitmap=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=320;c.height=440;const g=c.getContext('2d');g.fillStyle='#2468a0';g.fillRect(0,0,320,440);return c.toDataURL('image/png').split(',')[1]});
  await page.getByLabel('Upload or replace portrait').setInputFiles({name:'synthetic.png',mimeType:'image/png',buffer:Buffer.from(bitmap,'base64')});
  const preview=page.getByAltText('Pending portrait preview');
  await preview.waitFor();
  await page.waitForFunction(()=>{const el=document.querySelector('img[alt="Pending portrait preview"]');return el?.complete&&el.naturalWidth===600&&el.naturalHeight===800});
  assert.equal(await save.isEnabled(),true);
  await page.getByLabel('Display name').fill('Edited Fixture Owner');
  await save.click();await page.getByRole('status').filter({hasText:'Personal changes saved. Portrait upload failed'}).waitFor();
  await page.getByRole('heading',{name:'Editing as Edited Fixture Owner'}).waitFor();
  assert.equal(uploads.length,1);assert.equal(saves.length,1);assert.equal(await preview.isVisible(),true);
  assert.equal(await save.isDisabled(),true,'Recovery must precede a retry');
  const recover=page.getByRole('button',{name:'Recover portrait',exact:true});
  page.once('dialog',d=>d.accept());await recover.click();
  await page.getByRole('status').filter({hasText:'Previous portrait recovered'}).waitFor();
  assert.equal(recoveries,1);assert.equal(await preview.isVisible(),true);assert.equal(await save.isEnabled(),true);
  await save.click();await page.getByRole('status').filter({hasText:'Changes saved'}).waitFor();
  assert.equal(uploads.length,2);assert.equal(saves.length,1,'Relational save must not be repeated');
  assert.equal(uploads[0].expectedRevision,revision);assert.deepEqual(uploads[0],uploads[1]);
  const select=page.getByRole('combobox',{name:'Restore an earlier portrait'});
  await select.selectOption('P00001-v001.jpg');await preview.waitFor();
  await page.waitForFunction(()=>document.querySelector('[data-save-all]')?.disabled===false);
  await save.click();await page.getByRole('status').filter({hasText:'Changes saved'}).waitFor();
  assert.equal(uploads.length,3);assert.equal(uploads[2].expectedRevision,'new-revision');assert.equal(saves.length,1);
  assert.deepEqual(errors,[]);
  console.log('PASS normalized portrait preview, single relational save, recovery, retry, private restore and revision');
 }finally{await browser?.close();server.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
