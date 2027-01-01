/* One CTI member identity for Directory, Meldathos, History and staff attribution. */
window.CTIPersonSession=(()=>{
 const base='https://cti-admin-api.congregation-tifereth-israel.workers.dev';
 const key='ctiPersonSessionV2',staffKey='ctiInstitutionalAdminSession';
 const directory=new URL('../directory.html',document.currentScript.src),root=new URL('.',directory);
 const token=()=>localStorage.getItem(key)||'';
 const changed=()=>window.dispatchEvent(new Event('cti:session-changed'));
 const clear=()=>{const had=!!token();localStorage.removeItem(key);localStorage.removeItem(staffKey);sessionStorage.removeItem(staffKey);if(had)changed()};
 async function call(path,body,credential=token()){
  const r=await fetch(base+path,{method:body===undefined?'GET':'POST',headers:{'content-type':'application/json',authorization:'Bearer '+credential},body:body===undefined?undefined:JSON.stringify(body)});
  const data=await r.json();
  if(!r.ok){if(r.status===401&&credential&&credential===token())clear();const e=Error(data.error||'Request failed');e.status=r.status;throw e}
  return data;
 }
 async function authenticate({email,passcode}){
  const previous=token(),r=await call('/person-session',{email:email.trim().toLowerCase(),passcode},'');
  if(!r.token)throw Error('Sign-in could not be verified');
  if(previous&&previous!==r.token)await call('/person-session?action=logout',{},previous);
  localStorage.setItem(key,r.token);
  // Existing staff tools read the same Person token; there is no second session.
  if(r.role&&r.role!=='congregant')localStorage.setItem(staffKey,r.token);else localStorage.removeItem(staffKey);
  sessionStorage.removeItem(staffKey);
  changed();return {...r,token:r.token};
 }
 async function current(){const credential=token();if(!credential)return null;try{const r=await call('/person-session',undefined,credential);return credential===token()?{...r,token:credential}:null}catch(e){if(e.status===401)return null;throw e}}
 async function logout(){const t=token();if(t)await call('/person-session?action=logout',{},t);clear();localStorage.removeItem(staffKey);sessionStorage.removeItem(staffKey)}
 function signIn(){const url=new URL(directory);url.searchParams.set('next',location.pathname+location.search+location.hash);location.assign(url)}
 function returnAfterSignIn(){const next=new URLSearchParams(location.search).get('next');if(!next)return false;try{const u=new URL(next,root);if(u.origin!==root.origin||!u.pathname.startsWith(root.pathname)||u.pathname===directory.pathname||!u.pathname.endsWith('.html'))return false;location.replace(u);return true}catch{return false}}
 return {token,current,authenticate,logout,clear,call,signIn,returnAfterSignIn,key};
})();
