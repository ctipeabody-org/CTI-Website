import assert from 'node:assert/strict';
import fs from 'node:fs';
const source=fs.readFileSync('cloudflare/cti-admin-api.js','utf8');
const worker=(await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'))).default;
const config=JSON.parse(fs.readFileSync('cloudflare/wrangler.jsonc','utf8'));
const env={...config.vars};
let reads=0;
env.CTI_TORAH_QUEUE={async list(){reads++;return {keys:[],list_complete:true}}};
globalThis.fetch=async()=>{throw Error('Unexpected external network access')};
const tasks=[];
const ctx={waitUntil(p){tasks.push(p)}};
await worker.scheduled({},env,ctx);
await Promise.all(tasks);
assert.equal(reads,1,'Reader queue should be checked independently of email');
assert.equal(tasks.length,1,'Email reminders must remain disabled');
assert.ok(config.triggers.crons.includes('*/5 * * * *'));
const response=await worker.fetch(new Request('https://test.invalid/health'),env);
assert.equal(response.status,200);
assert.equal((await response.json()).ok,true);
const denied=await worker.fetch(new Request('https://test.invalid/session'),env);
assert.equal(denied.status,401);
const cors=await worker.fetch(new Request('https://test.invalid/subscriptions/request',{method:'OPTIONS',headers:{Origin:new URL(env.SITE_ORIGIN).origin}}),env);
assert.equal(cors.status,204);
assert.equal(cors.headers.get('access-control-allow-origin'),new URL(env.SITE_ORIGIN).origin);
console.log('PASS isolated scheduler, email isolation, health, anonymous session denial and CORS');

const id='torah-1-11-2026', readerPath='content/dvar-torah/fixture.md', indexPath='content/dvar-torah/index.json';
const key='reader:'+id;
const queue=new Map();
const files=new Map([[indexPath,{sha:'index-sha',text:JSON.stringify({items:[{book:1,portion:11,year:2026,name:'Vayigash',status:'pending',podcast:'https://example.invalid/episode'}]})}]]);
const writes=[];
env.GITHUB_TOKEN='fixture-only';
env.CTI_TORAH_QUEUE={async list(){return {keys:[...queue.keys()].map(name=>({name})),list_complete:true}},async get(k){return queue.has(k)?JSON.parse(queue.get(k)):null},async put(k,v){queue.set(k,v)}};
globalThis.fetch=async(url,opts={})=>{
 const prefix='https://api.github.com/repos/'+env.GITHUB_REPOSITORY+'/contents/';
 assert.ok(String(url).startsWith(prefix),'Unexpected external request');
 const p=String(url).slice(prefix.length),old=files.get(p);
 if(opts.method==='PUT'){const body=JSON.parse(opts.body);assert.equal(body.sha,old?.sha);files.set(p,{sha:'new-'+writes.length,text:Buffer.from(body.content,'base64').toString()});writes.push(p);return Response.json({ok:true})}
 return old?Response.json({sha:old.sha,content:Buffer.from(old.text).toString('base64')}):Response.json({message:'Not found'},{status:404});
};
const item={recordId:id,sourcePath:readerPath,sourceSha:'unpublished',content:'# Fixture Reader',revision:'r1',status:'pending',releaseAt:new Date(Date.now()+3600000).toISOString()};
async function tick(){tasks.length=0;await worker.scheduled({},env,ctx);await Promise.all(tasks)}
queue.set(key,JSON.stringify(item));await tick();assert.equal(writes.length,0,'Future Reader must not publish');
queue.set(key,JSON.stringify({...item,releaseAt:new Date(Date.now()-60000).toISOString()}));await tick();
assert.deepEqual(writes,[readerPath,indexPath]);assert.equal(files.get(readerPath).text,item.content);
assert.equal(JSON.parse(queue.get(key)).status,'published');
assert.equal(JSON.parse(files.get(indexPath).text).items[0].podcast,'https://example.invalid/episode');
await tick();assert.equal(writes.length,2,'Published Reader must not publish again');
console.log('PASS future release protection, due Reader publication, podcast preservation and repeat execution');
