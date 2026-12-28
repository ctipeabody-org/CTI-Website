import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
const browser=await chromium.launch({headless:true});
try{
 for(const width of [1440,390]){
  const page=await browser.newPage({viewport:{width,height:900}});
  const item={item_id:'ITM000001',title:'Test published photograph',item_type:'photograph',publication_status:'draft',creator_person_id:'P1',caption:null,description:null,date_label:null,provenance:null,transcript:null};
  const record={item_id:item.item_id,title:item.title,caption:null,description:null,date_label:null,transcript:null};
  let proposals=[],role='congregant',bytes,digest,finished=0;
  const headers={'access-control-allow-origin':'*','access-control-allow-headers':'authorization,content-type,x-cti-staff-session','access-control-allow-methods':'GET,POST,OPTIONS'};
  await page.route('**/public/history',r=>r.fulfill({json:{items:[record],archives:[]},headers}));
  await page.route('**/v2/history-editor/**',async r=>{
   const req=r.request(),action=new URL(req.url()).pathname.split('/').pop(),post=req.method()==='POST';
   if(req.method()==='OPTIONS')return r.fulfill({status:204,headers});
   let data;
   if(action==='workspace')data={name:'Test Person',role,archives:[],items:[]};
   else if(action==='proposal-record')data={record};
   else if(action==='proposals'){
    if(post){const b=req.postDataJSON();assert.deepEqual(b.expected_public,record);assert.deepEqual(b.patch,{caption:'A corrected caption'});proposals=[{proposal_id:'p',before:record,patch:b.patch,reason:b.reason,status:'pending',submitted_by:'Test Person',submitted_at:'Today'}];data={proposal_id:'p',status:'pending'}}
    else data={proposals};
   }else if(action==='review-proposal'){
    assert.equal(role,'rabbi');assert.equal(req.postDataJSON().decision,'approve');proposals[0].status='approved';data={verified:true,status:'approved'};
   }else if(action==='upload-recovery')data={uploads:[{ticket:'t',upload_type:'original',title:'Interrupted image',item_id:item.item_id,asset_state:'ready'}]};
   else if(action==='resume-upload')data={ticket:'t',item_id:item.item_id,path:'assets/originals/ITM000001-ORG-1.png',sha256:digest,verified:bytes.toString('base64')};
   else if(action==='upload-thumbnail'){finished++;data={item};}
   else if(action==='item')data={item};
   else throw Error('Unexpected route '+action);
   await r.fulfill({json:data,headers});
  });
  await page.addInitScript(()=>sessionStorage.setItem('ctiHistoryPersonSession','test'));
  await page.goto('http://127.0.0.1:8765/history-contribute.html');
  await page.getByRole('button',{name:'Find published record to correct'}).click();
  await page.getByRole('button',{name:item.title,exact:true}).click();
  await page.getByLabel('Short caption').fill('A corrected caption');
  await page.getByLabel('Reason and supporting evidence').fill('Test evidence');
  await page.getByRole('button',{name:'Submit correction for review'}).click();
  await page.getByText('The public record is unchanged.',{exact:false}).waitFor();
  assert.equal(proposals.length,1);
  assert.equal(await page.getByRole('button',{name:'Approve and apply'}).count(),0);
  role='rabbi';await page.reload();
  await page.getByRole('button',{name:'Review corrections',exact:true}).click();
  page.once('dialog',d=>d.accept());await page.getByRole('button',{name:'Approve and apply'}).click();
  await page.getByText('Correction approved and applied and verified.').waitFor();
  const png=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=200;c.height=300;c.getContext('2d').fillRect(0,0,200,300);return c.toDataURL('image/png').split(',')[1]});
  bytes=Buffer.from(png,'base64');digest=createHash('sha256').update(bytes).digest('hex');
  await page.getByRole('button',{name:'Resume interrupted uploads'}).click();
  await page.getByRole('button',{name:'Resume verified file'}).click();
  await page.getByText('Upload completed and verified.').waitFor();
  assert.equal(finished,1);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  await page.screenshot({path:'history-editor-finalization-'+width+'.png',fullPage:true});await page.close();
 }
 console.log('Correction submission, staff review and upload recovery verified on desktop and mobile');
}finally{await browser.close()}
