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
