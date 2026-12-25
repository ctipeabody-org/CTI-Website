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
