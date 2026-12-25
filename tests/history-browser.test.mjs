import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const browser=await chromium.launch({headless:true});
try{
 for(const width of [1440,390]){
  const page=await browser.newPage({viewport:{width,height:900}});
  await page.route('**/v2/history-editor/workspace',r=>r.fulfill({json:{name:'Test Person',archives:[],items:[]},headers:{'access-control-allow-origin':'*'}}));
  await page.route('**/person-session',r=>r.fulfill({json:{token:'test',name:'Test Person'},headers:{'access-control-allow-origin':'*'}}));
  await page.addInitScript(()=>sessionStorage.setItem('ctiHistoryPersonSession','test'));
  await page.goto('http://127.0.0.1:8765/history-contribute.html');
  await page.locator('#new-item').waitFor({state:'visible'});
  await page.locator('#new-item').click();
  const metrics=await page.locator('#history-edit-panel input').first().evaluate(e=>({font:parseFloat(getComputedStyle(e).fontSize),height:e.getBoundingClientRect().height,overflow:document.documentElement.scrollWidth>innerWidth}));
  assert.ok(metrics.font>=18,JSON.stringify(metrics));assert.ok(metrics.height>=48);assert.equal(metrics.overflow,false);
  await page.screenshot({path:'history-editor-'+width+'.png',fullPage:true});
  await page.close();
 }
}finally{await browser.close()}
