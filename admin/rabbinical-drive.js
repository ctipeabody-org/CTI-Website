/* Read-only rabbinical source discovery. IDs survive folder relocation. */
(function(g){'use strict';
const folders=Object.freeze({master:'1sXr2L8TS2PX1XIkAHgHtqaJGDw65D0ap',control:'1o0vPd-5PHAgivM0if8FeyFYnK2bvUuIF',parasha:'1Wi2TdXf0v-psdEULePqceghjZG5Ns9uF',holidays:'1hszi9wqMFniPLiX3KOfjkrWDRgQvYK94'});
const folder='application/vnd.google-apps.folder';
const norm=s=>String(s||'').toLowerCase().replace(/[^a-z0-9]/g,'');
function type(f){const n=norm([f.name,...(f.ancestors||[])].join(' '));if(/clearpath|masterpath|classpath|articlepath|unapproved|notapproved|draft|working|outline|superseded|deprecated|template|backup|sample|incomplete|partial|migrationstaging|dvarpath|researchnotes/.test(n))return '';if(!(f.mimeType==='application/vnd.google-apps.document'||/\.(md|txt)$/i.test(f.name)||/^text\/(plain|markdown)$/.test(f.mimeType)))return '';const reader=/readerpath|readers?edition|ctiwebsite/.test(n),email=/emailpath|fridayemail|emailedition/.test(n);if(!/\b(?:APPROVED|PUBLISHED)\b/i.test(f.name))return '';return reader===email?'':reader?'reader':'email'}
function year(f,portion,calendar={}){const values=[f.name,...(f.ancestors||[])].flatMap(n=>String(n).match(/\b(?:19\d{2}|20\d{2}|57\d{2}|58\d{2})\b/g)||[]).map(Number);const greg=[...new Set(values.filter(v=>v<3000))],heb=[...new Set(values.filter(v=>v>5000))];if(greg.length>1||heb.length>1)return null;if(greg.length){if(heb.length&&![heb[0]-3761,heb[0]-3760].includes(greg[0]))return null;return greg[0]}if(heb.length){if(calendar[heb[0]])return calendar[heb[0]];const m=String(portion||'').match(/^(\d+)-(\d+)/);if(!m)return null;const book=+m[1],p=+m[2];if(book===1&&p<=9||book===5&&p===11)return heb[0]-3761;if(book===1&&p>=10||book===2&&p===1)return null;return heb[0]-3760}return null}
function rank(f){const n=norm(f.name);return (/approved|published/.test(n)?100:0)+(/\.md$/i.test(f.name)?12:0)+(/markdownsource/.test(n)?5:0)}
function choose(files,kind,y,portion,calendar={}){const candidates=files.filter(f=>type(f)===kind&&year(f,portion,calendar)===y).sort((a,b)=>rank(b)-rank(a));if(candidates.length>1)return null;return candidates[0]||null}
async function walk(id,children,onPodcast=()=>{}){const queue=[{id,ancestors:[]}],seen=new Set(),files=[];while(queue.length){const current=queue.shift();if(seen.has(current.id))continue;seen.add(current.id);if(seen.size>250)throw Error('Parasha discovery exceeded 250 folders; narrow the collection.');for(const f of await children(current.id)){if(f.mimeType===folder){if(/^podcast/i.test(f.name)){onPodcast({...f,ancestors:current.ancestors});continue}if(!/^(ideas|dvar torah ideas|historical research|sources|class notes|backup|sample|draft|migration|99 migration|00 control)/i.test(f.name))queue.push({id:f.id,ancestors:[...current.ancestors,f.name]})}else if(!files.some(x=>x.id===f.id))files.push({...f,ancestors:current.ancestors});if(files.length>5000)throw Error('Parasha discovery exceeded 5000 files.')}}return files}
const historicalHolidaySources=Object.freeze({
 '1LLIn3jQ5tdauPiTIs9W1dXGo7EDuHO9KF-HPXx4biwY':{code:'ELUL',year:2026,hebrewYear:5786},
 '134POPEFs2LcDzNN_2G4NIOXz6gEme-b6lpqi-H8xjrU':{code:'RH1',year:2026,hebrewYear:5787},
 '1Ula3HoCknLlotBLxd2Oc5-qaPhfb6zEsTBXLuqWgj4U':{code:'RH2',year:2026,hebrewYear:5787},
 '1G8YyqPygq2CnwcNbX0A7PWYagwEz04e2uEYqx7_wd4E':{code:'YK',year:2026,hebrewYear:5787}
});
function holidayMatches(files,records,y){return files.flatMap(f=>{const m=historicalHolidaySources[f.id];if(!m||m.year!==y||type(f)!=='reader'||!f.ancestors?.includes(String(m.hebrewYear)))return [];const found=records.filter(r=>r.holidayCode===m.code&&r.year===y);return found.length===1?[{file:f,record:found[0]}]:[]})}
g.CTIRabbinicalDrive={folders,type,year,rank,choose,walk,holidayMatches};
})(window);
