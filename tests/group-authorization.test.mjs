import test from 'node:test';
import assert from 'node:assert/strict';
import {resolvePermissions,authenticatePerson,rolePermitted,readPersonSession} from '../cloudflare/group-authorization.js';
const groups=(...names)=>names.map(name=>({name}));
test('Administrator does not inherit Torah authorship',()=>{const p=resolvePermissions(groups('Administrators'));assert.equal(p.areas.administration,true);assert.equal(p.areas.torah,false)});
test('Rabbi does not inherit administration',()=>{const p=resolvePermissions(groups('Rabbis'));assert.equal(p.areas.torah,true);assert.equal(p.areas.administration,false)});
test('Current Rabbi can hold both independent memberships',()=>{const p=resolvePermissions(groups('Administrators','Rabbis'));assert.equal(p.areas.torah,true);assert.equal(p.areas.administration,true)});
test('President and Secretary have equivalent functional access',()=>{assert.deepEqual(resolvePermissions(groups('President')).areas,resolvePermissions(groups('Secretary')).areas)});
test('Board positions are recognized without granting administration',()=>{const p=resolvePermissions([{name:'Board',position:'Secretary'}]);assert.equal(p.areas.email,true);assert.equal(p.areas.administration,false);assert.equal(p.areas.torah,false)});
test('Ordinary membership grants no staff areas',()=>{const p=resolvePermissions(groups('Membership'),true);assert.equal(p.congregant,true);assert.ok(Object.values(p.areas).every(v=>!v))});
test('Historical rabbinic leadership does not grant authorship',()=>{assert.equal(resolvePermissions(groups('Rabbinic Leadership')).areas.torah,false)});

test('Historical Presidents group does not confer office',()=>assert.equal(resolvePermissions(groups('Presidents')).president,false));
const env={ADMIN_PASSWORD:'rabbi-secret',PRESIDENT_PASSWORD:'president-secret',SECRETARY_PASSWORD:'secretary-secret',BOARD_PASSWORD:'board-secret',CONGREGATION_PASSWORD:'member-secret'};
const check=async(input,secret)=>input===secret;
function dbFor(memberships,{match=true,current=true}={}){
 return {prepare(sql){return {bind(){return {first:async()=>({membership_status:current?'Current':'Associate',life_status:'living'}),all:async()=>({results:sql.includes('contact_methods')?(match?[{person_id:'p',display_name:'Test Person'}]:[]):memberships})}}}}};
}
const auth=(db,password)=>authenticatePerson(db,'test@example.org',password,env,check);
test('Rabbi with both memberships can sign in with the existing Rabbi password',async()=>assert.equal((await auth(dbFor(groups('Administrators','Rabbis')),env.ADMIN_PASSWORD)).role,'rabbi'));
test('Congregation password cannot elevate Rabbi identity',async()=>assert.equal((await auth(dbFor(groups('Administrators','Rabbis')),env.CONGREGATION_PASSWORD)).role,'congregant'));
test('President password is accepted only for the President or an Administrator',async()=>{
 assert.equal((await auth(dbFor(groups('President')),env.PRESIDENT_PASSWORD)).role,'president');
 assert.equal(await auth(dbFor(groups('Secretary')),env.PRESIDENT_PASSWORD),null);
 assert.equal(await auth(dbFor(groups('President')),env.SECRETARY_PASSWORD),null);
});
test('Administration and Torah areas independently enforced',async()=>{
 const a=await auth(dbFor(groups('Administrators')),env.PRESIDENT_PASSWORD);
 const r=await auth(dbFor(groups('Rabbis')),env.ADMIN_PASSWORD);
 assert.equal(rolePermitted(a.role,'administration'),true);assert.equal(rolePermitted(a.role,'torah'),false);
 assert.equal(rolePermitted(r.role,'administration'),false);assert.equal(rolePermitted(r.role,'torah'),true);
});
test('Unregistered email and an unrelated credential cannot authenticate',async()=>{
 assert.equal(await auth(dbFor([],{match:false}),env.ADMIN_PASSWORD),null);
 assert.equal(await auth(dbFor(groups('Membership')),env.ADMIN_PASSWORD),null);
});
test('Session is invalidated when required Group membership disappears',async()=>{
 const value={version:3,personId:'p',email:'test@example.org',credential:'rabbi',role:'rabbi'};
 const kv={get:async()=>value},token='a'.repeat(72);
 assert.equal((await readPersonSession(dbFor(groups('Rabbis','Administrators')),kv,token)).role,'rabbi');
 assert.equal(await readPersonSession(dbFor(groups('Rabbis')),kv,token),null);
 assert.equal(await readPersonSession(dbFor(groups('Rabbis','Administrators'),{match:false}),kv,token),null);
});
