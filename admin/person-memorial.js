(async()=>{
if(new URLSearchParams(location.search).get('view')==='directory')return;
const $=id=>document.getElementById(id),status=$('v2Status'),select=$('v2Person'),root=$('v2Fields');
const api=(id,body)=>CTIAuth.api('/v2/person-memorial'+(id?'?id='+encodeURIComponent(id):''),body);
try{const {role}=await CTIAuth.requireRole(true);if(!['rabbi','secretary'].includes(role))return;
const {people}=await api();$('v2Memorial').hidden=false;
select.add(new Option('Choose Person',''));for(const p of people)select.add(new Option(p.display_name+' — '+p.person_id,p.person_id));
async function show(){root.replaceChildren();if(!select.value)return;const id=select.value;try{const {person:p}=await api(id);if(select.value!==id)return;
const form=document.createElement('form');root.append(form);const inputs={};
function field(k,label,type){const l=document.createElement('label');l.textContent=label+' ';const e=document.createElement(type==='textarea'?'textarea':'input');if(type!=='textarea')e.type=type;if(type==='checkbox')e.checked=!!p[k];else e.value=p[k]??'';l.append(e);form.append(l,document.createElement('br'));inputs[k]=e;return e}
field('hebrew_given_name','Hebrew name','text');field('hebrew_death_day','Hebrew death day','number');field('hebrew_death_month','Hebrew death month','text');field('hebrew_death_year','Hebrew death year','number');field('biography','Biography (private)','textarea');field('memorial_active','Active Meldatho','checkbox').disabled=p.life_status!=='deceased';
const save=document.createElement('button');save.textContent='Save Person';form.append(save);
form.onsubmit=async e=>{e.preventDefault();save.disabled=true;try{const values={};for(const [k,x] of Object.entries(inputs))values[k]=x.type==='checkbox'?Number(x.checked):x.type==='number'?(x.value===''?null:Number(x.value)):k==='hebrew_death_month'?(x.value||null):x.value;await api(id,{expected:p,values});status.textContent='Saved in V2';await show()}catch(e){status.textContent=e.message;save.disabled=false}};
}catch(e){status.textContent=e.message}}
select.onchange=show;const id=new URLSearchParams(location.search).get('id');if(id&&people.some(p=>p.person_id===id)){select.value=id;await show()}
}catch(e){status.textContent=e.message}
})();