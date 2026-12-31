// Canonical Directory audit and atomic reversal. Audit only the Person's
// editable fields and touched relational scopes, retaining complete D1 rows.
const editable=['display_name','given_name','family_name','hebrew_given_name','birth_month','birth_day','birth_year','public_biography'];
const qid=s=>'"'+String(s).replaceAll('"','""')+'"';
const lit=s=>"'"+String(s).replaceAll("'","''")+"'";
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const guard=condition=>"SELECT CASE WHEN "+condition+" THEN 1 ELSE abs(-9223372036854775808) END";
const owner=id=>typeof id==='string'&&/^P[0-9]+$/.test(id);
const normalizeIds=ids=>[...new Set(ids)].sort();

export function directoryScope(id,{consent=false,contacts=false,relationships=false,householdIds=[],groupIds=[],relatedIds=[],familyIds=[],privacyVersion}={}){
 if(!owner(id)||[householdIds,groupIds,relatedIds,familyIds].some(a=>!Array.isArray(a)||a.length>100||a.some(v=>typeof v!=='string'||!v||v.length>150)))throw Error('Invalid history scope');
 return {personId:id,consent:!!consent,contacts:!!contacts,relationships:!!relationships,householdIds:normalizeIds(householdIds),groupIds:normalizeIds(groupIds),relatedIds:normalizeIds(relatedIds),...(familyIds.length?{familyIds:normalizeIds(familyIds)}:{}),...(privacyVersion===1?{privacyVersion:1}:{})};
}
const tableSpecs=scope=>{
 const id=scope.personId,households=JSON.stringify(scope.householdIds),groups=JSON.stringify(scope.groupIds),related=JSON.stringify(scope.relatedIds);
 const specs=[{key:'person',table:'persons',keys:['person_id'],columns:['person_id','life_status','membership_status',...editable],where:'person_id=?',args:[id],person:true}];
 if(scope.familyIds?.length)specs.push({key:'familyPersons',table:'persons',keys:['person_id'],where:'person_id IN (SELECT value FROM json_each(?))',args:[JSON.stringify(scope.familyIds)]});
 if(scope.consent)specs.push({key:'consent',table:'person_directory_preferences',keys:['person_id'],where:'person_id=?',args:[id]});
 if(scope.contacts)specs.push({key:'contacts',table:'contact_methods',keys:['contact_id'],where:'person_id=?',args:[id]});
 if(scope.householdIds.length){
  specs.push({key:'households',table:'households',keys:['household_id'],where:'household_id IN (SELECT value FROM json_each(?))',args:[households]});
  specs.push({key:'householdMembers',table:'household_members',keys:['household_id','person_id'],where:'household_id IN (SELECT value FROM json_each(?)) OR person_id=?',args:[households,id]});
 }
 if(scope.groupIds.length){
  specs.push({key:'groupPolicies',table:'person_groups',keys:['group_id'],where:'group_id IN (SELECT value FROM json_each(?))',args:[groups],readOnly:true});
  specs.push({key:'memberships',table:'person_group_memberships',keys:['group_id','person_id'],where:'person_id=? AND group_id IN (SELECT value FROM json_each(?))',args:[id,groups]});
 }
 if(scope.relationships){
  specs.push({key:'relationships',table:'relationships',keys:['relationship_id'],where:'person_id_1=? OR person_id_2=?',args:[id,id]});
  specs.push({key:'notifications',table:'meldatho_subscriptions',keys:['subscriber_person_id','memorial_person_id'],where:'subscriber_person_id=?',args:[id]});
  if(scope.relatedIds.length)specs.push({key:'relatedPeople',table:'persons',keys:['person_id'],columns:['person_id','life_status','membership_status'],where:'person_id IN (SELECT value FROM json_each(?))',args:[related],readOnly:true});
 }
 return specs;
};
async function snapshotPlan(db,scope){
 const specs=tableSpecs(scope),parts=["'snapshot_version',2","'scope',json(?)"],args=[JSON.stringify(scope)];
 for(const sp of specs){
  // Use the actual schema to retain source IDs, review status, timestamps and
  // future scalar metadata. A schema change later makes old Undo fail closed.
  if(!sp.columns){const r=(await db.prepare('PRAGMA table_info('+qid(sp.table)+')').all()).results;if(!r.length||r.some(c=>String(c.type||'').toUpperCase()==='BLOB'))throw Error('Unsupported history schema');sp.columns=r.map(c=>c.name)}
  if(sp.keys.some(k=>!sp.columns.includes(k)))throw Error('History key missing');
  const cols=sp.columns.map(qid).join(','),row=sp.columns.map(c=>lit(c)+','+qid(c)).join(',');
  parts.push(lit(sp.key)+",json((SELECT json_group_array(json_object("+row+")) FROM (SELECT "+cols+" FROM "+qid(sp.table)+" WHERE "+sp.where+" ORDER BY "+sp.keys.map(qid).join(',')+")))");
  args.push(...sp.args);
 }
 return {specs,expression:"json_object("+parts.join(',')+")",args};
}
export async function directoryAuditStatements(db,scope,id){
 const plan=await snapshotPlan(db,scope),changeId=crypto.randomUUID(),expr=plan.expression;
 return {changeId,start:db.prepare("INSERT INTO change_history(change_id,entity_type,entity_id,operation,changed_by_person_id,changed_by_role,source,before_json,after_json,summary) VALUES(?,'Person',?,'update',?,'congregant','Directory',"+expr+",'{}','Directory information updated')").bind(changeId,id,id,...plan.args),
 finish:[db.prepare('UPDATE change_history SET after_json='+expr+' WHERE change_id=?').bind(...plan.args,changeId),db.prepare('DELETE FROM change_history WHERE change_id=? AND before_json=after_json').bind(changeId)]};
}
function readAuditedSnapshot(value,id){
 const parsed=JSON.parse(value);
 if(!parsed||parsed.snapshot_version!==2||!parsed.scope||parsed.scope.personId!==id)throw Error('Unsupported Directory history');
 const normalized=directoryScope(id,parsed.scope);
 if(!same(normalized,parsed.scope))throw Error('Invalid Directory history scope');
 return parsed;
}
const rowKey=(sp,row)=>JSON.stringify(sp.keys.map(k=>row[k]));
function snapshotRows(snapshot,sp){
 const rows=snapshot[sp.key];if(!Array.isArray(rows))throw Error('Incomplete history snapshot');
 const map=new Map();
 for(const row of rows){
  if(!row||Object.keys(row).length!==sp.columns.length||sp.columns.some(c=>!Object.hasOwn(row,c))||sp.columns.some(c=>row[c]!==null&&!['string','number'].includes(typeof row[c])))throw Error('History schema changed; office review required');
  const key=rowKey(sp,row);if(sp.keys.some(k=>row[k]===null)||map.has(key))throw Error('Invalid history record identity');map.set(key,row);
 }
 return map;
}
const rowWhere=sp=>sp.keys.map(k=>qid(k)+' IS ?').join(' AND ');
const remove=(db,sp,row)=>db.prepare('DELETE FROM '+qid(sp.table)+' WHERE '+rowWhere(sp)).bind(...sp.keys.map(k=>row[k]));
const insert=(db,sp,row)=>db.prepare('INSERT INTO '+qid(sp.table)+' ('+sp.columns.map(qid).join(',')+') VALUES ('+sp.columns.map(()=>'?').join(',')+')').bind(...sp.columns.map(c=>row[c]));
const update=(db,sp,target,current,cols)=>db.prepare('UPDATE '+qid(sp.table)+' SET '+cols.map(c=>qid(c)+'=?').join(',')+' WHERE '+rowWhere(sp)).bind(...cols.map(c=>target[c]),...sp.keys.map(k=>current[k]));
const activeNewer="NOT EXISTS(SELECT 1 FROM change_history h WHERE h.entity_type=? AND h.entity_id=? AND h.source=? AND h.operation='update' AND h.rowid>(SELECT rowid FROM change_history WHERE change_id=?) AND NOT EXISTS(SELECT 1 FROM change_history u WHERE u.undo_of_change_id=h.change_id))";
const notUndone="NOT EXISTS(SELECT 1 FROM change_history WHERE undo_of_change_id=?)";
const eligibleActor="EXISTS(SELECT 1 FROM persons p JOIN contact_methods c ON c.person_id=p.person_id WHERE p.person_id=? AND p.membership_status='Current' AND c.method_type='email' AND lower(c.normalized_value)=?)";
export const identifiedActorGuard=(db,actor)=>db.prepare(guard(eligibleActor)).bind(actor.personId,actor.email);

