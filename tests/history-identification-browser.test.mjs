import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const browser=await chromium.launch({headless:true,...(process.env.CTI_TEST_CHROMIUM?{executablePath:process.env.CTI_TEST_CHROMIUM,args:['--no-sandbox']}:{})});
try{
 for(const width of [1440,390]){
  const page=await browser.newPage({viewport:{width,height:900}});
  const item={item_id:'ITM000001',title:'Test photograph',item_type:'photograph',publication_status:'draft',creator_person_id:'P1',caption:null,description:null,date_label:null,provenance:null,transcript:null};
  let positions=[{kind:'person',person_id:'P2',display_name:'Known Person',identification_status:'caption_supported',notes:'Source caption',display_order:1},{kind:'unknown',person_id:null,display_name:null,notes:'Unknown',row_label:'',display_order:2}],version='first',saves=0;
  await page.route('**/v2/history-editor/**',async route=>{
   const url=new URL(route.request().url()),action=url.pathname.split('/').pop();
   const headers={'access-control-allow-origin':'*','access-control-allow-headers':'authorization,content-type,x-cti-staff-session','access-control-allow-methods':'GET,POST,OPTIONS'};
   if(route.request().method()==='OPTIONS')return route.fulfill({status:204,headers});
   let data;
   if(action==='workspace')data={name:'Test Person',role:'congregant',archives:[],items:[item]};
   else if(action==='item')data={item};
   else if(action==='identification-persons')data={persons:[{person_id:'P3',display_name:'New Person'}]};
   else if(action==='identifications'){
    if(route.request().method()==='POST'){
     const b=route.request().postDataJSON();assert.equal(b.expected_version,version);
     assert.deepEqual(b.positions.map(p=>p.person_id||null),['P3','P2',null]);
     assert.equal(b.positions[0].identification_status,'confirmed');
     positions=b.positions.map((p,i)=>({...p,display_order:i+1}));version='second';saves++;
    }
    data={positions,version,editable:true};
   }else throw Error('Unexpected route '+action);
   await route.fulfill({json:data,headers});
  });
  await page.addInitScript(()=>localStorage.setItem('ctiPersonSessionV2','test'));
  await page.goto('http://127.0.0.1:8765/history-contribute.html');
  await page.getByRole('combobox',{name:'My Items'}).selectOption({label:'Test photograph (draft)'});
  await page.getByRole('button',{name:'Load identifications'}).click();
  await page.getByLabel('Find Person by name').fill('New');
  await page.getByLabel('Replace Unknown position (optional)').fill('2');
  await page.getByRole('button',{name:'Search Persons'}).click();
  await page.getByRole('button',{name:'New Person',exact:true}).click();
  await page.getByRole('button',{name:'Add Unknown position'}).click();
  await page.locator('.history-identification-position').nth(1).getByRole('button',{name:'Move left'}).click();
  await page.locator('.history-identification-position').first().getByLabel('Identification status').selectOption('confirmed');
  await page.getByRole('button',{name:'Save identifications'}).click();
  await page.getByText('Identifications saved and verified.').waitFor();
  assert.equal(saves,1);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  await page.screenshot({path:'history-editor-identifications-'+width+'.png',fullPage:true});
  await page.close();
 }
 console.log('Identification editor verified on desktop and mobile');
}finally{await browser.close()}
