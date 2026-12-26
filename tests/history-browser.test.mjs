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
  if(width===1440){
   const dimensions=await page.evaluate(async()=>{
    const {historyThumbnail}=await import('/assets/history-thumbnail.js');
    const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 300] /Contents 4 0 R >>','<< /Length 19 >>\nstream\n0 0 100 100 re f\nendstream'];
    let pdf='%PDF-1.4\n',offsets=[0];for(const [i,o] of objects.entries()){offsets.push(pdf.length);pdf+=(i+1)+' 0 obj\n'+o+'\nendobj\n'}
    const xref=pdf.length;pdf+='xref\n0 5\n0000000000 65535 f \n'+offsets.slice(1).map(o=>String(o).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n';
    const blob=await historyThumbnail(new Blob([pdf],{type:'application/pdf'}));
    const img=await createImageBitmap(blob);const result={width:img.width,height:img.height,type:blob.type};img.close();return result;
   });
   assert.deepEqual(dimensions,{width:600,height:800,type:'image/jpeg'});
   const images=await page.evaluate(async()=>{
    const {historyThumbnail}=await import('/assets/history-thumbnail.js');
    const results=[];
    for(const [w,h] of [[300,600],[600,300]]){
     const canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;
     const ctx=canvas.getContext('2d');ctx.fillStyle='#ff0000';ctx.fillRect(0,0,w,h);
     const source=await new Promise(r=>canvas.toBlob(r,'image/png'));
     const thumb=await historyThumbnail(source),image=await createImageBitmap(thumb);
     const check=document.createElement('canvas');check.width=image.width;check.height=image.height;
     const c=check.getContext('2d');c.drawImage(image,0,0);
     const mid=Array.from(c.getImageData(Math.floor(check.width/2),Math.floor(check.height/2),1,1).data);
     const corner=Array.from(c.getImageData(0,0,1,1).data);
     results.push({width:check.width,height:check.height,red:mid[0]>200&&mid[1]<50,padding:corner[1]>200});image.close();
    }return results;
   });
   assert.deepEqual(images,[{width:600,height:800,red:true,padding:true},{width:800,height:600,red:true,padding:true}]);
  }
  await page.screenshot({path:'history-editor-'+width+'.png',fullPage:true});
  await page.close();
 }
}finally{await browser.close()}