export async function undoDirectoryChange(db,original,actor,role){
 if(original.entity_type!=='Person'||original.source!=='Directory'||original.operation!=='update'||original.summary!=='Directory information updated')throw Error('This Directory history cannot be undone');
 const id=original.entity_id,before=readAuditedSnapshot(original.before_json,id),after=readAuditedSnapshot(original.after_json,id);
 if(!same(before.scope,after.scope))throw Error('Inconsistent audit scopes');
 // Never reinterpret consent to the old name/portrait checkbox as permission
 // to disclose contacts; historical consent remains readable.
 if(before.scope.privacyVersion!==1&&before.consent?.some(r=>r.opted_in===1)&&!same(before.consent,after.consent))throw Error('Prior directory consent cannot be restored under the new privacy levels');
 const plan=await snapshotPlan(db,before.scope),{specs,expression,args}=plan;
 const deletes=[],inserts=[],updates=[],extraGuards=[],ancestry=[];
 for(const sp of specs){
  const want=snapshotRows(before,sp),have=snapshotRows(after,sp);
  if(sp.readOnly){if(!same(before[sp.key],after[sp.key]))throw Error('Referenced records changed within the original save');continue}
  if(sp.person){
   if(want.size!==1||have.size!==1)throw Error('Person snapshot missing');
   const a=want.values().next().value,b=have.values().next().value;
   if(a.person_id!==id||b.person_id!==id||a.life_status!=='living'||a.membership_status!=='Current'||a.life_status!==b.life_status||a.membership_status!==b.membership_status)throw Error('Current living Person required');
   const cols=editable.filter(c=>!same(a[c],b[c]));if(cols.length)updates.push(update(db,sp,a,b,cols));continue;
  }
  const touched=(a,b)=>{
   for(const r of [a,b].filter(Boolean)){
    if(sp.key==='contacts'&&r.person_id!==id||sp.key==='memberships'&&(r.person_id!==id||!before.scope.groupIds.includes(r.group_id))||sp.key==='notifications'&&r.subscriber_person_id!==id||sp.key==='relationships'&&r.person_id_1!==id&&r.person_id_2!==id||sp.key==='householdMembers'&&r.person_id!==id&&!before.scope.familyIds?.includes(r.person_id)||sp.key==='households'&&!before.scope.householdIds.includes(r.household_id)||sp.key==='familyPersons'&&(!before.scope.familyIds?.includes(r.person_id)||r.person_id===id)||sp.key==='consent'&&r.person_id!==id)throw Error('History would affect another Person');
   }
   // Restoring email cannot create an ambiguous identity with another Person.
   if(a&&sp.key==='contacts'&&a.method_type==='email'&&a.normalized_value)extraGuards.push(db.prepare(guard("NOT EXISTS(SELECT 1 FROM contact_methods WHERE method_type='email' AND lower(normalized_value)=lower(?) AND person_id<>?)")).bind(a.normalized_value,id));
   if(a&&sp.key==='relationships'&&['confirmed','confirmed_by_user'].includes(a.status)&&['parent','child','grandparent','grandchild'].includes(a.relationship_type))ancestry.push(a);
  };
  for(const [key,row] of have)if(!want.has(key)){touched(null,row);deletes.push({sp,stmt:remove(db,sp,row)})}
  for(const [key,row] of want){
   const now=have.get(key);
   if(!now){touched(row,null);inserts.push({sp,stmt:insert(db,sp,row)});continue}
   const cols=sp.columns.filter(c=>!sp.keys.includes(c)&&!same(row[c],now[c]));
   if(cols.length){touched(row,now);if(sp.key==='familyPersons'&&cols.some(c=>c!=='membership_status'))throw Error('Family Person fields changed');updates.push(update(db,sp,row,now,cols))}
  }
 }
 // Dependency order: create households before member/contact links; delete
 // associations and contacts before deleting the household they referenced.
 const order=sp=>sp.key==='familyPersons'?-1:sp.key==='households'?0:sp.key==='householdMembers'?1:2;
 deletes.sort((a,b)=>order(b.sp)-order(a.sp));inserts.sort((a,b)=>order(a.sp)-order(b.sp));
 const changeId=crypto.randomUUID();
 const currentGuard=db.prepare(guard(expression+" IS ? AND "+notUndone+" AND "+activeNewer+" AND "+eligibleActor)).bind(...args,original.after_json,original.change_id,'Person',id,'Directory',original.change_id,actor.personId,actor.email);
 const finalGuard=db.prepare(guard(expression+' IS ?')).bind(...args,original.before_json);
 const graphGuards=ancestry.map(r=>{
  const reverse=['child','grandchild'].includes(r.relationship_type),a=reverse?r.person_id_2:r.person_id_1,b=reverse?r.person_id_1:r.person_id_2;
  return db.prepare("WITH RECURSIVE edges(a,b) AS (SELECT CASE WHEN relationship_type IN ('child','grandchild') THEN person_id_2 ELSE person_id_1 END,CASE WHEN relationship_type IN ('child','grandchild') THEN person_id_1 ELSE person_id_2 END FROM relationships WHERE relationship_type IN ('parent','grandparent','child','grandchild') AND status IN ('confirmed','confirmed_by_user')), reachable(node) AS (SELECT ? UNION SELECT edges.b FROM edges JOIN reachable ON edges.a=reachable.node) SELECT CASE WHEN EXISTS(SELECT 1 FROM reachable WHERE node=?) THEN abs(-9223372036854775808) ELSE 1 END").bind(b,a)
 });
 const history=db.prepare("INSERT INTO change_history(change_id,entity_type,entity_id,operation,changed_by_person_id,changed_by_role,source,before_json,after_json,undo_of_change_id,summary) VALUES(?,'Person',?,'undo',?,?,'Directory',?,?,?,'Directory changes restored')").bind(changeId,id,actor.personId,role,original.after_json,original.before_json,original.change_id);
 try{await db.batch([currentGuard,...extraGuards,...deletes.map(x=>x.stmt),...inserts.map(x=>x.stmt),...updates,...graphGuards,finalGuard,history])}catch{throw Error('Directory Undo rejected; records or dependencies changed, or a newer change exists. Nothing restored.')}
 return {ok:true,verified:true,changeId};
}

