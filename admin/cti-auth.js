/* One Person-bound CTI session. Administration access is determined by the Worker. */
window.CTIAuth=(()=>{
 const base='https://cti-admin-api.congregation-tifereth-israel.workers.dev';
 const key='ctiPersonSessionV2',staffKey='ctiInstitutionalAdminSession';
 const token=()=>localStorage.getItem(key)||'';
 async function api(path,body){
  const r=await fetch(base+path,{method:body?'POST':'GET',headers:{'content-type':'application/json',authorization:'Bearer '+token()},body:body?JSON.stringify(body):undefined});
  const data=await r.json();if(!r.ok){const error=Error(data.error||'Request failed');error.status=r.status;throw error}return data;
 }
 async function login(email,password){
  const r=await CTIPersonSession.authenticate({email,passcode:password});
  const verified=await api('/session');
  if(verified.role!==r.role||verified.email!==r.email)throw Error('Session verification failed. Please sign in again.');
  return r;
 }
 async function logout(){
  if(token()){try{await api('/person-session?action=logout',{})}catch(e){alert(e.message);return}}
  localStorage.removeItem(key);localStorage.removeItem(staffKey);sessionStorage.removeItem(staffKey);location.href='login.html';
 }
 async function requireRole(){
  const previous=token();
  try{
   const r=await api('/session');
   if(r.role==='congregant'){location.replace('../directory.html');throw Error('This account has no staff access');}
   return r;
  }catch(e){
   if(e.message==='This account has no staff access')throw e;
   // A network or server error does not invalidate an otherwise usable session.
   if(e.status!==401&&previous)throw e;
   if(previous===token()){localStorage.removeItem(key);localStorage.removeItem(staffKey);sessionStorage.removeItem(staffKey)}
   location.replace('login.html?next='+encodeURIComponent(location.pathname+location.search)+'&reason='+encodeURIComponent('Please sign in again with your registered email and password.'));
   throw e;
  }
 }
 const loadedWith=token();
 window.addEventListener('storage',e=>{if((e.key===key||e.key===null)&&e.oldValue&&e.oldValue!==e.newValue)location.reload()});
 window.addEventListener('pageshow',e=>{if(e.persisted&&token()!==loadedWith)location.reload()});
 return {api,login,logout,requireRole,token};
})();