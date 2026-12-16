/* CTI admin smoke and calendar contract tests. No external dependencies. */
'use strict';
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..'),read=p=>fs.readFileSync(path.join(root,p),'utf8');
const pages=fs.readdirSync(path.join(root,'admin')).filter(p=>p.endsWith('.html')).sort().map(p=>'admin/'+p);
let checks=0,failures=0;function test(name,fn){try{fn();checks++;console.log('PASS',name)}catch(e){failures++;console.error('FAIL',name,e.message)}}
for(const p of pages){
 test(p+' has valid local script references',()=>{
  const html=read(p);
  assert.match(html,/<!doctype html>/i);
  assert.doesNotMatch(html,/<script[^>]*<script/i,'nested script tag');
  for(const match of html.matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["']/gi)){
   const src=match[1].split('?')[0];if(/^(https?:)?\/\//.test(src))continue;
   assert.ok(fs.existsSync(path.resolve(root,path.dirname(p),src)),p+' missing '+src);
  }
 });
}
test('service calendar engine loads',()=>{
 const sandbox={window:{},Intl,Date};vm.runInNewContext(read('assets/service-calendar.js'),sandbox);
 assert.equal(typeof sandbox.window.CTIServiceCalendar.build,'function');
 const build=sandbox.window.CTIServiceCalendar.build;
 const opts={from:'2027-09-01',until:'2027-11-01'};
 const base=build({services:[]},opts);
 assert.ok(base.some(s=>s.description==='Monthly Shabbat Service'));
 assert.ok(base.some(s=>s.description.includes('Rosh Hashanah')));
 const monthly=base.find(s=>s.description==='Monthly Shabbat Service');
 const changed=build({services:[],overrides:[{id:monthly.id,date:'2027-10-29',time:'8:00 PM',location:'Zoom only',description:monthly.description}]},opts);
 assert.equal(changed.find(s=>s.id===monthly.id).date,'2027-10-29');
 assert.equal(changed.find(s=>s.id===monthly.id).location,'Zoom only');
 assert.equal(changed.filter(s=>s.id===monthly.id).length,1);
 const cancelled=build({services:[],overrides:[{id:monthly.id,cancelled:true}]},opts);
 assert.ok(!cancelled.some(s=>s.id===monthly.id));
});
test('admin calendar editor uses shared engine',()=>{const s=read('admin/schedule.html');assert.match(s,/CTIServiceCalendar\.build/);assert.match(s,/overrides/);assert.match(s,/Download Newsletter Schedule/);assert.match(s,/CTIAuth\.api\('\/publish'/);assert.match(s,/expectedSha/)});
test('Meldados editor uses authenticated API',()=>{const s=read('admin/meldados-editor.js');assert.match(s,/CTIAuth\.api/);assert.match(s,/expectedSha/)});
test('Friday email preview generates portable absolute links',()=>{
 const src=read('admin/torah-publisher.js');
 const start=src.indexOf('function updatePreviews(){'),end=src.indexOf("$('openEmailWindow').addEventListener",start);
 assert.ok(start>=0&&end>start);
 const fields={reader:{value:'# Fixture'},email:{value:'Fixture'},scheduleDate:{value:'2026-12-18'},scheduleStatus:{textContent:'Friday services scheduled'},readerPreview:{},emailPreview:{}};
 const sandbox={source:{title:'Fixture'},$:id=>fields[id],CTITorahMarkdown:{render:()=>'<a href="https://bluetallitot-hub.github.io/cti-website/dvar-torah.html?id=fixture">Reader</a><a href="https://rss.com/podcasts/the-blue-thread/123">Podcast</a><a href="../services.html">Services</a>'},escapeHtml:s=>String(s).replace(/&/g,'&amp;').replace(/"/g,'&quot;'),URL,location:{href:'https://ctipeabody-org.github.io/CTI-Website/admin/torah-studio.html'},currentEmailHtml:''};
 vm.runInNewContext(src.slice(start,end)+'\\nupdatePreviews();',sandbox);
 const html=fields.emailPreview.srcdoc;
 assert.ok(html.includes('https://ctipeabody-org.github.io/CTI-Website/dvar-torah.html?id=fixture'));
 assert.ok(html.includes('https://rss.com/podcasts/the-blue-thread/123'));
 assert.ok(html.includes('https://ctipeabody-org.github.io/CTI-Website/services.html'));
 assert.doesNotMatch(html,/href="\.\.\//);
 assert.doesNotMatch(html,/bluetallitot-hub\.github\.io/);
});
console.log('Completed',checks,'admin checks;',failures,'failures');process.exitCode=failures?1:0;
