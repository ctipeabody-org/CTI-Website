import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
const browser=await chromium.launch({headless:true});
try{
 for(const width of [1440,390]){
  const page=await browser.newPage({viewport:{width,height:900}});
  const item={item_id:'ITM000001',title:'Test photograph',item_type:'photograph',publication_status:'draft',creator_person_id:'P1',caption:null,description:null,date_label:null,provenance:null,transcript:null};
  let bytes,digest,thumbnailWrites=0;
  await page.route('**/v2/history-editor/**',async route=>{
   const req=route.request(),action=new URL(req.url()).pathname.split('/').pop();
   const headers={'access-control-allow-origin':'*','access-control-allow-headers':'authorization,content-type,x-cti-staff-session','access-control-allow-methods':'GET,POST,OPTIONS'};
   if(req.method()==='OPTIONS')return route.fulfill({status:204,headers});
   let data;
   if(action==='workspace')data={name:'Test Person',role:'congregant',archives:[],items:[item]};
   else if(action==='item')data={item,replication_pending:false};
   else if(action==='upload-enhanced'){
    assert.match(req.headers()['content-type'],/multipart\/form-data/);
    data={ticket:'test-enhancement',path:'assets/enhanced/ITM000001-ENH-2.png',sha256:digest,verified:bytes.toString('base64')};
   }else if(action==='upload-enhanced-thumbnail'){
    assert.match(req.headers()['content-type'],/multipart\/form-data/);
    thumbnailWrites++;data={item_id:item.item_id,publication_status:'draft',files:[],replication_pending:false};
   }else throw Error('Unexpected route '+action);
   await route.fulfill({json:data,headers});
  });
  await page.addInitScript(()=>{
   localStorage.setItem('ctiPersonSessionV2','test');
   const original=window.fetch;
   window.fetch=async function(input,init){
    if(String(input).includes('/upload-enhanced-thumbnail')&&init?.body instanceof FormData){
     const file=init.body.get('file'),img=await createImageBitmap(file);
     window.__testThumbnail={width:img.width,height:img.height,type:file.type,ticket:init.body.get('ticket')};img.close();
    }
    return original.call(this,input,init);
   };
  });
  await page.goto('http://127.0.0.1:8765/history-contribute.html');
  const encoded=await page.evaluate(width=>{
   const c=document.createElement('canvas');c.width=width===1440?600:300;c.height=width===1440?300:600;
   const x=c.getContext('2d');x.fillStyle='#8b5522';x.fillRect(0,0,c.width,c.height);return c.toDataURL('image/png').split(',')[1];
  },width);
  bytes=Buffer.from(encoded,'base64');digest=createHash('sha256').update(bytes).digest('hex');
  await page.getByRole('combobox',{name:'My Items'}).selectOption({label:'Test photograph (draft)'});
  await page.getByLabel('Optional enhanced image or PDF').setInputFiles({name:'enhanced.png',mimeType:'image/png',buffer:bytes});
  await page.getByRole('button',{name:'Save Item draft'}).click();
  await page.getByText('Item saved and verified.').waitFor();
  assert.equal(thumbnailWrites,1);
  assert.deepEqual(await page.evaluate(()=>window.__testThumbnail),{width:width===1440?800:600,height:width===1440?600:800,type:'image/jpeg',ticket:'test-enhancement'});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  await page.close();
 }
 console.log('Enhanced upload verified on desktop and mobile with portrait/landscape thumbnails');
}finally{await browser.close()}
