import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';

// Shared synthetic canonical schema and records used by route and browser integration tests.
export function createDirectoryFixture({portraits=false}={}){
 const sql=new DatabaseSync(':memory:');
 sql.exec(`
 PRAGMA foreign_keys=ON;
 CREATE TABLE persons (person_id TEXT PRIMARY KEY, display_name TEXT NOT NULL, given_name TEXT, family_name TEXT, hebrew_given_name TEXT, birth_month INTEGER,birth_day INTEGER,birth_year INTEGER,public_biography TEXT,public_portrait TEXT,life_status TEXT,membership_status TEXT,memorial_active INTEGER DEFAULT 0,hebrew_death_day INTEGER,hebrew_death_month TEXT,hebrew_death_year INTEGER,death_date TEXT);
 CREATE TABLE contact_methods(contact_id TEXT PRIMARY KEY,person_id TEXT REFERENCES persons,method_type TEXT,value TEXT,normalized_value TEXT,review_status TEXT);
 CREATE TABLE households(household_id TEXT PRIMARY KEY,street_address TEXT,city_state_zip TEXT,review_status TEXT NOT NULL DEFAULT 'provisional');
 CREATE TABLE household_members(household_id TEXT REFERENCES households(household_id),person_id TEXT REFERENCES persons(person_id),relationship_label TEXT,PRIMARY KEY(household_id,person_id));
 CREATE TABLE person_directory_preferences(person_id TEXT PRIMARY KEY REFERENCES persons,opted_in INTEGER NOT NULL DEFAULT 0 CHECK(typeof(opted_in)='integer' AND opted_in>=0),consent_at TEXT);
 CREATE TABLE person_groups(group_id TEXT PRIMARY KEY,name TEXT NOT NULL COLLATE NOCASE UNIQUE,group_type TEXT NOT NULL DEFAULT 'static' CHECK(group_type IN ('static','dynamic')),membership_rule TEXT,ordered INTEGER NOT NULL DEFAULT 0);
 CREATE TABLE person_group_memberships(membership_id TEXT PRIMARY KEY,group_id TEXT REFERENCES person_groups,person_id TEXT REFERENCES persons,position TEXT,notes TEXT,start_date TEXT,end_date TEXT,display_order INTEGER,UNIQUE(group_id,person_id));
 CREATE TABLE relationships(relationship_id TEXT PRIMARY KEY,person_id_1 TEXT REFERENCES persons,person_id_2 TEXT REFERENCES persons,relationship_type TEXT,status TEXT,relationship_label TEXT,reciprocal_label TEXT);
 CREATE TABLE meldatho_subscriptions(subscriber_person_id TEXT REFERENCES persons,memorial_person_id TEXT REFERENCES persons,relationship_choice TEXT,relationship_other TEXT,PRIMARY KEY(subscriber_person_id,memorial_person_id));
 CREATE TABLE meldatho_explicit_months(person_id TEXT REFERENCES persons,month TEXT,PRIMARY KEY(person_id,month));
 CREATE TABLE comm_audit(person_id TEXT,action TEXT,before_json TEXT,after_json TEXT,actor TEXT);
 `);
 const people=[['P00001','Fixture Owner','living','Current',1],['P00002','Fixture Relative','living','Current',1],['P00003','Fixture Private','living','Current',0],['P00004','Fixture Memorial','deceased','Meldatho',1],['P00005','Fixture Associate','living','Associate',1]];
 for(const [id,name,life,membership,opted] of people){
  sql.prepare("INSERT INTO persons(person_id,display_name,given_name,family_name,hebrew_given_name,birth_month,birth_day,birth_year,public_biography,public_portrait,life_status,membership_status) VALUES(?,?,?,'Fixture','',NULL,NULL,NULL,'',NULL,?,?)").run(id,name,name,life,membership);
  sql.prepare('INSERT INTO person_directory_preferences VALUES(?,?,NULL)').run(id,opted);
  sql.prepare("INSERT INTO contact_methods VALUES(?,?,'email',?,?,'confirmed')").run('C-'+id,id,id+'@example.test',id+'@example.test');
 }
 sql.exec("UPDATE persons SET memorial_active=1,hebrew_death_day=10,hebrew_death_month='Tevet',hebrew_death_year=5780 WHERE person_id='P00004'");
 // Match the actual production group schema (no board_can_add column).
 sql.exec("INSERT INTO person_groups(group_id,name,group_type,ordered) VALUES('G1','Fixture interest','static',0),('G2','Board','static',0),('G3','Staff-managed interest','static',0),('board','Renamed core group','static',0),('membership','Membership','dynamic',0),('founders','Founders','static',1),('presidents','Presidents','static',1),('G4','Historical Leadership','static',0),('G5','Ordered fixture','static',1),('meldatho-tishrei','Tishrei Meldatho','static',0),('G6','Automatic fixture','dynamic',0),('G7','Notes fixture','static',0); INSERT INTO person_group_memberships(membership_id,group_id,person_id,position,notes) VALUES('M1','G3','P00001','Chair',NULL),('M2','G7','P00001',NULL,'Staff note')");
 // Exercise the exact additive migration against pre-existing groups/memberships.
 sql.exec(readFileSync(new URL('../cloudflare/group-self-enrollment.sql',import.meta.url),'utf8'));
 sql.exec(readFileSync(new URL('../cloudflare/change-history-schema.sql',import.meta.url),'utf8'));
 assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM person_groups WHERE self_enrollment<>0").get().n,0);
 assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM person_group_memberships").get().n,2);
 assert.throws(()=>sql.exec("UPDATE person_groups SET self_enrollment=2 WHERE group_id='G1'"));
 // Authenticated staff test identities are actual Persons with canonical memberships.
 sql.exec("INSERT INTO person_groups(group_id,name,group_type) VALUES('auth-admin','Administrators','static'),('auth-rabbi','Rabbis','static'),('auth-secretary','Secretary','static'); INSERT INTO person_group_memberships(membership_id,group_id,person_id,position) VALUES('auth1','auth-admin','P00001',NULL),('auth2','auth-rabbi','P00001',NULL),('auth3','auth-admin','P00002',NULL),('auth4','auth-rabbi','P00002',NULL),('auth5','auth-secretary','P00002',NULL),('auth6','G2','P00003','President')");
 // A mistaken true flag still cannot unlock core, ordered, or automatic groups.
 sql.exec("UPDATE person_groups SET self_enrollment=1 WHERE group_id NOT IN ('G1','G3','G7')");
 sql.exec("INSERT INTO households VALUES('H1','1 Fixture Street','Example, MA 00000','confirmed'),('H2','2 Other Street','Example, MA 00000','confirmed'); INSERT INTO household_members VALUES('H1','P00001','Head'),('H1','P00002','Spouse'),('H2','P00003','Head')");
 const batchState={beforeBatch:null};
 const db={prepare(q){const bind=(...args)=>{args=args.map(a=>Array.isArray(a)?new Uint8Array(a):a);return {first:async()=>sql.prepare(q).get(...args)??null,all:async()=>({results:sql.prepare(q).all(...args)}),run:async()=>({meta:{changes:Number(sql.prepare(q).run(...args).changes)}}),execute:()=>{const stmt=sql.prepare(q); if(stmt.columns().length)return {results:stmt.all(...args)};return {meta:{changes:Number(stmt.run(...args).changes)}}}}};return {...bind(),bind}},async batch(ss){if(batchState.beforeBatch){const cb=batchState.beforeBatch;batchState.beforeBatch=null;cb()} sql.exec('BEGIN');try{const r=ss.map(s=>s.execute());sql.exec('COMMIT');return r}catch(e){sql.exec('ROLLBACK');throw e}}};
 const map=new Map(),kv={get:async(k,t)=>t==='json'?JSON.parse(map.get(k)||'null'):map.get(k)??null,put:async(k,v)=>map.set(k,v),delete:async k=>map.delete(k)};
 const env={CTI_V2_DB:db,CTI_MELDATHO_SUBSCRIPTIONS:kv,SITE_ORIGIN:'https://fixture.test',CONGREGATION_PASSWORD:'fixture-password',MELDADOS_PASSWORD:'fixture-passcode',ADMIN_PASSWORD:'fixture-rabbi',SECRETARY_PASSWORD:'fixture-secretary',PRESIDENT_PASSWORD:'fixture-president',BOARD_PASSWORD:'fixture-board',SESSION_SECRET:'fixture-staff-session'};
 if(portraits){for(const schema of ['portrait-versions-schema.sql','directory-portrait-recovery.sql'])sql.exec(readFileSync(new URL('../cloudflare/'+schema,import.meta.url),'utf8'));Object.assign(env,{GITHUB_REPOSITORY:'fixture/fixture',GITHUB_TOKEN:'fixture-only'})}
 return {sql,env,db,batchState,rows:(q,...args)=>sql.prepare(q).all(...args)};
}
