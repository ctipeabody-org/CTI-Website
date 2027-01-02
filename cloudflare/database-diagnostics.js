// Read-only aggregate diagnostics for the canonical CTI D1 database.
// Do not return personal data, raw integrity rows, or SQL error details.
const tables=['persons','contact_methods','relationships','person_groups','person_group_memberships','households','household_members','change_history'];
const checks=[
 ['invalidPersonIds','Permanent Person IDs',"SELECT COUNT(*) AS n FROM persons WHERE person_id IS NULL OR person_id NOT GLOB 'P[0-9][0-9][0-9][0-9][0-9]'"],
 ['missingNames','Missing Person names',"SELECT COUNT(*) AS n FROM persons WHERE trim(coalesce(display_name,''))=''"],
 ['orphanContacts','Contact methods without a Person',"SELECT COUNT(*) AS n FROM contact_methods c LEFT JOIN persons p ON p.person_id=c.person_id WHERE p.person_id IS NULL"],
 ['orphanRelationships','Relationships with missing Persons',"SELECT COUNT(*) AS n FROM relationships r LEFT JOIN persons p1 ON p1.person_id=r.person_id_1 LEFT JOIN persons p2 ON p2.person_id=r.person_id_2 WHERE p1.person_id IS NULL OR p2.person_id IS NULL"],
 ['selfRelationships','Self relationships',"SELECT COUNT(*) AS n FROM relationships WHERE person_id_1=person_id_2"],
 ['orphanGroupMemberships','Group memberships with missing Persons or Groups',"SELECT COUNT(*) AS n FROM person_group_memberships m LEFT JOIN persons p ON p.person_id=m.person_id LEFT JOIN person_groups g ON g.group_id=m.group_id WHERE p.person_id IS NULL OR g.group_id IS NULL"],
 ['orphanHouseholdMembers','Household associations with missing Persons or households',"SELECT COUNT(*) AS n FROM household_members m LEFT JOIN persons p ON p.person_id=m.person_id LEFT JOIN households h ON h.household_id=m.household_id WHERE p.person_id IS NULL OR h.household_id IS NULL"],
 ['multipleHouseholds','Persons associated with multiple households',"SELECT COUNT(*) AS n FROM (SELECT person_id FROM household_members GROUP BY person_id HAVING COUNT(DISTINCT household_id)>1)"],
];
async function count(db,sql){
 const n=(await db.prepare(sql).first())?.n;
 if(!Number.isSafeInteger(n)||n<0)throw Error('Invalid count');
 return n;
}
export async function databaseDiagnostics(db){
 const inventory=await db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all();
 const names=new Set(inventory.results.map(x=>x.name));
 const counts=await Promise.all(tables.map(async table=>{
  if(!names.has(table))return {table,count:null,status:'missing'};
  try{return {table,count:await count(db,'SELECT COUNT(*) AS n FROM '+table),status:'available'}}
  catch{return {table,count:null,status:'unavailable'}}
 }));
 const results=await Promise.all(checks.map(async ([key,label,sql])=>{
  try{const n=await count(db,sql);return {key,label,count:n,status:n?'review':'pass'}}
  catch{return {key,label,count:null,status:'unavailable'}}
 }));
 try{
  const rows=(await db.prepare('PRAGMA foreign_key_check').all()).results;
  results.unshift({key:'foreignKeys',label:'Foreign-key integrity',count:rows.length,status:rows.length?'review':'pass'});
 }catch{results.unshift({key:'foreignKeys',label:'Foreign-key integrity',count:null,status:'unavailable'})}
 try{
  const rows=(await db.prepare('PRAGMA quick_check').all()).results;
  const ok=rows.length===1&&Object.values(rows[0])[0]==='ok';
  results.unshift({key:'quickCheck',label:'SQLite quick check',count:ok?0:null,status:ok?'pass':'review'});
 }catch{results.unshift({key:'quickCheck',label:'SQLite quick check',count:null,status:'unavailable'})}
 return {ok:counts.every(x=>x.status==='available')&&results.every(x=>x.status==='pass'),readOnly:true,counts,checks:results,checkedAt:new Date().toISOString()};
}
