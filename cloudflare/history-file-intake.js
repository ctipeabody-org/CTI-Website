// Pure validation foundation; no public or private storage writes.
export async function inspectHistoryFile(bytes,role){
 if(!(bytes instanceof Uint8Array)||bytes.length===0||bytes.length>20*1024*1024)throw Error('File must contain 1 byte to 20 MiB');
 if(!['original','enhanced','thumbnail'].includes(role))throw Error('Invalid file role');
 const jpeg=bytes[0]===255&&bytes[1]===216&&bytes[2]===255;
 const png=bytes.length>=24&&[137,80,78,71,13,10,26,10].every((n,i)=>bytes[i]===n);
 const pdf=bytes.length>=5&&String.fromCharCode(...bytes.slice(0,5))==='%PDF-';
 const gif=bytes.length>=10&&['GIF87a','GIF89a'].includes(String.fromCharCode(...bytes.slice(0,6)));
 const webp=bytes.length>=12&&String.fromCharCode(...bytes.slice(0,4))==='RIFF'&&String.fromCharCode(...bytes.slice(8,12))==='WEBP';
 if(!(jpeg||png||pdf||gif||webp))throw Error('Unsupported file signature');
 if(role==='thumbnail'&&!jpeg)throw Error('Thumbnail must be JPEG');
 const sha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),n=>n.toString(16).padStart(2,'0')).join('');
 return {role,sha256,size_bytes:bytes.length,extension:jpeg?'jpg':png?'png':pdf?'pdf':gif?'gif':'webp'};
}

export function jpegDimensions(b){
 let i=2;
 while(i+4<b.length){
  if(b[i++]!==255)break;
  while(b[i]===255)i++;
  const m=b[i++];if(m===217||m===218)break;
  if(m===1||(m>=208&&m<=215))continue;
  const n=b[i]*256+b[i+1];if(n<2||i+n>b.length)break;
  if([192,193,194,195,197,198,199,201,202,203,205,206,207].includes(m)&&n>=8)return {height:b[i+3]*256+b[i+4],width:b[i+5]*256+b[i+6]};
  i+=n;
 }
 throw Error('Invalid JPEG dimensions');
}
