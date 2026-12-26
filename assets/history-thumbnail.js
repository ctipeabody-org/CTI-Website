// Render only from the verified original; never modify original bytes.
export async function historyThumbnail(file){
 const canvas=document.createElement('canvas');
 const ctx=canvas.getContext('2d');
 if(!ctx)throw Error('Thumbnail rendering unavailable');
 const frame=(w,h)=>{canvas.width=w>=h?800:600;canvas.height=w>=h?600:800;ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height)};
 if(file?.type==='application/pdf'){
  const pdfjs=await import('https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc='https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.worker.mjs';
  const task=pdfjs.getDocument({data:new Uint8Array(await file.arrayBuffer()),isEvalSupported:false});
  try{
   const pdf=await task.promise,page=await pdf.getPage(1),base=page.getViewport({scale:1});
   frame(base.width,base.height);
   const viewport=page.getViewport({scale:Math.min(canvas.width/base.width,canvas.height/base.height)});
   await page.render({canvasContext:ctx,viewport,transform:[1,0,0,1,(canvas.width-viewport.width)/2,(canvas.height-viewport.height)/2],background:'white'}).promise;
  }finally{await task.destroy()}
 }else{
  if(!['image/jpeg','image/png','image/webp','image/gif'].includes(file?.type))throw Error('Supported image or PDF required');
  const image=await createImageBitmap(file);
  try{
   if(!image.width||!image.height)throw Error('Invalid image dimensions');
   frame(image.width,image.height);
   const scale=Math.min(canvas.width/image.width,canvas.height/image.height),w=image.width*scale,h=image.height*scale;
   ctx.drawImage(image,(canvas.width-w)/2,(canvas.height-h)/2,w,h);
  }finally{image.close()}
 }
 return new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(Error('Thumbnail encoding failed')),'image/jpeg',0.88));
}
