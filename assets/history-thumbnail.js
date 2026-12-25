// Browser-side image derivative only. Original File is never modified.
// PDF/document rendering requires a separate first-page renderer.
export async function historyThumbnail(file){
 if(!['image/jpeg','image/png','image/webp','image/gif'].includes(file?.type))throw Error('Supported image required');
 const image=await createImageBitmap(file);
 try{
  if(!image.width||!image.height)throw Error('Invalid image dimensions');
  const canvas=document.createElement('canvas');
  canvas.width=800;canvas.height=600;
  const ctx=canvas.getContext('2d');
  if(!ctx)throw Error('Thumbnail rendering unavailable');
  ctx.fillStyle='#ffffff';ctx.fillRect(0,0,800,600);
  const scale=Math.min(800/image.width,600/image.height);
  const w=image.width*scale,h=image.height*scale;
  ctx.drawImage(image,(800-w)/2,(600-h)/2,w,h);
  return await new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(Error('Thumbnail encoding failed')),'image/jpeg',0.88));
 }finally{image.close()}
}
