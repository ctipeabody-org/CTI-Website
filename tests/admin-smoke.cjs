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
test('obsolete Bulk Editor is retired without removing canonical admin tools',()=>{
 const shell=read('admin/admin-shell.js');
 assert.doesNotMatch(shell,/Bulk Editor|["']review\.html/);
 assert.equal(fs.existsSync(path.join(root,'admin/review.html')),false);
 assert.equal(fs.existsSync(path.join(root,'admin/review.js')),false);
 for(const file of ['contacts.html','groups.html','changes.html','relationship-review.html','database-management.html','database-updates.html'])assert.ok(shell.includes(file),file);
});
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
test('admin calendar editor uses shared engine',()=>{const s=read('admin/schedule.html');assert.match(s,/CTIServiceCalendar\.build/);assert.match(s,/overrides/);assert.match(s,/saveRow\(s,false,save\)/);assert.match(s,/saveRow\(s,true,del\)/);assert.match(s,/CTIAuth\.api\('\/publish'/);assert.match(s,/expectedSha/)});
test('Canonical Person memorial editor uses authenticated API and expected record',()=>{const s=read('admin/person-memorial.js'), page=read('admin/contacts.html');assert.match(s,/CTIAuth\.api\('\/v2\/person-memorial/);assert.match(s,/expected:p,values/);assert.match(page,/CTIAuth\.requireRole\(true\)/);assert.match(page,/person-memorial\.js/)});
test('Friday email preview generates portable absolute links',()=>{
 const src=read('admin/torah-publisher.js');
 const start=src.indexOf('const emailBody=CTITorahMarkdown.render(clean)'),end=src.indexOf('const serviceDate=',start);
 assert.ok(start>=0&&end>start);
 const sandbox={clean:'Fixture',site:'https://ctipeabody-org.github.io/CTI-Website/',CTITorahMarkdown:{render:()=>'<a href="https://bluetallitot-hub.github.io/cti-website/dvar-torah.html?id=fixture">Reader</a><a href="https://rss.com/podcasts/the-blue-thread/123">Podcast</a><a href="../services.html">Services</a>'},escapeHtml:s=>String(s).replace(/&/g,'&amp;').replace(/"/g,'&quot;'),URL};
 const html=vm.runInNewContext(src.slice(start,end)+'\nemailBody;',sandbox);
 assert.ok(html.includes('https://ctipeabody-org.github.io/CTI-Website/dvar-torah.html?id=fixture'));
 assert.ok(html.includes('https://rss.com/podcasts/the-blue-thread/123'));
 assert.ok(html.includes('https://ctipeabody-org.github.io/CTI-Website/services.html'));
 assert.doesNotMatch(html,/href="\.\.\//);
 assert.doesNotMatch(html,/bluetallitot-hub\.github\.io/);
 assert.match(src,/CTIEmailLayout\.render\(article\)/);
});
console.log('Completed',checks,'admin checks;',failures,'failures');process.exitCode=failures?1:0;
