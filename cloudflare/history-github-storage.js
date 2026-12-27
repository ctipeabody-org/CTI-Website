export function historyGithubStorage(env){
 const repo=env.GITHUB_REPOSITORY,branch='operational-v2-assets';
 if(!/^[\w.-]+\/[\w.-]+$/.test(repo||'')||!env.GITHUB_TOKEN)throw Error('Asset storage unavailable');
 const headers={Authorization:'Bearer '+env.GITHUB_TOKEN,Accept:'application/vnd.github+json','User-Agent':'CTI-History','Content-Type':'application/json'};
 const hash=async b=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',b)),n=>n.toString(16).padStart(2,'0')).join('');
 return {async readVerified(path,sha){
  if(!/^assets\/(originals|thumbnails|enhanced)\/ITM[0-9]{6}-[A-Z]{3}-[0-9]+\.[a-z]+$/.test(path))throw Error('Invalid asset path');
  const r=await fetch('https://api.github.com/repos/'+repo+'/contents/'+path+'?ref='+branch,{headers:{...headers,Accept:'application/vnd.github.raw+json'}});
  if(!r.ok)throw Error('Asset readback failed');
  const bytes=new Uint8Array(await r.arrayBuffer());
  if(await hash(bytes)!==sha)throw Error('Asset readback differs');
  return bytes;
 },async putImmutable(path,bytes,sha){
  if(!/^assets\/(originals|thumbnails|enhanced)\/ITM[0-9]{6}-[A-Z]{3}-[0-9]+\.[a-z]+$/.test(path))throw Error('Invalid asset path');
  const url='https://api.github.com/repos/'+repo+'/contents/'+path;
  const read=()=>fetch(url+'?ref='+branch,{headers:{...headers,Accept:'application/vnd.github.raw+json'}});
  let r=await read();
  if(r.status===404){
   let binary='';for(let i=0;i<bytes.length;i+=16384)binary+=String.fromCharCode(...bytes.subarray(i,i+16384));
   const put=await fetch(url,{method:'PUT',headers,body:JSON.stringify({branch,message:'Add historical asset '+path,content:btoa(binary)})});
   if(!put.ok&&![409,422].includes(put.status))throw Error('Asset upload failed');
   r=await read();
  }
  if(!r.ok||await hash(await r.arrayBuffer())!==sha)throw Error('Asset readback differs; existing asset not overwritten');
 }};
}

