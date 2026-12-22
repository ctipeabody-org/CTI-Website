(async()=>{'use strict';
const $=id=>document.getElementById(id),form=$('institutional'),keys=['rabbi_email','secretary_email','notifications_email'];
function populate(settings){for(const key of keys)form.elements.namedItem(key).value=settings[key];}
try{
 const session=await CTIAuth.requireRole(true);
 if(!['rabbi','secretary'].includes(session.role))throw Error('Staff access required');
 const result=await CTIAuth.api('/settings/institutional-email');
 populate(result.settings);$('main').hidden=false;$('gate').hidden=true;$('save').disabled=false;
 form.addEventListener('submit',async event=>{
  event.preventDefault();$('save').disabled=true;$('status').textContent='Saving…';
  try{const settings=Object.fromEntries(keys.map(key=>[key,form.elements.namedItem(key).value.trim()]));await CTIAuth.api('/settings/institutional-email',settings);const verified=await CTIAuth.api('/settings/institutional-email');populate(verified.settings);$('status').textContent=keys.every(key=>verified.settings[key]===settings[key])?'Saved and verified.':'Saved, but readback differs. Reload before editing again.';}
  catch(error){$('status').textContent=error.message;}finally{$('save').disabled=false;}
 });
}catch(error){$('gate').textContent=error.message;}
})();
