// Functional authorization is derived from canonical, current Group memberships.
export function resolvePermissions(memberships, currentMember=false) {
 const groups=new Set(memberships.map(m=>String(m.name||'').trim().toLowerCase()));
 const positions=memberships.filter(m=>String(m.name||'').trim().toLowerCase()==='board').map(m=>String(m.position||'').trim().toLowerCase());
 const administrator=groups.has('administrators');
 const rabbi=groups.has('rabbis');
 const president=groups.has('president')||groups.has('presidents')||positions.includes('president');
 const secretary=groups.has('secretary')||positions.includes('secretary');
 const board=groups.has('board')||president||secretary;
 return {administrator,rabbi,president,secretary,board,congregant:currentMember,areas:{administration:administrator,torah:rabbi,email:administrator||secretary||president,schedule:administrator||secretary||president,history:administrator||board,meldados:administrator||board}};
}
export async function currentPermissions(db,personId) {
 const person=await db.prepare("SELECT membership_status,life_status FROM persons WHERE person_id=?").bind(personId).first();
 if(!person||person.life_status!=='living')return null;
 const {results}=await db.prepare("SELECT g.name,m.position FROM person_group_memberships m JOIN person_groups g ON g.group_id=m.group_id WHERE m.person_id=? AND (m.start_date IS NULL OR m.start_date<=date('now')) AND (m.end_date IS NULL OR m.end_date>=date('now'))").bind(personId).all();
 return resolvePermissions(results,person.membership_status==='Current');
}

 // Existing shared passwords authenticate only a Person entitled to use them.
export async function authenticatePerson(db,email,password,env,passwordCheck) {
 email=String(email||'').trim().toLowerCase();
 if(email.length>254||!/^\S+@[^\s@]+\.[^\s@]+$/.test(email)||typeof password!=='string'||!password||password.length>256)return null;
 const {results}=await db.prepare("SELECT DISTINCT p.person_id,p.display_name FROM persons p JOIN contact_methods c ON c.person_id=p.person_id WHERE p.life_status='living' AND c.method_type='email' AND lower(c.normalized_value)=?").bind(email).all();
 if(results.length!==1)return null;
 const person=results[0],permissions=await currentPermissions(db,person.person_id);
 if(!permissions)return null;
 const candidates=[
 ['rabbi',permissions.rabbi,env.ADMIN_PASSWORD],
 ['administrator',permissions.administrator,env.PRESIDENT_PASSWORD],
 ['secretary',permissions.secretary||permissions.president,env.SECRETARY_PASSWORD],
 ['board',permissions.board,env.BOARD_PASSWORD],
 ['congregant',permissions.congregant,env.CONGREGATION_PASSWORD]
 ];
 for(const [credential,allowed,secret] of candidates){
  if(allowed&&secret&&await passwordCheck(password,secret))return {personId:person.person_id,name:person.display_name,email,credential,permissions};
 }
 return null;
}
