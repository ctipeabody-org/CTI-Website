import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {mkdirSync,readFileSync,existsSync} from 'node:fs';
import {createServer} from 'node:http';
const server=createServer((req,res)=>{
 const p='.'+new URL(req.url,'http://localhost').pathname;
 if(!existsSync(p)){res.writeHead(404).end();return}
 res.setHeader('Content-Type',p.endsWith('.js')?'text/javascript':p.endsWith('.css')?'text/css':p.endsWith('.png')?'image/png':'text/html');
 res.end(readFileSync(p));
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const base='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch();
mkdirSync('history-screenshots',{recursive:true});
const data={archives:[{archive_id:'COL1',title:'Founding records',collection_type:'archive',appear_on_timeline:1,date_label:'1922',cover_item_id:'ID000001',key_item_id:'ID000001'},{archive_id:'COL2',title:'Community album',collection_type:'album',appear_on_timeline:0}],items:[{item_id:'ID000001',title:'Founding document',item_type:'document',standalone:false,files:[]},{item_id:'ID000002',title:'Independent photograph',item_type:'photo',standalone:true,files:[]}],memberships:[{archive_id:'COL1',item_id:'ID000001',display_order:1}]};
data.items[0].files=[{role:'original',github_path:'assets/originals/ITM042001-ORG-1.jpg'},{role:'enhanced',github_path:'assets/enhanced/ITM042001-ENH-1.png'},{role:'thumbnail',github_path:'assets/thumbnails/ITM042001-THM-1.png'}];
data.archives[0].cover_image=data.items[0].files[2].github_path;
data.archives[1].cover_image='assets/portraits/P00061.jpg';
data.items[0].transcript='Founding transcript';
data.items.push({item_id:'ID000003',title:'Second archive document',item_type:'document',standalone:false,transcript:'Second transcript',files:[]});
data.memberships.push({archive_id:'COL1',item_id:'ID000003',display_order:2});
const person={id:'P00061',name:'Example Person',biography:'Public biography fixture'};
data.items[1].files=[{role:'thumbnail',github_path:'assets/thumbnails/ITM000002-THM-1.jpg',asset_url:'https://cti-admin-api.congregation-tifereth-israel.workers.dev/public/history-asset/assets/thumbnails/ITM000002-THM-1.jpg'}];
data.items[0].identifications=[{person_id:person.id,display_name:person.name}];
data.items[1].identifications=[{person_id:person.id,display_name:person.name}];
try{
 for(const width of [1280,390]){
  const page=await browser.newPage({viewport:{width,height:900}});
  let revision='1',downloads=0;
  await page.route('**/public/history?revision=1',r=>r.fulfill({json:{revision},headers:{'access-control-allow-origin':'*'}}));
  await page.route('**/public/history',r=>{downloads++;return r.fulfill({json:data,headers:{'access-control-allow-origin':'*'}})});
  await page.route('**/public/leadership',r=>r.fulfill({json:{leaders:[]},headers:{'access-control-allow-origin':'*'}}));
  await page.route('**/public/history-person?id=P00061',r=>r.fulfill({json:{person,items:data.items},headers:{'access-control-allow-origin':'*'}}));
  for(const [name,query,expected] of [['collections','','Independent photograph'],['timeline','','Founding records'],['archive','?id=COL1','Founding document'],['item','?id=ID000001','Founding document']]){
   await page.goto(base+'/history-'+name+'.html'+query);
   await page.locator('#history-content').getByText(expected,{exact:true}).first().waitFor();
   assert.equal(await page.locator('.history-home-tabs a').count(),4);
   if(name==='timeline'){assert.equal(await page.locator('.history-row').count(),1);assert.equal(await page.locator('.history-thumb').getAttribute('href'),'history-archive.html?id=COL1')}
   if(name==='collections'){assert.equal(await page.locator('.history-card').count(),3);assert.equal(await page.locator('.history-card[href="history-item.html?id=ID000002"] img').getAttribute('src'),data.items[1].files[0].asset_url);for(const a of data.archives){const img=page.locator('.history-card[href="history-archive.html?id='+a.archive_id+'"] img');assert.ok((await img.getAttribute('src')).endsWith(a.cover_image));assert.equal(await img.evaluate(i=>getComputedStyle(i).objectFit),'contain')}}
   if(name==='archive'){
    assert.match(await page.locator('.history-main-image img').getAttribute('src'),/ENH-1\.png$/);
    await page.getByText('Founding transcript',{exact:true}).waitFor();
    await page.getByRole('button',{name:'Next Item'}).click();
    await page.getByText('Second transcript',{exact:true}).waitFor();
    assert.equal(await page.locator('.history-main-image').getAttribute('href'),'history-item.html?id=ID000003');
    assert.equal(await page.locator('.history-thumbnail-strip button').count(),1,'Key Item is not repeated in the thumbnail strip');
     assert.equal(await page.locator('.history-thumbnail-strip button[aria-label="Founding document"]').count(),0);
    assert.equal(await page.locator('.history-thumbnail-strip button[aria-pressed=true]').getAttribute('aria-label'),'Second archive document');
    await page.getByRole('button',{name:'Previous Item'}).click();
    await page.getByText('Founding transcript',{exact:true}).waitFor();
   }
   await page.screenshot({path:'history-screenshots/'+name+'-'+width+'.png',fullPage:true});
  }
  assert.equal(downloads,1,'All four history pages reuse one browser snapshot');
  revision='2';
  await page.reload();
  await page.locator('.history-file').first().waitFor();
  assert.equal(downloads,2,'Changed revision downloads a fresh snapshot');
  await page.locator('.history-file').first().click();
  const viewer=page.locator('.history-photo-viewer');
  await viewer.waitFor({state:'visible'});
  await viewer.locator('img').evaluate(img=>img.decode());
  assert.match(await viewer.locator('img').getAttribute('src'),/ENH-1\.png$/);
  await viewer.getByRole('button',{name:'Next'}).click();
  await viewer.locator('img').evaluate(img=>img.decode());
  assert.match(await viewer.locator('img').getAttribute('src'),/ORG-1\.jpg$/);
  await page.keyboard.press('Escape');
  await viewer.waitFor({state:'hidden'});
  await page.locator('#history-content').getByRole('link',{name:person.name}).click();
  await page.getByText('Public biography fixture',{exact:true}).waitFor();
  await page.getByRole('heading',{name:'Historical Items'}).waitFor();
  await page.getByRole('link',{name:'Independent photograph'}).click();
  await page.locator('#history-content').getByRole('link',{name:person.name}).waitFor();
  assert.match(page.url(),/history-item\.html\?id=ID000002$/);
  const memorial={...person,lifeStatus:'deceased'};
  await page.route('**/public/history-person?id=P00061',r=>r.fulfill({json:{person:memorial,items:data.items},headers:{'access-control-allow-origin':'*'}}));
  await page.route('**/public/meldathos',r=>r.fulfill({json:{people:[{id:person.id,englishName:person.name,hebrewMonth:'Tevet',hebrewDay:5,approved:true,biography:person.biography}]},headers:{'access-control-allow-origin':'*'}}));
  await page.locator('#history-content').getByRole('link',{name:person.name}).click();
  await page.waitForURL('**/meldados.html?**');
  await page.locator('#memorial-detail').getByRole('heading',{name:'Historical Items'}).waitFor();
  await page.locator('#memorial-detail').getByRole('link',{name:'Independent photograph'}).click();
  await page.locator('#history-content').getByRole('link',{name:person.name}).waitFor();
  await page.goto(base+'/meldatho.html?id='+person.id);
  await page.waitForURL('**/meldados.html?**');
  await page.locator('#memorial-detail').getByRole('heading',{name:'Historical Items'}).waitFor();
  await page.close();
 }
}finally{await browser.close();server.close()}

