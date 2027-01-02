'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const read=p=>fs.readFileSync(p,'utf8');
const sandbox={window:{}};for(const p of ['assets/torah-files.js','assets/torah-markdown.js','admin/rabbinical-drive.js'])vm.runInNewContext(read(p),sandbox);
const {CTITorahFiles:F,CTITorahMarkdown:M,CTIRabbinicalDrive:D}=sandbox.window;
let pass=0,fail=0;
function test(name,fn){try{fn();pass++;console.log('PASS '+name)}catch(e){fail++;console.error('FAIL '+name+': '+e.message)}}
const catalog=JSON.parse(read('content/dvar-torah/index.json')).items;
test('Canonical catalog identities and aliases unique',()=>{const ids=catalog.flatMap(r=>[F.key(r),...(r.legacyIds||[])]);assert.equal(new Set(ids).size,ids.length);for(const r of catalog)for(const id of r.legacyIds||[])assert.equal(F.find(catalog,id),r)});
test('Every published Reader exists and is nonempty',()=>{for(const r of catalog.filter(r=>r.status==='published'))assert.ok(read(F.path(r)).trim().length>0,F.path(r))});
test('Reader metadata separated',()=>{for(const r of catalog){const first=read(F.path(r)).trim().split('\n')[0].replace(/^#+\s*/,'').trim();assert.notEqual(first,r.title)}});
test('Shemot published metadata is plain text',()=>{assert.equal(catalog.find(r=>r.year===2027&&r.book===2&&r.portion===1).title,'A Name Worth Remembering')});
test('Legacy additions retired',()=>{assert.equal(JSON.parse(read('content/dvar-additions.json')).items.length,0);assert.doesNotMatch(read('assets/torah-index.js'),/dvar-additions|_addition/);assert.equal(fs.existsSync('admin/dvar-torah.html'),false)});
test('Markdown paragraph and Hebrew preservation',()=>{assert.equal(M.render('שלום **world**\n\nNext paragraph'),'<p>שלום <strong>world</strong></p>\n<p>Next paragraph</p>')});
test('Markdown escapes injected HTML',()=>{assert.doesNotMatch(M.render('<script>alert(1)</script>'),/<script>/)});
const doc=(name,ancestors=[])=>({name,ancestors,mimeType:'application/vnd.google-apps.document'});
test('Drive approved Reader and Email separated',()=>{assert.equal(D.type(doc('ReaderPath APPROVED 2026')),'reader');assert.equal(D.type(doc('EmailPath APPROVED 2026')),'email');assert.equal(D.type(doc('ClearPath APPROVED 2026')),'')});
test('Drive drafts and ambiguous approval rejected',()=>{for(const n of ['ReaderPath DRAFT 2026','ReaderPath UNAPPROVED 2026','ReaderPath NOT APPROVED 2026'])assert.equal(D.type(doc(n)),'',n)});
test('Drive Hebrew year mapping and conflicting years',()=>{assert.equal(D.year(doc('ReaderPath APPROVED',['5787']),'1-11 Vayigash',{5787:2026}),2026);assert.equal(D.year(doc('ReaderPath 2025 2026'),'1-11'),null)});
test('Drive equal-ranked sources require review',()=>{assert.equal(D.choose([doc('ReaderPath APPROVED 2026 A'),doc('ReaderPath APPROVED 2026 B')],'reader',2026,'1-11'),null)});
test('Canonical Miketz 5787 filenames resolve independently',()=>{
 const reader=doc('2026 — Miketz — ReaderPath — Inclusive Without Becoming Indistinguishable — APPROVED',['5787']);
 const email=doc('2026 — Miketz — EmailPath — Inclusive Without Becoming Indistinguishable — APPROVED',['5787']);
 const files=[reader,email,doc('2026 — Miketz — MasterPath — APPROVED',['5787'])];
 assert.equal(D.choose(files,'reader',2026,'1-10 Miketz'),reader);
 assert.equal(D.choose(files,'email',2026,'1-10 Miketz'),email);
 assert.equal(D.choose([reader],'email',2026,'1-10 Miketz'),null);
 assert.equal(D.choose([...files,{...reader,name:'ReaderPath APPROVED 2026.md',mimeType:'text/markdown'}],'reader',2026,'1-10 Miketz'),null);
 for(const name of ['ReaderPath APPROVED backup 2026','EmailPath APPROVED PARTIAL 2026','ReaderPath DRAFT 2026'])assert.equal(D.type(doc(name)),'');
});
test('Canonical inventory derives holiday identity without hardcoded file IDs',()=>{
 const f={...doc('2026 — Rosh Hashanah Day 2 — ReaderPath — Teshuvah — PUBLISHED — CTIWebsite',['5787']),id:'new-source-id'};
 const m=D.describe(f,'holidays','Rosh Hashanah');
 assert.equal(m.category,'holiday');assert.equal(m.occasionLabel,'Rosh Hashanah Day 2');assert.equal(m.hebrewYear,5787);assert.equal(m.title,'Teshuvah');assert.equal(m.fileId,f.id);
 assert.equal(D.describe(f,'holidays','Passover'),null);
 assert.equal(D.describe({...f,ancestors:['5785']},'holidays','Rosh Hashanah'),null);
});
test('Canonical inventory derives weekly book and portion from folder',()=>{
 const f={...doc('2026 — Miketz — ReaderPath — Inclusive Without Becoming Indistinguishable — APPROVED',['5787']),id:'fixture'};
 const m=D.describe(f,'parasha','1-10 Miketz');
 assert.equal(m.book,1);assert.equal(m.portion,10);assert.equal(m.year,2026);assert.equal(m.artifactType,'ReaderPath');
 assert.equal(D.describe(f,'parasha','1-11 Vayigash'),null);
});
test('Unified Rabbi composer uses shared layout and role gate',()=>{const s=read('admin/email.html');assert.match(read('admin/rabbinical-email.html'),/email\.html\?mode=rabbi/);assert.ok(s.includes("session.role!=='rabbi'"));assert.ok(s.includes("CTIEmailLayout.render"));assert.ok(s.includes("rabbi@ctipeabody.org"));assert.ok(!s.includes("readOnly=true"));assert.ok(s.includes("config.rabbiSender"));assert.ok(s.includes("/rabbinical-email-templates"));});
test('Rabbi navigation includes both tools',()=>{assert.match(read('admin/admin-shell.js'),/"Rabbi":\[\["Torah Studio"[^\]]+\],\["Rabbinical Communications"/)});
test('Active Rabbi script DOM IDs exist',()=>{const h=read('admin/torah-studio.html');for(const m of read('admin/torah-publisher.js').matchAll(/\$\('([\w-]+)'\)/g))assert.ok(h.includes('id="'+m[1]+'"'),'Torah Studio missing '+m[1]);const email=read('admin/email.html'),framework=read('templates/email/framework.html');for(const id of ['subject','message','reply-to','recipient-mode','send-email','email-framework'])assert.ok(email.includes('id="'+id+'"'),id);for(const id of ['preview-heading','preview-message','preview-extra','preview-closing'])assert.ok(framework.includes('id="'+id+'"'),id)});
test('Podcast matching uses the numbered episode, not the title',()=>{
 vm.runInNewContext(read('assets/podcast-match.js'),sandbox);
 const P=sandbox.window.CTIPodcast,item={book:1,portion:12,date:'2026-12-25',title:'Blessing Future Generations',year:2026};
 const ep={title:'A Different Title',season:1,episode:12,episodeType:'full',appleUrl:'https://podcasts.apple.com/us/podcast/test/id123?i=456',url:'https://rss.com/podcasts/test/456'};
 assert.equal(P.match(item,[ep]),ep.appleUrl);
 assert.equal(P.match(item,[{...ep,appleUrl:null}]),ep.url);
 assert.equal(P.match(item,[{...ep,appleUrl:null,url:null}]),null);
 assert.equal(P.match(item,[{...ep,season:2}]),null);
 assert.equal(P.match(item,[{...ep,episodeType:'bonus'}]),null);
 assert.equal(P.match(item,[ep,{...ep,url:'https://example.invalid/other'}]),null);
});
test('Eastern winter and summer publication conversion',()=>{
 const src=read('cloudflare/cti-admin-api.js'),start=src.indexOf('const torahNYParts='),end=src.indexOf('const torahServiceFriday=',start);
 assert.ok(start>=0&&end>start);
 const convert=vm.runInNewContext(src.slice(start,end)+'\ntorahNYInstant;');
 assert.equal(convert('2027-01-15','15:00'),'2027-01-15T20:00:00.000Z');
 assert.equal(convert('2027-07-16','15:00'),'2027-07-16T19:00:00.000Z');
 assert.equal(convert('2027-07-16','21:30'),'2027-07-17T01:30:00.000Z');
});
console.log('Rabbi regression: '+pass+' passed, '+fail+' failed');process.exitCode=fail?1:0;

