// Public-only regression audit: no credentials, no private database or assets.
import assert from 'node:assert/strict';
import {jpegDimensions} from '../cloudflare/history-file-intake.js';
const api='https://cti-admin-api.congregation-tifereth-israel.workers.dev';
const site='https://ctipeabody-org.github.io/CTI-Website/';
const raw='https://raw.githubusercontent.com/ctipeabody-org/CTI-Website/operational-v2-assets/';
const publicAsset=p=>{
 if(typeof p!=='string'||!p)return null;
 if(p.startsWith(api+'/public/history-asset/assets/')||p.startsWith(raw)||p.startsWith('https://raw.githubusercontent.com/ctipeabody-org/CTI-Website/main/')||p.startsWith(site))return p;
 if(!/^(assets|content)\/[a-zA-Z0-9_./% -]+$/.test(p)||p.includes('..'))throw Error('Unrecognized asset path '+p);
 return (p.startsWith('assets/portraits/')?site:raw)+p.split('/').map(encodeURIComponent).join('/');
};
async function download(url){
 let last;
 for(let i=0;i<3;i++){try{const r=await fetch(url,{signal:AbortSignal.timeout(30000)});if(!r.ok)throw Error('HTTP '+r.status);return Buffer.from(await r.arrayBuffer())}catch(e){last=e;if(i<2)await new Promise(r=>setTimeout(r,500*(i+1)))}}
 throw last;
}
function dimensions(b){
 if(b[0]===255&&b[1]===216&&b[2]===255)return jpegDimensions(b);
 if(b.length>=24&&b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return {width:b.readUInt32BE(16),height:b.readUInt32BE(20)};
 if(['GIF87a','GIF89a'].includes(b.toString('ascii',0,6))&&b.length>=10)return {width:b.readUInt16LE(6),height:b.readUInt16LE(8)};
 if(b.toString('ascii',0,4)==='RIFF'&&b.toString('ascii',8,12)==='WEBP'){
  const chunk=b.toString('ascii',12,16);
  if(chunk==='VP8X'&&b.length>=30)return {width:1+b.readUIntLE(24,3),height:1+b.readUIntLE(27,3)};
  if(chunk==='VP8 '&&b.length>=30&&b[23]===157&&b[24]===1&&b[25]===42)return {width:b.readUInt16LE(26)&0x3fff,height:b.readUInt16LE(28)&0x3fff};
  if(chunk==='VP8L'&&b.length>=25&&b[20]===47){const bits=b.readUInt32LE(21);return {width:1+(bits&0x3fff),height:1+((bits>>>14)&0x3fff)}}
 }
 return null;
}
const data=JSON.parse((await download(api+'/public/history')).toString('utf8'));
const items=new Map(data.items.map(i=>[i.item_id,i])),archives=new Map(data.archives.map(a=>[a.archive_id,a]));
assert.equal(items.size,data.items.length,'duplicate Item IDs');assert.equal(archives.size,data.archives.length,'duplicate Archive IDs');
const membership=new Set(),assigned=new Set();
for(const m of data.memberships){
 assert.ok(items.has(m.item_id)&&archives.has(m.archive_id),'dangling public membership');
 const key=m.archive_id+':'+m.item_id;assert.ok(!membership.has(key),'duplicate Archive membership');membership.add(key);assigned.add(m.item_id);
}
const expected=new Map(),add=(u,thumbnail=false)=>{if(!u)return;expected.set(u,(expected.get(u)||false)||thumbnail)};
for(const i of data.items){
 assert.equal(i.standalone,!assigned.has(i.item_id),'archived Item displayed standalone: '+i.item_id);
 assert.ok(i.files.some(f=>f.role==='original'),'published Item missing original: '+i.item_id);
 assert.ok(i.files.some(f=>f.role==='thumbnail'&&((f.width===800&&f.height===600)||(f.width===600&&f.height===800))),'published Item missing standard thumbnail: '+i.item_id);
 for(const f of i.files)add(publicAsset(f.asset_url||f.github_path),f.role==='thumbnail'&&((f.width===800&&f.height===600)||(f.width===600&&f.height===800)));
}
for(const a of data.archives){
 assert.ok(a.cover_image,'public Archive missing cover: '+a.archive_id);
 if(a.key_item_id)assert.ok(membership.has(a.archive_id+':'+a.key_item_id),'Key Item is not an Archive member');
 if(a.cover_item_id)assert.ok(membership.has(a.archive_id+':'+a.cover_item_id),'Cover Item is not an Archive member');
 add(publicAsset(a.cover_image));
}
const entries=[...expected],failures=[];let images=0,docs=0,standard=0,cursor=0;
async function inspect(){
 for(;;){const n=cursor++;if(n>=entries.length)return;const [url,thumbnail]=entries[n];
  try{const bytes=await download(url);assert.ok(bytes.length>0,'empty file');const dim=dimensions(bytes);
   if(thumbnail){assert.ok(dim,'thumbnail is not a decodable image header');assert.ok((dim.width===800&&dim.height===600)||(dim.width===600&&dim.height===800),'nonstandard thumbnail '+dim.width+'x'+dim.height);standard++}
   if(dim){assert.ok(dim.width>0&&dim.height>0,'invalid image dimensions');images++}
   else if(/\.(jpg|jpeg|png|gif|webp)(\?|$)/i.test(url))throw Error('image signature/dimensions invalid');
   else docs++;
  }catch(e){failures.push(url+' — '+e.message)}
 }
}
await Promise.all(Array.from({length:8},inspect));
console.log(JSON.stringify({public_items:items.size,public_archives:archives.size,timeline_archives:data.archives.filter(a=>a.appear_on_timeline).length,public_memberships:membership.size,unique_assets:entries.length,verified_images:images,verified_documents:docs,verified_standard_thumbnails:standard,failed_assets:failures.length},null,2));
for(const f of failures)console.error(f);
assert.equal(failures.length,0,'public asset verification failed');
