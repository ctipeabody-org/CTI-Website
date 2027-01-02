import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../cloudflare/cti-admin-api.js';

function fixture(){
 const roles=new Map([['rabbi@example.test',['Administrators','Rabbis']],['admin@example.test',['Administrators']],['author@example.test',['Rabbis']],['member@example.test',[]],['secretary@example.test',['Secretary']]]);
 const kv=new Map();
 const db={prepare(sql){return {bind(...args){return {all:async()=>query(sql,args),first:async()=>({life_status:'living',membership_status:'Current'})}},all:async()=>query(sql,[])}}};
 function query(sql,args){
  if(sql.includes('sqlite_master'))return {results:[]};
  if(sql.includes('contact_methods'))return {results:roles.has(args[0])?[{person_id:args[0],display_name:'Test Person'}]:[]};
  if(sql.includes('JOIN person_groups'))return {results:(roles.get(args[0])||[]).map(name=>({name}))};
  if(sql.includes('SELECT group_id,name,group_type'))return {results:[{group_id:'admin',name:'Administrators',group_type:'static'}]};
  throw Error('Unanticipated query: '+sql);
 }
 const env={SITE_ORIGIN:'https://example.test',CTI_V2_DB:db,CTI_MELDATHO_SUBSCRIPTIONS:{get:async(k,type)=>type==='json'?JSON.parse(kv.get(k)||'null'):kv.get(k),put:async(k,v)=>kv.set(k,v),delete:async k=>kv.delete(k)},ADMIN_PASSWORD:'rabbi-pw',PRESIDENT_PASSWORD:'president-pw',SECRETARY_PASSWORD:'secretary-pw',BOARD_PASSWORD:'board-pw',CONGREGATION_PASSWORD:'member-pw'};
 async function call(path,{body,token,ip='test'}={}){
  const res=await worker.fetch(new Request('https://api.example.test'+path,{method:body===undefined?'GET':'POST',headers:{'CF-Connecting-IP':ip,'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:body===undefined?undefined:JSON.stringify(body)}),env);
  return {status:res.status,data:await res.json()};
 }
 return {call,roles};
}
test('One login opens both Person and staff sessions, and logout closes both',async()=>{
 const {call}=fixture();
 const login=await call('/login',{body:{email:'rabbi@example.test',password:'rabbi-pw'}});
 assert.equal(login.status,200);assert.equal(login.data.role,'rabbi');
 const token=login.data.token;
 assert.equal((await call('/person-session',{token})).data.role,'rabbi');
 assert.equal((await call('/session',{token})).data.role,'rabbi');
 assert.equal((await call('/groups-editor',{token})).status,200);
 assert.equal((await call('/person-session?action=logout',{token,body:{}})).status,200);
 assert.equal((await call('/session',{token})).status,401);
});
test('Legacy password-only login and unrelated role credentials are rejected',async()=>{
 const {call}=fixture();
 assert.equal((await call('/login',{body:{password:'rabbi-pw'}})).status,401);
 assert.equal((await call('/login',{body:{email:'member@example.test',password:'rabbi-pw'}})).status,401);
 const lower=await call('/login',{body:{email:'rabbi@example.test',password:'member-pw'}});
 assert.equal(lower.data.role,'congregant');
 assert.equal((await call('/groups-editor',{token:lower.data.token})).status,403);
});
test('Administrator can access Groups but cannot access Torah Studio',async()=>{
 const {call}=fixture();
 const a=await call('/login',{body:{email:'admin@example.test',password:'president-pw'}});
 assert.equal(a.data.role,'administrator');
 assert.equal((await call('/groups-editor',{token:a.data.token})).status,200);
 assert.equal((await call('/torah/metadata',{token:a.data.token,body:{}})).status,403);
});
test('Rabbi-only author cannot access Groups; revocation invalidates token',async()=>{
 const {call,roles}=fixture();
 const a=await call('/login',{body:{email:'author@example.test',password:'rabbi-pw'}});
 assert.equal(a.data.role,'torah-author');
 assert.equal((await call('/groups-editor',{token:a.data.token})).status,403);
 roles.set('author@example.test',[]);
 assert.equal((await call('/session',{token:a.data.token})).status,401);
});
test('Secretary cannot create or edit authorization groups',async()=>{
 const {call}=fixture();
 const a=await call('/login',{body:{email:'secretary@example.test',password:'secretary-pw'}});
 assert.equal(a.data.role,'secretary');
 assert.equal((await call('/groups-editor',{token:a.data.token,body:{operation:'create',name:'Administrators'}})).status,403);
});

test('Canonical diagnostics require administrator authority and reject writes',async()=>{
 const {call}=fixture();
 assert.equal((await call('/database/diagnostics')).status,401);
 const sec=await call('/login',{body:{email:'secretary@example.test',password:'secretary-pw'}});
 assert.equal((await call('/database/diagnostics',{token:sec.data.token})).status,403);
 const author=await call('/login',{body:{email:'author@example.test',password:'rabbi-pw'}});
 assert.equal((await call('/database/diagnostics',{token:author.data.token})).status,401);
 const rabbi=await call('/login',{body:{email:'rabbi@example.test',password:'rabbi-pw'}});
 assert.equal((await call('/database/diagnostics',{token:rabbi.data.token,body:{}})).status,405);
 const report=await call('/database/diagnostics',{token:rabbi.data.token});assert.equal(report.status,200);assert.equal(report.data.readOnly,true);assert.equal(report.data.ok,false);
});

test('Targeted maintenance and address review are administrator-only and never write',async()=>{
 const {call}=fixture();
 const sec=await call('/login',{body:{email:'secretary@example.test',password:'secretary-pw'}});
 const rabbi=await call('/login',{body:{email:'rabbi@example.test',password:'rabbi-pw'}});
 for(const path of ['/database/person-review','/database/provider-address-review']){
  assert.equal((await call(path)).status,401);
  assert.equal((await call(path,{token:sec.data.token})).status,403);
  assert.equal((await call(path,{token:rabbi.data.token,body:{}})).status,405);
 }
});