export async function undoEnrollmentPolicy(db,original,actor,role,eligibleSql){
 if(original.entity_type!=='Group'||original.source!=='Groups'||original.operation!=='update'||!['Group self-enrollment enabled','Group self-enrollment disabled'].includes(original.summary))throw Error('This Group change cannot be restored');
 const before=JSON.parse(original.before_json),after=JSON.parse(original.after_json);
 if(Object.keys(before).join()!=='self_enrollment'||Object.keys(after).join()!=='self_enrollment'||![0,1].includes(before.self_enrollment)||![0,1].includes(after.self_enrollment)||before.self_enrollment===after.self_enrollment)throw Error('Invalid Group policy history');
 const id=original.entity_id,changeId=crypto.randomUUID();
 const check=db.prepare(guard("EXISTS(SELECT 1 FROM person_groups g WHERE g.group_id=? AND "+eligibleSql+" AND g.self_enrollment=?) AND "+notUndone+" AND "+activeNewer+" AND "+eligibleActor)).bind(id,after.self_enrollment,original.change_id,'Group',id,'Groups',original.change_id,actor.personId,actor.email);
 try{await db.batch([check,db.prepare('UPDATE person_groups SET self_enrollment=? WHERE group_id=?').bind(before.self_enrollment,id),db.prepare("INSERT INTO change_history(change_id,entity_type,entity_id,operation,changed_by_person_id,changed_by_role,source,before_json,after_json,undo_of_change_id,summary) VALUES(?,'Group',?,'undo',?,?,'Groups',?,?,?,'Group self-enrollment restored')").bind(changeId,id,actor.personId,role,original.after_json,original.before_json,original.change_id)])}catch{throw Error('Group policy Undo rejected; a newer or incompatible setting exists. Nothing restored.')}
 return {ok:true,verified:true,changeId};
}
