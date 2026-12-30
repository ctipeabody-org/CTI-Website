/* The Blue Thread: canonical season / Torah-portion episode identity, never title guessing. */
(function(g){'use strict';
const BOOK_LENGTHS=[12,11,10,10,11],FIRST_HEBREW_YEAR=5787;
const SITE_CATALOG=typeof document==='undefined'?null:new URL('../content/podcast-episodes.json',document.currentScript.src).href;
const MAIN_CATALOG='https://raw.githubusercontent.com/ctipeabody-org/CTI-Website/main/content/podcast-episodes.json';
let promise;
function positive(n){return typeof n==='number'&&Number.isSafeInteger(n)&&n>0}
function identity(item){
 if(!item||item.holidayCode||item.category==='holiday')return null;
 const book=item.book,portion=item.portion;
 if(!positive(book)||book>BOOK_LENGTHS.length||!positive(portion)||portion>BOOK_LENGTHS[book-1])return null;
 let hy=null;
 if(typeof item.date==='string'&&/^\d{4}-\d\d-\d\d$/.test(item.date)){
  const date=new Date(item.date+'T12:00:00Z');
  if(!Number.isFinite(date.getTime())||date.toISOString().slice(0,10)!==item.date)return null;
  if(item.date<'2026-10-09')return null;
  const parts=new Intl.DateTimeFormat('en-u-ca-hebrew',{timeZone:'UTC',year:'numeric',month:'long'}).formatToParts(date);
  hy=Number(parts.find(p=>p.type==='year')?.value);
  // Vezot HaBracha is the conclusion of the preceding reading cycle, even
  // though Simchat Torah falls in the new Hebrew year.
  if(book===5&&/^Tish(?:ri|rei)$/i.test(parts.find(p=>p.type==='month')?.value||''))hy--;
 }else if(positive(item.hebrewYear)){
  hy=item.hebrewYear;
  if(book===5&&portion===11)hy--;
 }
 const season=hy-FIRST_HEBREW_YEAR+1;
 if(!positive(season))return null;
 const episode=BOOK_LENGTHS.slice(0,book-1).reduce((sum,n)=>sum+n,0)+portion;
 return {season,episode};
}
function same(ep,id){return ep.season===id.season&&ep.episode===id.episode&&(ep.episodeType==='full'||ep.episodeType==null)}
function safe(url){return typeof url==='string'&&/^https:\/\//.test(url)?url:null}
function preferred(ep){return safe(ep?.appleUrl)||safe(ep?.url)}
function candidates(item,episodes){const id=identity(item);return id?episodes.filter(ep=>same(ep,id)):[]}
function match(item,episodes){const found=candidates(item,episodes);return found.length===1?preferred(found[0]):null}
function resolve(item,episodes){
 if(!item)return null;
 const id=identity(item),found=candidates(item,episodes);
 if(found.length===1)return preferred(found[0]);
 if(found.length>1)return null;
 // Explicitly linked older and special episodes are not inferred. Keep a
 // previous regular link only if the feed does not contradict its identity.
 const stored=safe(item.podcast);if(!stored)return null;
 const linked=episodes.find(ep=>ep.url===stored||ep.appleUrl===stored);
 if(id&&linked&&(linked.episodeType==='bonus'||linked.episodeType==='trailer'||(positive(linked.season)&&positive(linked.episode)&&!same(linked,id))))return null;
 return preferred(linked)||stored;
}
async function load({refresh=false}={}){
 if(!promise||refresh){
  const read=async url=>{const response=await fetch(url,{cache:'no-cache'});if(!response.ok)throw Error('Podcast catalog unavailable');const data=await response.json();if(!Array.isArray(data.episodes))throw Error('Invalid podcast catalog');return data.episodes};
  // Scheduled catalog updates are immediately readable from main, independent
  // of GitHub Pages' publication schedule. Same-origin catalog is the fallback.
  promise=read(MAIN_CATALOG).catch(()=>SITE_CATALOG?read(SITE_CATALOG):Promise.reject(Error('Podcast catalog unavailable'))).catch(()=>[]);
 }
 return promise;
}
function label(ep){return positive(ep?.season)&&positive(ep?.episode)?'S'+String(ep.season).padStart(2,'0')+'E'+String(ep.episode).padStart(2,'0'):null}
g.CTIPodcast={identity,match,resolve,load,label,link:async item=>resolve(item,await load())};
})(typeof window==='undefined'?globalThis:window);
