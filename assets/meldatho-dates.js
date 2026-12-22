const CTIDates=(()=>{
const fmt=new Intl.DateTimeFormat('en-US-u-ca-hebrew',{day:'numeric',month:'long',year:'numeric',timeZone:'UTC'});
const names={Tishri:'Tishrei',Heshvan:'Cheshvan',Tamuz:'Tammuz'};
function parse(s){const d=new Date(s+'T12:00:00Z');if(!/^\d{4}-\d{2}-\d{2}$/.test(s)||!Number.isFinite(+d)||d.toISOString().slice(0,10)!==s)throw Error('Invalid English date');return d}
function heb(d){const p=Object.fromEntries(fmt.formatToParts(d).map(x=>[x.type,x.value]));return {day:Number(p.day),month:names[p.month]||p.month,year:Number(p.year)}}
function fromEnglish(s,sunset){const d=parse(s);if(sunset==='after')d.setUTCDate(d.getUTCDate()+1);return heb(d)}
function fromHebrew(day,month,year,sunset){if(!Number.isInteger(year)||year<5000||year>6999||!Number.isInteger(day)||day<1||day>30)throw Error('Invalid Hebrew date');const d=new Date(Date.UTC(year-3761,6,1,12));for(let i=0;i<550;i++,d.setUTCDate(d.getUTCDate()+1)){const h=heb(d);if(h.year===year&&h.month===month&&h.day===day){if(sunset==='after')d.setUTCDate(d.getUTCDate()-1);return d.toISOString().slice(0,10)}}throw Error('That Hebrew date does not exist. Check the month and leap year.')}
return {fromEnglish,fromHebrew,parse};
})();