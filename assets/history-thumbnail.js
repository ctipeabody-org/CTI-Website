// Render only from the verified original; never modify original bytes.
export async function historyThumbnail(file){
 const canvas=document.createElement('canvas');
 canvas.width=800;canvas.height=600;
 const ctx=canvas.getContext('2d');
 if(!ctx)throw Error('Thumbnail rendering unavailable');
 ctx.fillStyle='#fff';ctx.fillRect(0,0,800,600);
 if(file?.type==='application/pdf'){
  const pdfjs=await import('https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc='https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.worker.mjs';
  const task=pdfjs.getDocument({data:new Uint8Array(await file.arrayBuffer()),isEvalSupported:false});
  try{
   const pdf=await task.promise,page=await pdf.getPage(1),base=page.getViewport({scale:1});
   const viewport=page.getViewport({scale:Math.min(800/base.width,600/base.height)});
   await page.render({canvasContext:ctx,viewport,transform:[1,0,0,1,(800-viewport.width)/2,(600-viewport.height)/2],background:'white'}).promise;
  }finally{await task.destroy()}
 }else{
  if(!['image/jpeg','image/png','image/webp','image/gif'].includes(file?.type))throw Error('Supported image or PDF required');
  const image=await createImageBitmap(file);
  try{
   if(!image.width||!image.height)throw Error('Invalid image dimensions');
   const scale=Math.min(800/image.width,600/image.height),w=image.width*scale,h=image.height*scale;
   ctx.drawImage(image,(800-w)/2,(600-h)/2,w,h);
  }finally{image.close()}
 }
 return new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(Error('Thumbnail encoding failed')),'image/jpeg',0.88));
}
