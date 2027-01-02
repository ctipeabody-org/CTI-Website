// Read-only targeted Person review. Candidate matches are not duplicate proofs.
export async function personMaintenance(db){
 const rows=(await db.prepare(`SELECT p.person_id,p.display_name,p.membership_status,p.life_status,
  EXISTS(SELECT 1 FROM contact_methods c WHERE c.person_id=p.person_id AND lower(c.method_type)='email' AND trim(coalesce(c.value,''))<>'') AS has_email,
  (SELECT COUNT(DISTINCT h.household_id) FROM household_members h WHERE h.person_id=p.person_id) AS households,
  EXISTS(SELECT 1 FROM relationships r WHERE r.person_id_1=p.person_id AND r.person_id_2=p.person_id) AS self_relationship
  FROM persons p ORDER BY p.display_name COLLATE NOCASE,p.person_id LIMIT 5001`).all()).results;
 if(!Array.isArray(rows)||rows.length>5000)throw Error('Person review exceeds supported size');
 const safe=p=>({personId:String(p.person_id||''),name:String(p.display_name||''),membership:p.membership_status||null});
 const key=s=>String(s||'').normalize('NFKC').trim().replace(/\s+/g,' ').toLocaleLowerCase('en-US');
 const names=new Map();
 for(const p of rows){const n=key(p.display_name);if(n){if(!names.has(n))names.set(n,[]);names.get(n).push(safe(p))}}
 return {readOnly:true,reviewed:rows.length,duplicateNames:[...names.values()].filter(a=>a.length>1),
  missingEmail:rows.filter(p=>p.membership_status==='Current'&&p.life_status!=='deceased'&&!p.has_email).map(safe),
  invalidIds:rows.filter(p=>!/^P\d{5}$/.test(String(p.person_id||''))).map(safe),
  missingNames:rows.filter(p=>!key(p.display_name)).map(safe),
  multipleHouseholds:rows.filter(p=>Number(p.households)>1).map(safe),
  selfRelationships:rows.filter(p=>p.self_relationship).map(safe)};
}

// Provider evidence remains permanent. This report intentionally cannot clear suppression.
export async function providerAddressReview(db){
 const raw=(await db.prepare(`WITH flagged AS (
  SELECT lower(trim(h.recipient)) AS email,
   MAX(CASE WHEN o.last_event='bounced' THEN 1 ELSE 0 END) AS bounced,
   MAX(CASE WHEN o.last_event='complained' THEN 1 ELSE 0 END) AS complained
  FROM comm_delivery_history h JOIN comm_provider_outcomes o ON o.delivery_id=h.delivery_id
  WHERE o.last_event IN ('bounced','complained') AND trim(coalesce(h.recipient,''))<>''
  GROUP BY lower(trim(h.recipient))
 )
 SELECT f.email,f.bounced,f.complained,p.person_id,p.display_name FROM flagged f
 LEFT JOIN contact_methods c ON lower(c.method_type)='email' AND lower(trim(c.value))=f.email
 LEFT JOIN persons p ON p.person_id=c.person_id
 ORDER BY f.email,p.person_id LIMIT 5001`).all()).results;
 if(!Array.isArray(raw)||raw.length>5000)throw Error('Address review exceeds supported size');
 const map=new Map();
 for(const x of raw){
  if(!map.has(x.email))map.set(x.email,{email:x.email,reason:[x.bounced?'Bounced':'',x.complained?'Complained':''].filter(Boolean).join(' / '),people:[]});
  const item=map.get(x.email);
  if(x.person_id&&!item.people.some(p=>p.personId===x.person_id))item.people.push({personId:x.person_id,name:x.display_name});
 }
 return {readOnly:true,rows:[...map.values()]};
}
