/* Read-only rabbinical source discovery. IDs survive folder relocation. */
(function(g){'use strict';
const folders=Object.freeze({master:'1sXr2L8TS2PX1XIkAHgHtqaJGDw65D0ap',control:'1o0vPd-5PHAgivM0if8FeyFYnK2bvUuIF',parasha:'1Wi2TdXf0v-psdEULePqceghjZG5Ns9uF',holidays:'1hszi9wqMFniPLiX3KOfjkrWDRgQvYK94'});
const sourceProfile=Object.freeze({id:'phil-rabbinical-work',owner:'Phillip Blue',ownership:'personal',masterFolderId:folders.master,portable:true});
const folder='application/vnd.google-apps.folder';
const norm=s=>String(s||'').toLowerCase().replace(/[^a-z0-9]/g,'');
function type(f){const n=norm([f.name,...(f.ancestors||[])].join(' '));if(/clearpath|masterpath|classpath|articlepath|unapproved|notapproved|draft|working|outline|superseded|deprecated|template|backup|sample|incomplete|partial|migrationstaging|dvarpath|researchnotes/.test(n))return '';if(!(f.mimeType==='application/vnd.google-apps.document'||/\.(md|txt)$/i.test(f.name)||/^text\/(plain|markdown)$/.test(f.mimeType)))return '';const reader=/readerpath|readers?edition|ctiwebsite/.test(n),email=/emailpath|fridayemail|emailedition/.test(n);if(!/\b(?:APPROVED|PUBLISHED)\b/i.test(f.name))return '';return reader===email?'':reader?'reader':'email'}
function year(f,portion,calendar={}){const values=[f.name,...(f.ancestors||[])].flatMap(n=>String(n).match(/\b(?:19\d{2}|20\d{2}|57\d{2}|58\d{2})\b/g)||[]).map(Number);const greg=[...new Set(values.filter(v=>v<3000))],heb=[...new Set(values.filter(v=>v>5000))];if(greg.length>1||heb.length>1)return null;if(greg.length){if(heb.length&&![heb[0]-3761,heb[0]-3760].includes(greg[0]))return null;return greg[0]}if(heb.length){if(calendar[heb[0]])return calendar[heb[0]];const m=String(portion||'').match(/^(\d+)-(\d+)/);if(!m)return null;const book=+m[1],p=+m[2];if(book===1&&p<=9||book===5&&p===11)return heb[0]-3761;if(book===1&&p>=10||book===2&&p===1)return null;return heb[0]-3760}return null}
function rank(f){const n=norm(f.name);return (/approved|published/.test(n)?100:0)+(/\.md$/i.test(f.name)?12:0)+(/markdownsource/.test(n)?5:0)}
function choose(files,kind,y,portion,calendar={}){const candidates=files.filter(f=>type(f)===kind&&year(f,portion,calendar)===y).sort((a,b)=>rank(b)-rank(a));if(candidates.length>1)return null;return candidates[0]||null}
async function walk(id,children,onPodcast=()=>{}){const queue=[{id,ancestors:[]}],seen=new Set(),files=[];while(queue.length){const current=queue.shift();if(seen.has(current.id))continue;seen.add(current.id);if(seen.size>250)throw Error('Parasha discovery exceeded 250 folders; narrow the collection.');for(const f of await children(current.id)){if(f.mimeType===folder){if(/^podcast/i.test(f.name)){onPodcast({...f,ancestors:current.ancestors});continue}if(!/^(ideas|dvar torah ideas|historical research|sources|class notes|backup|sample|draft|migration|99 migration|00 control)/i.test(f.name))queue.push({id:f.id,ancestors:[...current.ancestors,f.name]})}else if(!files.some(x=>x.id===f.id))files.push({...f,ancestors:current.ancestors});if(files.length>5000)throw Error('Parasha discovery exceeded 5000 files.')}}return files}
/* Canonical inventory: derive identity from the directory and manuscript, not the public catalog. */
function describe(f,collection,occasion){
 const kind=type(f),hy=(f.ancestors||[]).filter(n=>/^(57|58)\d{2}$/.test(n));
 const parts=String(f.name).replace(/\.(md|txt)$/i,'').split(' — ').map(s=>s.trim());
 const gy=/^20\d{2}$/.test(parts[0])?Number(parts[0]):null;
 const weekly=collection==='parasha'?/^(\d+)-(\d+)\s+(.+)$/.exec(occasion):null;
 if(!kind||hy.length!==1||!gy||![Number(hy[0])-3761,Number(hy[0])-3760].includes(gy)||collection==='parasha'&&!weekly||!['parasha','holidays'].includes(collection))return null;
 const artifact=parts.findIndex(p=>/^(ReaderPath|EmailPath|Dvar Torah)$/i.test(p));
 if(artifact!==2||!parts[3]||!parts.slice(4).some(p=>/^(APPROVED|PUBLISHED)$/i.test(p)))return null;
 const title=parts[3],label=parts[1];
 if(weekly&&norm(label)!==norm(weekly[3]))return null;
 if(!weekly&&!norm(label).startsWith(norm(occasion)))return null;
 return {sourceProfileId:sourceProfile.id,fileId:f.id,filename:f.name,sourceRevision:f.version||f.modifiedTime||null,category:weekly?'weekly':'holiday',occasion:weekly?weekly[3]:occasion,occasionLabel:label,book:weekly?Number(weekly[1]):null,portion:weekly?Number(weekly[2]):null,hebrewYear:Number(hy[0]),year:gy,artifactType:kind==='reader'?'ReaderPath':'EmailPath',title,approvalStatus:parts.slice(4).find(p=>/^(APPROVED|PUBLISHED)$/i.test(p)).toLowerCase(),sourceUrl:'https://drive.google.com/open?id='+f.id};
}
async function inventory(children){
 const entries=[],review=[];
 for(const collection of ['parasha','holidays']){
  for(const occasion of await children(folders[collection])){
   if(occasion.mimeType!==folder||collection==='parasha'&&!/^\d+-\d+\s/.test(occasion.name))continue;
   for(const f of await walk(occasion.id,children)){
    const item=describe(f,collection,occasion.name);
    if(item)entries.push(item);else if(type(f))review.push({fileId:f.id,filename:f.name,occasion:occasion.name,reason:'Canonical metadata incomplete or inconsistent'});
   }
  }
 }
 const groups=new Map();for(const e of entries){const k=JSON.stringify([e.category,e.occasionLabel,e.hebrewYear,e.title,e.artifactType]);if(!groups.has(k))groups.set(k,[]);groups.get(k).push(e)}
 for(const group of groups.values())if(group.length>1)for(const e of group)review.push({fileId:e.fileId,filename:e.filename,reason:'Ambiguous canonical manuscript'});
 return {entries,review};
}
g.CTIRabbinicalDrive={folders,sourceProfile,type,year,rank,choose,walk,describe,inventory};
})(window);
